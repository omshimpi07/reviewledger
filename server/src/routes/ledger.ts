import { Router } from 'express'
import { randomUUID } from 'node:crypto'
import type { Db } from 'mongodb'
import { z } from 'zod'
import { sample } from '../fixtures/payment.js'
import { assertProjectBsonSize, createProject, getProject, ProjectPersistenceError, type ProjectRecord } from '../database/projects.js'

const input = z.strictObject({
  expectedRevision:z.number().int().positive(),
  decision:z.enum(['Open','Accepted','Deferred','Declined']),
  rationale:z.string().max(2000),
  implementation:z.enum(['NotStarted','InProgress','Implemented','Verified']).nullable(),
  note:z.string().max(2000),
  confirmRemoval:z.boolean().optional()
})

const literal = (value:string) => '\n'+value.split(/\r\n?|\n/).map(line=>'    '+line).join('\n')+'\n'
export function report(p:ProjectRecord) {
  const lines = ['# ReviewLedger handoff',literal(p.name),literal(p.description),
    'Revision '+p.revision+' · '+new Date().toISOString(),
    p.reviews.length+' reviews · '+p.recommendations.length+' recommendations · '+p.findings.length+' findings',
    '## Reviewers', ...p.reviews.map((r,i)=>literal((i+1)+'. '+r.reviewerName+' ('+r.reviewerType+')')),
    '## Outstanding work']
  const pending = p.findings.filter(f=>['Open','Deferred'].includes(f.decision.status) ||
    f.membershipRevision>f.decision.reviewedMembershipRevision ||
    (f.decision.status==='Accepted' && f.implementation?.status!=='Verified'))
  lines.push(pending.map(f=>f.number).join(', ') || 'None recorded.')
  for (const f of p.findings) {
    lines.push('## '+f.number,literal(f.title), 'Decision — '+f.decision.status,literal(f.decision.rationale))
    if (f.implementation) lines.push('Implementation (user reported) — '+f.implementation.status,literal(f.implementation.note))
    if(f.decision.status!=='Open' && f.membershipRevision>f.decision.reviewedMembershipRevision) lines.push('New evidence requires reconsideration.')
    for(const id of f.recommendationIds) {
      const item=p.recommendations.find(r=>r.id===id)!
      const review=p.reviews.find(r=>r.id===item.reviewId)!
      lines.push('Source '+(p.reviews.indexOf(review)+1)+' · offsets '+item.originalStart+'–'+item.originalEnd,
        literal(review.reviewerName+' — '+review.originalText.slice(item.originalStart,item.originalEnd)))
      if(item.wasEdited) lines.push('Edited interpretation',literal(item.displayText))
    }
  }
  return lines.join('\n\n')
}

export function ledgerRoutes(db:Db) {
  const router=Router()
  const collection=db.collection<ProjectRecord>('projects')
  router.post('/workspace/demo',async(req,res)=>{
    z.strictObject({}).parse(req.body)
    const workspaceId=req.session.workspaceId!
    const existing=await collection.findOne({workspaceId,demo:true,expiresAt:{$gt:new Date()}})
    const p=existing ?? await createProject(db,workspaceId,new Date(req.session.workspaceExpiresAt!),
      {name:sample.name,description:sample.description},new Date(),true)
    res.json({data:{id:p._id.toHexString()}})
  })
  router.get('/projects/:id/report',async(req,res)=>{
    const p=await getProject(db,req.session.workspaceId!,req.params.id)
    res.attachment('ReviewLedger-r'+p.revision+'.md').type('text/markdown').send(report(p))
  })
  router.patch('/projects/:id/findings/:findingId',async(req,res)=>{
    const change=input.parse(req.body)
    const workspaceId=req.session.workspaceId!
    const p=await getProject(db,workspaceId,req.params.id)
    if(p.revision!==change.expectedRevision) throw new ProjectPersistenceError('STALE_REVISION')
    const f=p.findings.find(x=>x.id===req.params.findingId)
    if(!f) throw new ProjectPersistenceError('NOT_FOUND')
    if ((change.decision==='Accepted') !== Boolean(change.implementation) ||
        (!change.implementation && (change.note || (f.implementation && !change.confirmRemoval)))) {
      res.status(422).json({error:{code:'TRANSITION',message:'Check the implementation status and confirm removal.'}})
      return
    }
    const now=new Date()
    const snapshot=()=>({decision:f.decision,implementation:f.implementation})
    const previousValue=snapshot()
    f.decision={status:change.decision,rationale:change.rationale,reviewedMembershipRevision:f.membershipRevision,updatedAt:now}
    f.implementation=change.implementation ? {status:change.implementation,note:change.note,updatedAt:now} : null
    p.activity.push({id:randomUUID(),type:'decision.saved',entityId:f.id,previousValue,nextValue:snapshot(),createdAt:now})
    p.revision++
    p.updatedAt=now
    assertProjectBsonSize(p)
    const result=await collection.updateOne({_id:p._id,workspaceId,revision:change.expectedRevision,expiresAt:{$gt:new Date()}},
      {$set:{findings:p.findings,activity:p.activity,updatedAt:now},$inc:{revision:1}})
    if(!result.matchedCount) {
      await getProject(db,workspaceId,req.params.id)
      throw new ProjectPersistenceError('STALE_REVISION')
    }
    res.json({data:{revision:p.revision}})
  })
  return router
}
