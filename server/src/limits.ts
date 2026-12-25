import {createHmac} from 'node:crypto'
import type {Db} from 'mongodb'
import type {RequestHandler,Response} from 'express'
import {ipKeyGenerator} from 'express-rate-limit'

const hour=3600000
const caps={allGuests:300,guest:30,project:20,demo:12,preview:60,import:30,report:30,analysis:180,global:200}
type Budget=keyof typeof caps
type Counter={_id:string;count:number;expiresAt:Date}

export function budgets(db:Db,secret:string){
  const counters=db.collection<Counter>('usage_limits')
  async function spend(operation:Budget,scope:string,res:Response){
    const now=Date.now()
    const window=Math.floor(now/hour)
    const expiresAt=new Date((window+1)*hour)
    const _id=createHmac('sha256',secret).update(JSON.stringify(['quota',operation,scope,window])).digest('hex')
    const result=await counters.findOneAndUpdate({_id},
      {$inc:{count:1},$setOnInsert:{expiresAt}},{upsert:true,returnDocument:'after'})
    if(result && result.count<=caps[operation])return true
    res.set('Retry-After',String(Math.ceil((expiresAt.getTime()-now)/1000)))
    res.status(429).json({error:{code:'RATE_LIMIT',message:'Hourly limit reached. Try again next hour.'}})
    return false
  }
  const active=new Map<string,number>()
  function guard(operation:Exclude<Budget,'guest'|'global'|'allGuests'>):RequestHandler{
    return async(req,res,next)=>{
      const workspace=req.session.workspaceId!
      if((active.get(workspace)??0)>=2){
        res.set('Retry-After','2').status(429).json({error:{code:'BUSY',message:'Workspace busy. Try again shortly.'}})
        return
      }
      active.set(workspace,(active.get(workspace)??0)+1)
      res.once('close',()=>{
        const remaining=(active.get(workspace)??1)-1
        if(remaining)active.set(workspace,remaining)
        else active.delete(workspace)
      })
      const creation=operation==='project'||operation==='demo'
      if(!await spend(operation,creation?ipKeyGenerator(req.ip!):workspace,res))return
      if(creation && !await spend('global','service',res))return
      next()
    }
  }
  return {guard,active,guest:async(ip:string,res:Response)=>await spend('guest',ipKeyGenerator(ip),res) && spend('allGuests','service',res)}
}
