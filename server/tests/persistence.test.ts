import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest'
import request from 'supertest'
import { ObjectId } from 'mongodb'
import { createApp } from '../src/app.js'
import {
  connectMongo,
  GUEST_LIFETIME_MS,
  type MongoRuntime
} from '../src/database/mongo.js'
import {
  assertProjectBsonSize,
  createProject,
  deleteProject,
  getProject,
  listProjectSummaries,
  MAX_PROJECT_BSON_BYTES,
  ProjectPersistenceError,
  updateProjectMetadata,
  ensureProjectIndexes,
  getReviewSource,
  type ProjectRecord
} from '../src/database/projects.js'
import { parseReviewText } from '../src/reviews/parser.js'

const TEST_DATABASE = 'reviewledger_c01_test'
const SESSION_SECRET = crypto.randomUUID()

let runtime: MongoRuntime
let fixtureIds: ObjectId[] = []
let sessionFixtureIds: string[] = []

function localTestUri(): string {
  const uri = process.env.C01_TEST_MONGODB_URI ?? 'mongodb://127.0.0.1:27017/reviewledger_c01_test'
  const parsed = new URL(uri)
  const hostname = parsed.hostname.replace(/^\[|\]$/g, '')
  const pathDatabase = decodeURIComponent(parsed.pathname.replace(/^\/+/, ''))
  if (
    parsed.protocol !== 'mongodb:' ||
    !['localhost', '127.0.0.1', '::1'].includes(hostname) ||
    pathDatabase !== TEST_DATABASE || parsed.search || parsed.username || parsed.password
  ) {
    throw new Error('Integration tests require local MongoDB and the dedicated C01 test database')
  }
  return uri + "?directConnection=true"
}

async function createFixture(workspaceId = 'workspace-fixture-a') {
  const project = await createProject(
    runtime.db,
    workspaceId,
    new Date(Date.now() + GUEST_LIFETIME_MS),
    { name: 'Fictional fixture project', description: 'Test-only engineering notes' }
  )
  fixtureIds.push(project._id)
  return project
}

async function expectPersistenceCode(
  operation: Promise<unknown>,
  code: ProjectPersistenceError['code']
): Promise<void> {
  await expect(operation).rejects.toMatchObject({ code })
}

async function createReviewWorkspace(name = 'Fictional review workspace') {
  const api = request.agent(createApp(undefined, {
    db: runtime.db,
    origin: 'http://localhost:5173',
    store: runtime.sessionStore,
    secret: SESSION_SECRET
  }))
  const workspace = await api.post('/api/v1/workspace')
    .set('Origin', 'http://localhost:5173')
    .set('X-Requested-With', 'ReviewLedger')
    .send({})
    .expect(200)
  const cookieHeader = workspace.headers['set-cookie']?.[0]
  if (!cookieHeader) throw new Error('Test workspace cookie missing')
  const cookieValue = decodeURIComponent(cookieHeader.split(';', 1)[0]!.split('=').slice(1).join('='))
  sessionFixtureIds.push(cookieValue.replace(/^s:/, '').split('.')[0]!)
  const csrfToken = workspace.body.data.csrfToken as string
  const projectResponse = await api.post('/api/v1/projects')
    .set('Origin', 'http://localhost:5173')
    .set('X-CSRF-Token', csrfToken)
    .send({ name, document: { title: 'Fictional design', content: 'Fictional source document.' } })
    .expect(201)
  const projectId = projectResponse.body.data.id as string
  fixtureIds.push(new ObjectId(projectId))
  return { api, csrfToken, projectId }
}

function csrfPost(api: ReturnType<typeof request.agent>, path: string, csrfToken: string) {
  return api.post(path).set('Origin', 'http://localhost:5173').set('X-CSRF-Token', csrfToken)
}

function csrfPatch(api: ReturnType<typeof request.agent>, path: string, csrfToken: string) {
  return api.patch(path).set('Origin', 'http://localhost:5173').set('X-CSRF-Token', csrfToken)
}

describe('MongoDB project persistence', () => {
  beforeAll(async () => {
    runtime = await connectMongo({
      MONGODB_URI: localTestUri(),
      MONGODB_DB: TEST_DATABASE,
      SESSION_SECRET
    })
    await ensureProjectIndexes(runtime.db)
  }, 20_000)

  afterEach(async () => {
    for (const id of fixtureIds) {
      await runtime.db.collection('projects').deleteOne({ _id: id })
    }
    fixtureIds = []
    for (const id of sessionFixtureIds) {
      await runtime.db.collection<{ _id: string }>('sessions').deleteOne({ _id: id })
    }
    sessionFixtureIds = []
  })

  afterAll(async () => {
    if (runtime) await runtime.close()
  })

  test('creates, summarizes, retrieves, edits and deletes an owned project', async () => {
    const expiresAt = new Date(Date.now() + GUEST_LIFETIME_MS)
    const project = await createProject(runtime.db, 'workspace-crud', expiresAt, {
      name: 'API review',
      description: 'Fictional review workspace',
      document: { title: 'Service design', content: 'Keep writes atomic.' }
    })
    fixtureIds.push(project._id)

    expect(project.revision).toBe(1)
    expect(project.schemaVersion).toBe(1)
    expect(project.expiresAt).toEqual(expiresAt)
    expect(project.document?.version).toBe(1)
    expect((await listProjectSummaries(runtime.db, 'workspace-crud'))).toHaveLength(1)
    expect((await getProject(runtime.db, 'workspace-crud', project._id.toHexString())).name)
      .toBe('API review')

    const updated = await updateProjectMetadata(
      runtime.db,
      'workspace-crud',
      project._id.toHexString(),
      1,
      { name: 'API review edited', document: { title: 'Service design', content: 'Use CAS writes.' } }
    )
    expect(updated.revision).toBe(2)
    expect(updated.document?.version).toBe(2)
    expect(updated.expiresAt).toEqual(expiresAt)

    await deleteProject(runtime.db, 'workspace-crud', project._id.toHexString(), 2)
    await expectPersistenceCode(
      getProject(runtime.db, 'workspace-crud', project._id.toHexString()),
      'NOT_FOUND'
    )
  })

  test('isolates projects by trusted workspace identity', async () => {
    const project = await createFixture('workspace-owner')
    const id = project._id.toHexString()

    await expectPersistenceCode(getProject(runtime.db, 'workspace-other', id), 'NOT_FOUND')
    expect(await listProjectSummaries(runtime.db, 'workspace-other')).toEqual([])
    await expectPersistenceCode(
      updateProjectMetadata(runtime.db, 'workspace-other', id, 1, { name: 'Intrusion attempt' }),
      'NOT_FOUND'
    )
    await expectPersistenceCode(deleteProject(runtime.db, 'workspace-other', id, 1), 'NOT_FOUND')
    expect((await getProject(runtime.db, 'workspace-owner', id)).name)
      .toBe('Fictional fixture project')
  })

  test('rejects invalid identifiers without querying another project', async () => {
    await expectPersistenceCode(getProject(runtime.db, 'workspace-owner', 'not-an-object-id'), 'INVALID_ID')
  })

  test('enforces expiry before asynchronous TTL cleanup', async () => {
    const project = await createFixture('workspace-expiring')
    const id = project._id.toHexString()
    await runtime.db.collection<ProjectRecord>('projects').updateOne(
      { _id: project._id },
      { $set: { expiresAt: new Date(Date.now() - 1) } }
    )

    expect(await listProjectSummaries(runtime.db, 'workspace-expiring')).toEqual([])
    await expectPersistenceCode(getProject(runtime.db, 'workspace-expiring', id), 'NOT_FOUND')
    await expectPersistenceCode(
      updateProjectMetadata(runtime.db, 'workspace-expiring', id, 1, { name: 'Expired edit' }),
      'NOT_FOUND'
    )
    await expectPersistenceCode(deleteProject(runtime.db, 'workspace-expiring', id, 1), 'NOT_FOUND')
  })

  test('detects stale and concurrent expected-revision writes atomically', async () => {
    const project = await createFixture('workspace-revisions')
    const id = project._id.toHexString()
    await updateProjectMetadata(runtime.db, 'workspace-revisions', id, 1, { name: 'First edit' })
    await expectPersistenceCode(
      updateProjectMetadata(runtime.db, 'workspace-revisions', id, 1, { name: 'Stale edit' }),
      'STALE_REVISION'
    )

    const outcomes = await Promise.allSettled([
      updateProjectMetadata(runtime.db, 'workspace-revisions', id, 2, { name: 'Concurrent A' }),
      updateProjectMetadata(runtime.db, 'workspace-revisions', id, 2, { name: 'Concurrent B' })
    ])
    expect(outcomes.filter(({ status }) => status === 'fulfilled')).toHaveLength(1)
    expect(outcomes.filter(({ status }) => status === 'rejected')).toHaveLength(1)
    expect((await getProject(runtime.db, 'workspace-revisions', id)).revision).toBe(3)
  })

  test('enforces the ten-project workspace quota under concurrent creates', async () => {
    const workspaceId = 'workspace-quota-race'
    const deadline = new Date(Date.now() + GUEST_LIFETIME_MS)
    const attempts = await Promise.allSettled(
      Array.from({ length: 12 }, (_, index) =>
        createProject(runtime.db, workspaceId, deadline, { name: `Fictional project ${index}` })
      )
    )
    const created = attempts.filter(
      (result): result is PromiseFulfilledResult<Awaited<ReturnType<typeof createProject>>> =>
        result.status === 'fulfilled'
    )
    fixtureIds.push(...created.map(({ value }) => value._id))
    expect(created).toHaveLength(10)
    expect(attempts.filter(({ status }) => status === 'rejected')).toHaveLength(2)
    expect(await listProjectSummaries(runtime.db, workspaceId)).toHaveLength(10)
  })

  test('creates the workspace, expiry and unique project-slot indexes', async () => {
    await ensureProjectIndexes(runtime.db)
    const indexes = await runtime.db.collection('projects').listIndexes().toArray()
    expect(indexes).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'workspace_updated', key: { workspaceId: 1, updatedAt: -1 } }),
      expect.objectContaining({
        name: 'project_expiry',
        key: { expiresAt: 1 },
        expireAfterSeconds: 0
      }),
      expect.objectContaining({
        name: 'workspace_project_slot',
        key: { workspaceId: 1, projectSlot: 1 },
        unique: true
      })
    ]))
  })

  test('rejects an oversized BSON project document at the hard limit', async () => {
    const project = await createFixture('workspace-bson-size')
    const tooLarge = {
      ...project,
      activity: [{
        id: '00000000-0000-4000-8000-000000000001',
        type: 'fixture',
        entityId: 'fixture',
        previousValue: 'x'.repeat(MAX_PROJECT_BSON_BYTES),
        nextValue: null,
        createdAt: new Date()
      }]
    } as typeof project
    expect(() => assertProjectBsonSize(tooLarge)).toThrowError(
      expect.objectContaining({ code: 'DOCUMENT_TOO_LARGE' })
    )
  })

  test('persists a server-generated workspace session with a fixed deadline', async () => {
    const api = request.agent(createApp(undefined, {
      db: runtime.db, origin:'http://localhost:5173',
      store: runtime.sessionStore,
      secret: SESSION_SECRET
    }))
    const first = await api.post('/api/v1/workspace').set('Origin','http://localhost:5173')
      .set('X-Requested-With','ReviewLedger').send({}).expect(200)
    const cookieHeader = first.headers['set-cookie']?.[0]
    expect(cookieHeader).toBeDefined()
    const cookieValue = decodeURIComponent(cookieHeader!.split(';', 1)[0]!.split('=').slice(1).join('='))
    const sessionId = cookieValue.replace(/^s:/, '').split('.')[0]!
    const sessions = runtime.db.collection<{ _id: string; session?: unknown }>('sessions')
    const sessionRecord = await sessions.findOne({ _id: sessionId })
    expect(sessionRecord).not.toBeNull()
    const persistedSession = typeof sessionRecord?.session === 'string'
      ? JSON.parse(sessionRecord.session) as Record<string, unknown>
      : sessionRecord?.session as Record<string, unknown>
    const workspaceId = persistedSession.workspaceId
    const deadline = persistedSession.workspaceExpiresAt
    expect(workspaceId).toEqual(expect.any(String))
    expect(deadline).toEqual(expect.any(Number))
    expect((deadline as number) - Date.now()).toBeGreaterThan(0)
    expect((deadline as number) - Date.now()).toBeLessThanOrEqual(GUEST_LIFETIME_MS)

    await api.get('/api/v1/unknown').expect(404)
    const afterRequest = await sessions.findOne({ _id: sessionId })
    const sessionAfterRequest = typeof afterRequest?.session === 'string'
      ? JSON.parse(afterRequest.session) as Record<string, unknown>
      : afterRequest?.session as Record<string, unknown>
    expect(sessionAfterRequest.workspaceId).toBe(workspaceId)
    expect(sessionAfterRequest.workspaceExpiresAt).toBe(deadline)


    const expiredSession = { ...sessionAfterRequest, workspaceExpiresAt: Date.now() - 1 }
    await sessions.updateOne(
      { _id: sessionId },
      {
        $set: {
          session: typeof afterRequest?.session === 'string'
            ? JSON.stringify(expiredSession)
            : expiredSession
        }
      }
    )
    await api.get('/api/v1/projects').expect(401)
    await sessions.deleteOne({_id:sessionId})
  })

  test('parses list items, continuations and paragraphs with exact UTF-16 source spans', () => {
    const rawText = '1. Keep the API stable.\r\n   Include continuations.\r\n\r\nA separate paragraph.'
    const spans = parseReviewText(rawText)
    expect(spans.map(({ text }) => text)).toEqual([
      'Keep the API stable.\r\n   Include continuations.',
      'A separate paragraph.'
    ])
    for (const span of spans) {
      expect(rawText.slice(span.start, span.end)).toBe(span.text)
    }
  })

  test('previews recommendations without writing and preserves exact source offsets', async () => {
    const { api, csrfToken, projectId } = await createReviewWorkspace()
    const rawText = '- Keep CRLF intact.\r\n- Preserve source attribution.'
    const before = await api.get(`/api/v1/projects/${projectId}`).expect(200)
    const response = await csrfPost(api, `/api/v1/projects/${projectId}/reviews/preview`, csrfToken)
      .send({ reviewerName: 'Fictional Reviewer', reviewerType: 'human', originalText: rawText })
      .expect(200)

    expect(response.body.data.spans.map(({ text }: { text: string }) => text)).toEqual([
      'Keep CRLF intact.',
      'Preserve source attribution.'
    ])
    for (const span of response.body.data.spans as Array<{ start: number; end: number; text: string }>) {
      expect(rawText.slice(span.start, span.end)).toBe(span.text)
    }
    const after = await api.get(`/api/v1/projects/${projectId}`).expect(200)
    expect(after.body.data.revision).toBe(before.body.data.revision)
    expect(after.body.data.reviews).toHaveLength(0)
    expect(after.body.data.recommendations).toHaveLength(0)
  })

  test('imports exact spans atomically, groups exact text per document version and preserves decisions', async () => {
    const { api, csrfToken, projectId } = await createReviewWorkspace()
    const rawOne = '- Preserve typed identifiers.'
    const first = await csrfPost(api, `/api/v1/projects/${projectId}/reviews`, csrfToken)
      .send({
        expectedRevision: 1,
        importId: 'fictional-import-one',
        reviewerName: 'Fictional Reviewer One',
        reviewerType: 'human',
        originalText: rawOne,
        recommendations: [{ start: 2, end: rawOne.length, displayText: 'Preserve typed identifiers.' }]
      })
      .expect(201)
    const firstOccurrence = first.body.data.recommendations[0] as { findingId: string; id: string }
    const storedBeforeSecond = await runtime.db.collection<ProjectRecord>('projects').findOne({
      _id: new ObjectId(projectId)
    })
    const firstFinding = storedBeforeSecond!.findings.find(({ id }) => id === firstOccurrence.findingId)!
    await runtime.db.collection('projects').updateOne(
      { _id: new ObjectId(projectId), 'findings.id': firstFinding.id },
      {
        $set: {
          'findings.$.decision.status': 'Accepted',
          'findings.$.decision.rationale': 'Fictional accepted decision',
          'findings.$.decision.reviewedMembershipRevision': firstFinding.membershipRevision
        }
      }
    )

    const rawTwo = '* Preserve typed identifiers.'
    const second = await csrfPost(api, `/api/v1/projects/${projectId}/reviews`, csrfToken)
      .send({
        expectedRevision: 2,
        importId: 'fictional-import-two',
        reviewerName: 'Fictional Reviewer Two',
        reviewerType: 'human',
        originalText: rawTwo,
        recommendations: [{ start: 2, end: rawTwo.length, displayText: 'Preserve typed identifiers.' }]
      })
      .expect(201)
    expect(second.body.data.recommendations[0].findingId).toBe(firstOccurrence.findingId)

    const merged = await runtime.db.collection<ProjectRecord>('projects').findOne({ _id: new ObjectId(projectId) })
    const decided = merged!.findings.find(({ id }) => id === firstOccurrence.findingId)!
    expect(decided.decision.status).toBe('Accepted')
    expect(decided.decision.reviewedMembershipRevision).toBe(1)
    expect(decided.membershipRevision).toBe(2)
    expect(decided.recommendationIds).toHaveLength(2)

    await csrfPatch(api, `/api/v1/projects/${projectId}`, csrfToken)
      .send({
        expectedRevision: 3,
        document: { title: 'Fictional design revision two', content: 'Changed fictional context.' }
      })
      .expect(200)

    const newContextText = '- Preserve typed identifiers.\r\n- Do not preserve typed identifiers.'
    const third = await csrfPost(api, `/api/v1/projects/${projectId}/reviews`, csrfToken)
      .send({
        expectedRevision: 4,
        importId: 'fictional-import-three',
        reviewerName: 'Fictional Reviewer Three',
        reviewerType: 'other',
        originalText: newContextText,
        recommendations: [
          { start: 2, end: 29, displayText: 'Preserve typed identifiers.' },
          { start: 33, end: newContextText.length, displayText: 'Do not preserve typed identifiers.' }
        ]
      })
      .expect(201)
    const occurrences = third.body.data.recommendations as Array<{ findingId: string }>
    expect(occurrences[0]!.findingId).not.toBe(firstOccurrence.findingId)
    expect(occurrences[0]!.findingId).not.toBe(occurrences[1]!.findingId)

    const persisted = await runtime.db.collection<ProjectRecord>('projects').findOne({ _id: new ObjectId(projectId) })
    for (const recommendation of persisted!.recommendations) {
      const ownerFindings = persisted!.findings.filter(({ recommendationIds }) =>
        recommendationIds.includes(recommendation.id))
      expect(ownerFindings).toHaveLength(1)
    }
  })

  test('retrieves raw review text and safe reviewer attribution only for its owner', async () => {
    const owner = await createReviewWorkspace('Fictional raw review project')
    const foreign = await createReviewWorkspace('Fictional foreign project')
    const rawText = 'First line\r\nSecond line with exact punctuation: A != B.'
    const imported = await csrfPost(owner.api, `/api/v1/projects/${owner.projectId}/reviews`, owner.csrfToken)
      .send({
        expectedRevision: 1,
        importId: 'fictional-raw-import',
        reviewerName: 'Fictional Attributed Reviewer',
        reviewerType: 'ai',
        originalText: rawText,
        recommendations: [{ start: 0, end: rawText.length, displayText: 'Edited summary, not a quotation' }]
      })
      .expect(201)
    const reviewId = imported.body.data.reviewId as string

    const source = await owner.api
      .get(`/api/v1/projects/${owner.projectId}/reviews/${reviewId}`)
      .expect(200)
    expect(source.body.data.review.originalText).toBe(rawText)
    expect(source.body.data.review.reviewerName).toBe('Fictional Attributed Reviewer')
    expect(source.body.data.review.reviewerType).toBe('ai')
    expect(source.body.data.recommendations[0].originalText).toBe(rawText)
    expect(source.body.data.recommendations[0].displayText).toBe('Edited summary, not a quotation')
    expect(source.body.data.review).not.toHaveProperty('requestDigest')
    expect(source.body.data.review).not.toHaveProperty('importId')

    await foreign.api
      .get(`/api/v1/projects/${owner.projectId}/reviews/${reviewId}`)
      .expect(404)
  })

  test('rejects missing, overlapping, unordered and out-of-bounds import spans without writes', async () => {
    const { api, csrfToken, projectId } = await createReviewWorkspace('Fictional invalid spans project')
    const requestBody = {
      expectedRevision: 1,
      reviewerName: 'Fictional Reviewer',
      reviewerType: 'human',
      originalText: 'Alpha beta gamma',
      importId: 'fictional-invalid-spans'
    }
    const invalidLists = [
      [{start:0,end:5,displayText:'Lost remaining text'}],
      [],
      [{ start: 0, end: 6, displayText: 'Alpha' }, { start: 4, end: 9, displayText: 'Overlap' }],
      [{ start: 6, end: 11, displayText: 'beta' }, { start: 0, end: 5, displayText: 'Alpha' }],
      [{ start: 0, end: 99, displayText: 'Out of bounds' }]
    ]
    for (const recommendations of invalidLists) {
      await csrfPost(api, `/api/v1/projects/${projectId}/reviews`, csrfToken)
        .send({ ...requestBody, recommendations })
        .expect(422)
    }
    const persisted = await runtime.db.collection<ProjectRecord>('projects').findOne({ _id: new ObjectId(projectId) })
    expect(persisted!.revision).toBe(1)
    expect(persisted!.reviews).toHaveLength(0)
    expect(persisted!.recommendations).toHaveLength(0)
  })

  test('replays same import before stale revision checks and conflicts on changed content', async () => {
    const { api, csrfToken, projectId } = await createReviewWorkspace('Fictional replay project')
    const body = {
      expectedRevision: 1,
      importId: 'fictional-stable-import',
      reviewerName: 'Fictional Replay Reviewer',
      reviewerType: 'human',
      originalText: 'Preserve exact replay.',
      recommendations: [{ start: 0, end: 22, displayText: 'Preserve exact replay.' }]
    }
    const first = await csrfPost(api, `/api/v1/projects/${projectId}/reviews`, csrfToken)
      .send(body)
      .expect(201)
    const replay = await csrfPost(api, `/api/v1/projects/${projectId}/reviews`, csrfToken)
      .send(body)
      .expect(200)
    expect(replay.body.data.reviewId).toBe(first.body.data.reviewId)
    expect(replay.body.data.revision).toBe(2)

    await csrfPost(api, `/api/v1/projects/${projectId}/reviews`, csrfToken)
      .send({ ...body, originalText: 'Different content.' })
      .expect(409)
    const persisted = await runtime.db.collection('projects').findOne({ _id: new ObjectId(projectId) })
    expect(persisted!.revision).toBe(2)
    expect(persisted!.reviews).toHaveLength(1)
  })

  test('concurrent identical imports create one review and replay the losing request', async () => {
    const { api, csrfToken, projectId } = await createReviewWorkspace('Fictional concurrent import project')
    const body = {
      expectedRevision: 1,
      importId: 'fictional-concurrent-import',
      reviewerName: 'Fictional Concurrent Reviewer',
      reviewerType: 'human',
      originalText: 'One import record.',
      recommendations: [{ start: 0, end: 18, displayText: 'One import record.' }]
    }
    const send = () => csrfPost(api, `/api/v1/projects/${projectId}/reviews`, csrfToken)
      .send(body)
    const responses = await Promise.all([send(), send()])
    expect(responses.map(({ status }) => status).sort()).toEqual([200, 201])
    expect(responses[0].body.data.reviewId).toBe(responses[1].body.data.reviewId)
    const persisted = await runtime.db.collection('projects').findOne({ _id: new ObjectId(projectId) })
    expect(persisted!.revision).toBe(2)
    expect(persisted!.reviews).toHaveLength(1)
    expect(persisted!.recommendations).toHaveLength(1)
    expect(await getReviewSource(
      runtime.db,
      persisted!.workspaceId,
      projectId,
      persisted!.reviews[0].id
    )).toMatchObject({ review: { originalText: body.originalText } })
  })
})
