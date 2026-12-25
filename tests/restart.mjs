import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { randomBytes } from 'node:crypto'
import { MongoClient, ObjectId } from 'mongodb'

const origin = 'http://127.0.0.1:4329'
const env = {
  PORT:'4329', NODE_ENV:'test', APP_ORIGIN:origin,
  MONGODB_DB:'reviewledger_c01_test',
  MONGODB_URI:'mongodb://127.0.0.1:27017/reviewledger_c01_test?directConnection=true',
  SESSION_SECRET:randomBytes(32).toString('hex')
}
const client = new MongoClient(env.MONGODB_URI)
const projects = client.db(env.MONGODB_DB).collection('projects')
let server
async function start() {
  server = spawn(process.execPath,['server/dist/server.js'],{env,windowsHide:true})
  await once(server.stdout,'data',{signal:AbortSignal.timeout(10000)})
}
async function stop() {
  if (!server || server.exitCode !== null || server.signalCode) return
  const exited = once(server,'exit')
  server.kill()
  await exited
}
async function call(path,status,headers={},method='GET',body) {
  const response = await fetch(origin+'/api/v1/'+path,{
    headers:{Origin:origin,'Content-Type':'application/json',...headers},
    method,body:JSON.stringify(body),signal:AbortSignal.timeout(6000)
  })
  assert.equal(response.status,status,method+' '+path+' returned '+response.status)
  return response
}
async function guest() {
  const response = await call('workspace',200,{'X-Requested-With':'ReviewLedger'},'POST',{})
  return {Cookie:response.headers.get('set-cookie').split(';')[0],
    'X-CSRF-Token':(await response.json()).data.csrfToken}
}
let id
try {
  await start()
  await call('projects',401)
  await call('workspace',403,{},'POST',{})
  const a = await guest()
  const b = await guest()
  await call('projects',403,{Cookie:a.Cookie},'POST',{name:'blocked'})
  await call('projects',403,{...a,Origin:'https://example.invalid'},'POST',{name:'blocked'})
  await call('projects',400,a,'POST',{name:'blocked',workspaceId:'forged'})
  const created = (await (await call('projects',201,a,'POST',{name:'Fictional gateway'})).json()).data
  id = new ObjectId(created.id)
  assert.equal(created.workspaceId,undefined)
  assert.equal((await projects.findOne({_id:id})).revision,1)
  const path = 'projects/'+id
  await call(path,200,a,'PATCH',{expectedRevision:1,name:'Fictional gateway revised'})
  for(let i=0;i<30;i++)await call(path+'/report',200,a)
  await call(path+'/report',429,a)
  await stop()
  await start()
  await call(path+'/report',429,a)
  const saved = (await (await call(path,200,a)).json()).data
  assert.equal(saved.revision,2)
  assert.equal(saved.name,'Fictional gateway revised')
  assert.equal(saved.expiresAt,created.expiresAt)
  await call(path,404,b)
  await call(path,404,b,'DELETE',{expectedRevision:2})
  await call(path,409,a,'PATCH',{expectedRevision:1,name:'Stale'})
  await call(path,409,a,'DELETE',{expectedRevision:1})
  await call('workspace/clear',403,{Cookie:a.Cookie},'DELETE',{confirm:'DELETE'})
  await call('workspace/clear',400,a,'DELETE',{confirm:'no'})
  await call('workspace/clear',204,b,'DELETE',{confirm:'DELETE'})
  await call('projects',401,b)
  await call(path,200,a)
  const third=await guest()
  const demo=(await (await call('workspace/demo',200,third,'POST',{})).json()).data
  const demoId=new ObjectId(demo.id)
  assert.ok(await projects.findOne({_id:demoId}))
  await call('workspace/clear',204,third,'DELETE',{confirm:'DELETE'})
  assert.equal(await projects.findOne({_id:demoId}),null)
  await call('projects',401,third)
  await call(path,204,a,'DELETE',{expectedRevision:2})
  assert.equal(await projects.findOne({_id:id}),null)
  console.log('Restart, direct MongoDB checks, isolation, CSRF, origin, stale edits and deletion passed')
} finally {
  await stop()
  if (id) await projects.deleteOne({_id:id})
  await client.close()
}
