import {test,expect} from 'vitest'
import session from 'express-session'
import request from 'supertest'
import type {Db} from 'mongodb'
import {hosting} from '../src/hosting.js'
import {createApp} from '../src/app.js'

const origin='https://ledger.example'
const env={NODE_ENV:'production',APP_ORIGIN:origin,MONGODB_URI:'mongodb+srv://example.invalid'}
function fakeServer(outage=false){
  const db={collection:()=>({findOneAndUpdate:async()=>({count:1})}),command:async()=>{throw Error('simulated outage')}} as unknown as Db
  const store=new session.MemoryStore()
  if(outage)store.get=(_,done)=>done(Error('internal store error'))
  return createApp(undefined,{production:true,origin,db,store,secret:crypto.randomUUID()})
}
test('hosted startup requires HTTPS and secure Mongo configuration',()=>{
  expect(hosting({},3000).host).toBe('127.0.0.1')
  expect(hosting({...env,APP_ORIGIN:undefined,RENDER_EXTERNAL_URL:origin},3000).origin).toBe(origin)
  expect(hosting(env,3000).host).toBe('0.0.0.0')
  for(const APP_ORIGIN of ['', 'http://ledger.example','https://ledger.example/path']){
    expect(()=>hosting({...env,APP_ORIGIN},3000)).toThrow()
  }
  expect(()=>hosting({...env,MONGODB_URI:env.MONGODB_URI+'/?tls=false'},3000)).toThrow()
})
test('simulated HTTPS proxy sets secure session and readiness detects an outage',async()=>{
  const api=request(fakeServer())
  await api.get('/ready').expect(503)
  const r=await api.post('/api/v1/workspace').set({'X-Forwarded-Proto':'https','X-Requested-With':'ReviewLedger',Origin:origin}).send({}).expect(200)
  expect(r.headers['strict-transport-security']).toBeTruthy()
  for(const attr of ['HttpOnly','Secure','SameSite=Lax'])expect(r.headers['set-cookie']?.[0]).toContain(attr)
})
test('workspace rate limiter rejects excessive attempts',async()=>{
  const api=request(fakeServer())
  for(let i=0;i<61;i++)await api.post('/api/v1/workspace').set('Origin',origin).send({}).expect(i===60?429:403)
})
test('session lookup errors return a generic 503',async()=>{
  const api=request(fakeServer(true))
  const r=await api.post('/api/v1/workspace').set({'X-Forwarded-Proto':'https','X-Requested-With':'ReviewLedger',Origin:origin}).send({}).expect(200)
  const cookie=String(r.headers['set-cookie']?.[0]).split(';')[0]!
  const failed=await api.get('/api/v1/projects').set('Cookie',cookie).expect(503)
  expect(failed.body.error.code).toBe('SESSION_UNAVAILABLE')
  expect(failed.text).not.toContain('internal store error')
})
