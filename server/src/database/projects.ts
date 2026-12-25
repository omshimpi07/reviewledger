import { createHash, randomUUID } from 'node:crypto'
import {
  BSON,
  MongoServerError,
  ObjectId,
  type Db,
  type Filter,
  type WithId
} from 'mongodb'
import { z } from 'zod'
import { auditCoverage } from '../domain/analysis.js'
import { sample } from '../fixtures/payment.js'
import { exactGroupingKey, parseReviewText } from '../reviews/parser.js'

export const MAX_PROJECT_BSON_BYTES = 8 * 1024 * 1024
const MAX_PROJECTS_PER_WORKSPACE = 10

const dateSchema = z.date()
const embeddedIdSchema = z.string().uuid()

const projectDocumentSchema = z.object({
  id: embeddedIdSchema,
  title: z.string().max(120),
  content: z.string().max(100_000),
  version: z.number().int().positive(),
  updatedAt: dateSchema
}).strict()

const reviewSchema = z.object({
  id: embeddedIdSchema,
  importId: z.string().min(1),
  requestDigest: z.string().min(1),
  reviewerName: z.string().max(100),
  reviewerType: z.enum(['human', 'ai', 'other']),
  title: z.string().max(120).optional(),
  originalText: z.string().max(25_000),
  documentVersion: z.number().int().positive().optional(),
  reviewedAt: dateSchema.optional(),
  importedAt: dateSchema,
  provider: z.string().optional(),
  model: z.string().optional(),
  runId: z.string().optional()
}).strict()

const recommendationSchema = z.object({
  id: embeddedIdSchema,
  reviewId: embeddedIdSchema,
  originalStart: z.number().int().nonnegative(),
  originalEnd: z.number().int().nonnegative(),
  displayText: z.string().max(25_000),
  wasEdited: z.boolean(),
  createdAt: dateSchema
}).strict()

const findingSchema = z.object({
  id: embeddedIdSchema,
  number: z.string().regex(/^RL-\d{3,}$/),
  title: z.string().max(120),
  recommendationIds: z.array(embeddedIdSchema).max(500),
  membershipRevision: z.number().int().positive(),
  decision: z.object({
    status: z.string(),
    rationale: z.string().max(2000),
    reviewedMembershipRevision: z.number().int().nonnegative(),
    updatedAt: dateSchema
  }).strict(),
  implementation: z.object({
    status: z.string(),
    note: z.string().max(2000),
    updatedAt: dateSchema
  }).strict().nullable()
}).strict()

const relationshipSchema = z.object({
  id: embeddedIdSchema,
  findingIds: z.tuple([embeddedIdSchema, embeddedIdSchema]),
  type: z.enum(['Related', 'Conflicting']),
  resolutionStatus: z.string(),
  resolution: z.string(),
  rationale: z.string().max(2000),
  updatedAt: dateSchema
}).strict().refine(
  ({ findingIds }) => findingIds[0] < findingIds[1],
  'Relationship finding IDs must be a canonical, distinct pair'
)

const activitySchema = z.object({
  id: embeddedIdSchema,
  type: z.string(),
  entityId: z.string(),
  previousValue: z.unknown(),
  nextValue: z.unknown(),
  reason: z.string().max(2000).optional(),
  createdAt: dateSchema
}).strict()

export const ProjectRecordSchema = z.object({
  _id: z.instanceof(ObjectId),
  workspaceId: z.string().min(1),
  demo: z.literal(true).optional(),
  schemaVersion: z.number().int().positive(),
  revision: z.number().int().positive(),
  nextFindingNumber: z.number().int().positive(),
  projectSlot: z.number().int().min(1).max(MAX_PROJECTS_PER_WORKSPACE),
  name: z.string().min(1).max(120),
  description: z.string().max(2000),
  document: projectDocumentSchema.nullable(),
  reviews: z.array(reviewSchema).max(25),
  recommendations: z.array(recommendationSchema).max(500),
  findings: z.array(findingSchema).max(500),
  relationships: z.array(relationshipSchema).max(500),
  activity: z.array(activitySchema),
  createdAt: dateSchema,
  updatedAt: dateSchema,
  expiresAt: dateSchema
}).strict()

export type ProjectRecord = z.infer<typeof ProjectRecordSchema>

const projectCreateSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().max(2000).default(''),
  document: z.object({
    title: z.string().trim().min(1).max(120),
    content: z.string().max(100_000)
  }).strict().nullable().optional()
}).strict()

const metadataPatchSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().max(2000).optional(),
  document: z.object({
    title: z.string().trim().min(1).max(120),
    content: z.string().max(100_000)
  }).strict().nullable().optional()
}).strict().refine((patch) => Object.keys(patch).length > 0, 'At least one field is required')
const expectedRevisionSchema = z.number().int().positive()

export interface ProjectSummary {
  _id: ObjectId
  revision: number
  name: string
  description: string
  createdAt: Date
  updatedAt: Date
  expiresAt: Date
  counts: {
    reviews: number
    recommendations: number
    findings: number
    relationships: number
  }
}

export class ProjectPersistenceError extends Error {
  constructor(
    readonly code: 'INVALID_ID' | 'NOT_FOUND' | 'STALE_REVISION' | 'LIMIT_REACHED' | 'DOCUMENT_TOO_LARGE'
  ) {
    super(code)
    this.name = 'ProjectPersistenceError'
  }
}

export class ReviewImportError extends Error {
  constructor(
    readonly code:
      | 'INVALID_SPANS'
      | 'IMPORT_REUSED'
      | 'STALE_REVISION'
      | 'NOT_FOUND'
      | 'REVIEW_NOT_FOUND'
      | 'IMPORT_LIMIT'
      | 'DOCUMENT_TOO_LARGE'
  ) {
    super(code)
    this.name = 'ReviewImportError'
  }
}

export interface ReviewRecommendationInput {
  start: number
  end: number
  displayText: string
}

export interface ReviewImportInput {
  expectedRevision: number
  importId: string
  reviewerName: string
  reviewerType: 'human' | 'ai' | 'other'
  originalText: string
  recommendations: ReviewRecommendationInput[]
}

export interface ImportedOccurrence {
  id: string
  findingId: string
  findingNumber: string
  originalStart: number
  originalEnd: number
  originalText: string
  displayText: string
  wasEdited: boolean
}

export interface ReviewImportResult {
  reviewId: string
  revision: number
  replayed: boolean
  recommendations: ImportedOccurrence[]
}

const reviewImportInputSchema = z.strictObject({
  expectedRevision: z.number().int().positive(),
  importId: z.string().min(1).max(128),
  reviewerName: z.string().trim().min(1).max(100),
  reviewerType: z.enum(['human', 'ai', 'other']),
  originalText: z.string().min(1).max(25_000),
  recommendations: z.array(z.strictObject({
    start: z.number().int().nonnegative(),
    end: z.number().int().positive(),
    displayText: z.string().max(25_000).refine((text) => text.trim().length > 0)
  })).max(100)
})

export function assertProjectBsonSize(project: ProjectRecord): number {
  const parsed = ProjectRecordSchema.parse(project)
  const size = BSON.calculateObjectSize(parsed)
  if (size > MAX_PROJECT_BSON_BYTES) {
    throw new ProjectPersistenceError('DOCUMENT_TOO_LARGE')
  }
  return size
}

export async function ensureProjectIndexes(db: Db): Promise<void> {
  const projects = db.collection<ProjectRecord>('projects')
  await projects.createIndex({workspaceId:1,demo:1},{unique:true,partialFilterExpression:{demo:true}})
  await projects.createIndex({ workspaceId: 1, updatedAt: -1 }, { name: 'workspace_updated' })
  await projects.createIndex({ expiresAt: 1 }, { name: 'project_expiry', expireAfterSeconds: 0 })
  await projects.createIndex(
    { workspaceId: 1, projectSlot: 1 },
    { name: 'workspace_project_slot', unique: true }
  )
}

export interface CreateProjectInput {
  name: string
  description?: string
  document?: { title: string; content: string } | null
}

export interface MetadataPatch {
  name?: string
  description?: string
  document?: { title: string; content: string } | null
}

function parseProjectId(id: string): ObjectId {
  if (!ObjectId.isValid(id)) throw new ProjectPersistenceError('INVALID_ID')
  return new ObjectId(id)
}

function isDuplicateKey(error: unknown): boolean {
  return error instanceof MongoServerError && error.code === 11000
}

function classifyMiss(
  project: WithId<ProjectRecord> | null,
  expectedRevision?: number
): never {
  if (project && expectedRevision !== undefined && project.revision !== expectedRevision) {
    throw new ProjectPersistenceError('STALE_REVISION')
  }
  throw new ProjectPersistenceError('NOT_FOUND')
}

export async function createProject(
  db: Db,
  workspaceId: string,
  guestExpiresAt: Date,
  input: CreateProjectInput,
  now = new Date(),
  demo = false
): Promise<ProjectRecord> {
  const parsed = projectCreateSchema.parse(input)
  if (
    !workspaceId ||
    !Number.isFinite(guestExpiresAt.getTime()) ||
    guestExpiresAt.getTime() <= now.getTime()
  ) {
    throw new ProjectPersistenceError('NOT_FOUND')
  }
  const collection = db.collection<ProjectRecord>('projects')
  const occupied = await collection.find(
    { workspaceId, expiresAt: { $gt: now } },
    { projection: { projectSlot: 1 } }
  ).toArray()
  const usedSlots = new Set(occupied.map(({ projectSlot }) => projectSlot))

  for (let projectSlot = 1; projectSlot <= MAX_PROJECTS_PER_WORKSPACE; projectSlot += 1) {
    if (usedSlots.has(projectSlot)) continue
    let project: ProjectRecord = {
      _id: new ObjectId(),
      workspaceId,
      schemaVersion: 1,
      revision: 1,
      nextFindingNumber: 1,
      projectSlot,
      name: parsed.name,
      description: parsed.description,
      document: parsed.document ? {
        id: randomUuid(),
        title: parsed.document.title,
        content: parsed.document.content,
        version: 1,
        updatedAt: now
      } : null,
      reviews: [],
      recommendations: [],
      findings: [],
      relationships: [],
      activity: [],
      createdAt: now,
      updatedAt: now,
      expiresAt: guestExpiresAt
    }
    if (demo) {
      project.demo = true
      for (const source of sample.reviews) {
        const data = {...source,importId:randomUUID(),recommendations:parseReviewText(source.originalText)
          .map(({start,end,text})=>({start,end,displayText:text}))}
        project = makeImportCandidate(project,{...data,expectedRevision:project.revision},canonicalDigest(data),now).candidate
      }
    }
    assertProjectBsonSize(project)
    try {
      await collection.insertOne(project)
      return project
    } catch (error) {
      if (!isDuplicateKey(error)) throw error
      if (demo) {
        const existing = await collection.findOne({workspaceId,demo:true,expiresAt:{$gt:now}})
        if (existing) return existing
      }
    }
  }
  throw new ProjectPersistenceError('LIMIT_REACHED')
}

export async function listProjectSummaries(
  db: Db,
  workspaceId: string,
  now = new Date()
): Promise<ProjectSummary[]> {
  return db.collection<ProjectRecord>('projects').aggregate<ProjectSummary>([
    { $match: { workspaceId, expiresAt: { $gt: now } } },
    {
      $project: {
        _id: 1,
        revision: 1,
        name: 1,
        description: 1,
        createdAt: 1,
        updatedAt: 1,
        expiresAt: 1,
        counts: {
          reviews: { $size: '$reviews' },
          recommendations: { $size: '$recommendations' },
          findings: { $size: '$findings' },
          relationships: { $size: '$relationships' }
        }
      }
    },
    { $sort: { updatedAt: -1, _id: 1 } }
  ]).toArray()
}

export async function getProject(
  db: Db,
  workspaceId: string,
  id: string,
  now = new Date()
): Promise<ProjectRecord> {
  const project = await db.collection<ProjectRecord>('projects').findOne({
    _id: parseProjectId(id),
    workspaceId,
    expiresAt: { $gt: now }
  })
  if (!project) throw new ProjectPersistenceError('NOT_FOUND')
  return project
}

export async function updateProjectMetadata(
  db: Db,
  workspaceId: string,
  id: string,
  expectedRevision: number,
  patch: MetadataPatch,
  now = new Date()
): Promise<ProjectRecord> {
  const parsed = metadataPatchSchema.parse(patch)
  expectedRevisionSchema.parse(expectedRevision)
  const collection = db.collection<ProjectRecord>('projects')
  const objectId = parseProjectId(id)
  const filter: Filter<ProjectRecord> = {
    _id: objectId,
    workspaceId,
    expiresAt: { $gt: now },
    revision: expectedRevision
  }
  const current = await collection.findOne(filter)
  if (!current) {
    const owned = await collection.findOne(
      { _id: objectId, workspaceId, expiresAt: { $gt: now } },
      { projection: { revision: 1 } }
    )
    classifyMiss(owned, expectedRevision)
  }

  const document = Object.prototype.hasOwnProperty.call(parsed, 'document')
    ? parsed.document === null ? null : parsed.document ? {
      id: current.document?.id ?? randomUuid(),
      title: parsed.document.title,
      content: parsed.document.content,
      version: current.document
        ? current.document.version + Number(current.document.content !== parsed.document.content)
        : 1,
      updatedAt: now
    } : current.document
    : current.document
  const candidate: ProjectRecord = {
    ...current,
    name: parsed.name ?? current.name,
    description: parsed.description ?? current.description,
    document,
    revision: expectedRevision + 1,
    updatedAt: now
  }
  assertProjectBsonSize(candidate)

  const set: Partial<ProjectRecord> = {
    updatedAt: now,
    ...(parsed.name === undefined ? {} : { name: parsed.name }),
    ...(parsed.description === undefined ? {} : { description: parsed.description }),
    ...(Object.prototype.hasOwnProperty.call(parsed, 'document') ? { document } : {})
  }
  const updated = await collection.findOneAndUpdate(
    filter,
    { $set: set, $inc: { revision: 1 } },
    { returnDocument: 'after' }
  )
  if (updated) return updated

  const owned = await collection.findOne(
    { _id: objectId, workspaceId, expiresAt: { $gt: now } },
    { projection: { revision: 1 } }
  )
  classifyMiss(owned, expectedRevision)
}

export async function deleteProject(
  db: Db,
  workspaceId: string,
  id: string,
  expectedRevision: number,
  now = new Date()
): Promise<void> {
  expectedRevisionSchema.parse(expectedRevision)
  const collection = db.collection<ProjectRecord>('projects')
  const objectId = parseProjectId(id)
  const result = await collection.deleteOne({
    _id: objectId,
    workspaceId,
    expiresAt: { $gt: now },
    revision: expectedRevision
  })
  if (result.deletedCount === 1) return

  const owned = await collection.findOne(
    { _id: objectId, workspaceId, expiresAt: { $gt: now } },
    { projection: { revision: 1 } }
  )
  classifyMiss(owned, expectedRevision)
}

function canonicalDigest(input: Omit<ReviewImportInput, 'expectedRevision'>): string {
  return createHash('sha256').update(JSON.stringify({
    importId: input.importId,
    reviewerName: input.reviewerName,
    reviewerType: input.reviewerType,
    originalText: input.originalText,
    recommendations: input.recommendations.map(({ start, end, displayText }) => ({
      start,
      end,
      displayText
    }))
  })).digest('hex')
}

function importResult(
  project: ProjectRecord,
  reviewId: string,
  replayed: boolean
): ReviewImportResult {
  const review = project.reviews.find(({ id }) => id === reviewId)
  if (!review) throw new ReviewImportError('REVIEW_NOT_FOUND')
  const recommendations = project.recommendations
    .filter(({ reviewId: sourceReviewId }) => sourceReviewId === reviewId)
    .map((recommendation) => {
      const finding = project.findings.find(({ recommendationIds }) =>
        recommendationIds.includes(recommendation.id))
      if (!finding) throw new ReviewImportError('NOT_FOUND')
      return {
        id: recommendation.id,
        findingId: finding.id,
        findingNumber: finding.number,
        originalStart: recommendation.originalStart,
        originalEnd: recommendation.originalEnd,
        originalText: review.originalText.slice(
          recommendation.originalStart,
          recommendation.originalEnd
        ),
        displayText: recommendation.displayText,
        wasEdited: recommendation.wasEdited
      }
    })
  return { reviewId, revision: project.revision, replayed, recommendations }
}

function findReplay(
  project: ProjectRecord,
  importId: string,
  digest: string
): ReviewImportResult | undefined {
  const review = project.reviews.find(({ importId: savedImportId }) => savedImportId === importId)
  if (!review) return undefined
  if (review.requestDigest !== digest) throw new ReviewImportError('IMPORT_REUSED')
  return importResult(project, review.id, true)
}

function validateReviewSpans(rawText: string, spans: ReviewRecommendationInput[]): void {
  if (spans.length === 0) throw new ReviewImportError('INVALID_SPANS')
  const preview = parseReviewText(rawText)
  if (preview.length !== spans.length || preview.some(({start,end}, i) =>
    spans[i]?.start !== start || spans[i]?.end !== end)) {
    throw new ReviewImportError('INVALID_SPANS')
  }
  let previousEnd = -1
  for (const span of spans) {
    if (
      span.start < 0 ||
      span.end <= span.start ||
      span.end > rawText.length ||
      span.start < previousEnd ||
      rawText.slice(span.start, span.end).trim().length === 0
    ) {
      throw new ReviewImportError('INVALID_SPANS')
    }
    previousEnd = span.end
  }
}

function makeImportCandidate(
  project: ProjectRecord,
  input: ReviewImportInput,
  digest: string,
  now: Date
): { candidate: ProjectRecord; reviewId: string } {
  validateReviewSpans(input.originalText, input.recommendations)
  if (
    project.reviews.length >= 25 ||
    project.recommendations.length + input.recommendations.length > 500
  ) {
    throw new ReviewImportError('IMPORT_LIMIT')
  }

  const reviewId = randomUUID()
  const documentVersion = project.document?.version
  const review = {
    id: reviewId,
    importId: input.importId,
    requestDigest: digest,
    reviewerName: input.reviewerName,
    reviewerType: input.reviewerType,
    originalText: input.originalText,
    ...(documentVersion === undefined ? {} : { documentVersion }),
    importedAt: now
  }
  const recommendations = input.recommendations.map((span) => ({
    id: randomUUID(),
    reviewId,
    originalStart: span.start,
    originalEnd: span.end,
    displayText: span.displayText,
    wasEdited: span.displayText !== input.originalText.slice(span.start, span.end),
    createdAt: now
  }))

  const reviewById = new Map(project.reviews.map((entry) => [entry.id, entry]))
  const groupedFindingIds = new Map<string, string | null>()
  for (const existing of project.recommendations) {
    const sourceReview = reviewById.get(existing.reviewId)
    if (!sourceReview || sourceReview.documentVersion !== documentVersion) continue
    const key = exactGroupingKey(
      sourceReview.originalText.slice(existing.originalStart, existing.originalEnd)
    )
    if (!key) continue
    const memberships = project.findings.filter(({ recommendationIds }) =>
      recommendationIds.includes(existing.id))
    if (memberships.length !== 1) continue
    const prior = groupedFindingIds.get(key)
    const membership = memberships[0]!
    groupedFindingIds.set(key, prior === undefined ? membership.id : prior === membership.id ? prior : null)
  }

  const findings = project.findings.map((finding) => ({
    ...finding,
    recommendationIds: [...finding.recommendationIds]
  }))
  let nextFindingNumber = project.nextFindingNumber
  for (const recommendation of recommendations) {
    const key = exactGroupingKey(
      input.originalText.slice(recommendation.originalStart, recommendation.originalEnd)
    )
    let findingId = key ? groupedFindingIds.get(key) : undefined
    if (!findingId) {
      const newFinding = {
        id: randomUUID(),
        number: `RL-${String(nextFindingNumber).padStart(3, '0')}`,
        title: recommendation.displayText.trim().slice(0, 120),
        recommendationIds: [],
        membershipRevision: 1,
        decision: {
          status: 'Open',
          rationale: '',
          reviewedMembershipRevision: 0,
          updatedAt: now
        },
        implementation: null
      }
      if (findings.length >= 500) throw new ReviewImportError('IMPORT_LIMIT')
      nextFindingNumber += 1
      findings.push(newFinding)
      findingId = newFinding.id
      if (key) groupedFindingIds.set(key, findingId)
    }
    const finding = findings.find(({ id }) => id === findingId)
    if (!finding) throw new ReviewImportError('NOT_FOUND')
    if (finding.recommendationIds.length > 0) finding.membershipRevision += 1
    finding.recommendationIds.push(recommendation.id)
  }

  const candidate: ProjectRecord = {
    ...project,
    revision: project.revision + 1,
    nextFindingNumber,
    reviews: [...project.reviews, review],
    recommendations: [...project.recommendations, ...recommendations],
    findings,
    activity: [...project.activity, {
      id: randomUUID(),
      type: 'review.imported',
      entityId: reviewId,
      previousValue: { revision: project.revision },
      nextValue: {
        reviewId,
        recommendationCount: recommendations.length,
        findingCount: findings.length - project.findings.length
      },
      createdAt: now
    }],
    updatedAt: now
  }
  const result = ProjectRecordSchema.parse(candidate)
  if (auditCoverage(result).status !== 'complete') throw new ReviewImportError('INVALID_SPANS')
  if (BSON.calculateObjectSize(result) > 6 * 1024 * 1024) {
    throw new ReviewImportError('DOCUMENT_TOO_LARGE')
  }

  return { candidate: result, reviewId }
}

export async function importReview(
  db: Db,
  workspaceId: string,
  projectId: string,
  input: ReviewImportInput,
  now = new Date()
): Promise<ReviewImportResult> {
  const parsed = reviewImportInputSchema.parse(input)
  const { expectedRevision, ...canonicalInput } = parsed
  const digest = canonicalDigest(canonicalInput)
  const collection = db.collection<ProjectRecord>('projects')
  const objectId = parseProjectId(projectId)
  const ownerFilter: Filter<ProjectRecord> = {
    _id: objectId,
    workspaceId,
    expiresAt: { $gt: now }
  }
  const project = await collection.findOne(ownerFilter)
  if (!project) throw new ReviewImportError('NOT_FOUND')

  const replay = findReplay(project, parsed.importId, digest)
  if (replay) return replay
  if (project.revision !== expectedRevision) throw new ReviewImportError('STALE_REVISION')

  const { candidate, reviewId } = makeImportCandidate(project, parsed, digest, now)
  const updated = await collection.findOneAndUpdate(
    { ...ownerFilter, revision: expectedRevision },
    {
      $set: {
        reviews: candidate.reviews,
        recommendations: candidate.recommendations,
        findings: candidate.findings,
        activity: candidate.activity,
        nextFindingNumber: candidate.nextFindingNumber,
        updatedAt: candidate.updatedAt
      },
      $inc: { revision: 1 }
    },
    { returnDocument: 'after' }
  )
  if (updated) return importResult(updated, reviewId, false)

  const latest = await collection.findOne(ownerFilter)
  if (!latest) throw new ReviewImportError('NOT_FOUND')
  const concurrentReplay = findReplay(latest, parsed.importId, digest)
  if (concurrentReplay) return concurrentReplay
  throw new ReviewImportError('STALE_REVISION')
}

export async function getReviewSource(
  db: Db,
  workspaceId: string,
  projectId: string,
  reviewId: string,
  now = new Date()
): Promise<{
  review: ProjectRecord['reviews'][number]
  recommendations: ImportedOccurrence[]
}> {
  const project = await getProject(db, workspaceId, projectId, now)
  const review = project.reviews.find(({ id }) => id === reviewId)
  if (!review) throw new ReviewImportError('REVIEW_NOT_FOUND')
  const recommendations = importResult(project, review.id, false).recommendations
  return { review, recommendations }
}

function randomUuid(): string {
  return randomUUID()
}
