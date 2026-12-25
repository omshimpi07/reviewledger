import { expect, test } from 'vitest'
import request from 'supertest'
import { createApp } from '../src/app.js'

const api = request(createApp())
test('reports process health', async () => {
  await api.get('/health').expect(200, { data: { service: 'ReviewLedger', status: 'ok' } })
})
test('unknown APIs return JSON', async () => {
  await api.get('/api/v1/unknown').expect('Content-Type', /json/).expect(404)
})
test.each([['{',400],[JSON.stringify({ text:'a'.repeat(1048576) }),413]] as const)(
  'rejects invalid request %#', async (body, status) => {
    const response = await api.post('/api/v1/unknown').type('json').send(body).expect(status)
    expect(response.body.error.code).toBe('INVALID_BODY')
  }
)
