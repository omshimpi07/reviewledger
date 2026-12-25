import {test,expect} from 'vitest'
import type {Db} from 'mongodb'
import type {Response} from 'express'
import {budgets} from '../src/limits.js'

test('quota keys are pseudonymous and distinct by IP, limits return a retry time',async()=>{
  const keys=new Set<string>()
  const db={collection:()=>({findOneAndUpdate:async({_id}:{_id:string})=>{
    keys.add(_id)
    return {count:31}
  }})} as unknown as Db
  const res={set(name:string,value:string){expect(name).toBe('Retry-After');expect(Number(value)).toBeGreaterThan(0);return this},
    status(code:number){expect(code).toBe(429);return this},json(){}}
  const limits=budgets(db,crypto.randomUUID())
  for(const ip of ['192.0.2.1','192.0.2.2']) expect(await limits.guest(ip,res as unknown as Response)).toBe(false)
  expect(keys.size).toBe(2)
  for(const key of keys)expect(key).toMatch(/^[a-f0-9]{64}$/)
})
test('concurrent work is bounded independently per workspace and released on close',async()=>{
  const db={collection:()=>({findOneAndUpdate:async()=>({count:1})})} as unknown as Db
  const limits=budgets(db,crypto.randomUUID())
  const guard=limits.guard('preview')
  const release:Array<()=>void>=[]
  let accepted=0
  let blocked=0
  const response={
    once(_:string,cb:()=>void){release.push(cb)},
    set(){return this},
    status(n:number){expect(n).toBe(429);blocked++;return this},json(){}
  } as unknown as Response
  const run=(workspaceId:string)=>guard({session:{workspaceId}} as import('express').Request,response,()=>{accepted++})
  await Promise.all([run('a'),run('a'),run('a'),run('b')])
  expect([accepted,blocked]).toEqual([3,1])
  release.shift()!()
  await run('a')
  expect(accepted).toBe(4)
  release.forEach(done=>done())
  expect(limits.active.size).toBe(0)
})
