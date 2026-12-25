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
  ensureProjectIndexes
} from '../src/database/projects.js'

const TEST_DATABASE = 'reviewledger_c01_test'
const SESSION_SECRET = crypto.randomUUID()

let runtime: MongoRuntime
let fixtureIds: ObjectId[] = []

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
    await runtime.db.collection('projects').updateOne(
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
})
