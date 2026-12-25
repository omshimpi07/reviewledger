import { randomUUID } from 'node:crypto'
import {
  BSON,
  MongoServerError,
  ObjectId,
  type Db,
  type Filter,
  type WithId
} from 'mongodb'
import { z } from 'zod'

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
  now = new Date()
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
    const project: ProjectRecord = {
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
    assertProjectBsonSize(project)
    try {
      await collection.insertOne(project)
      return project
    } catch (error) {
      if (!isDuplicateKey(error)) throw error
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

function randomUuid(): string {
  return randomUUID()
}
