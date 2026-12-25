import { Router } from 'express'
import { randomUUID } from 'node:crypto'
import type { Db } from 'mongodb'
import { z } from 'zod'
import { auditCoverage, suggestPairs } from '../domain/analysis.js'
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
  const audit=auditCoverage(p)
  lines.push('Membership audit — '+audit.status+' (recorded recommendations only)')
  const related=suggestPairs(p)
  const suggested=new Set(related.attentionIds)
  lines.push('Pending similarity suggestions — '+related.total)
  const unresolved = p.relationships.filter(r=>r.type==='Conflicting' && r.resolutionStatus!=='Resolved')
  const pending = p.findings.filter(f=>suggested.has(f.id)||unresolved.some(r=>r.findingIds.includes(f.id)) || ['Open','Deferred'].includes(f.decision.status) ||
    f.membershipRevision>f.decision.reviewedMembershipRevision ||
    (f.decision.status==='Accepted' && f.implementation?.status!=='Verified'))
  lines.push(pending.map(f=>f.number).join(', ') || 'None recorded.')
  lines.push('## Conflicts',unresolved.length+' unresolved')
  for(const link of p.relationships){
    const pair=link.findingIds.map(id=>p.findings.find(f=>f.id===id)?.number)
    lines.push(pair.join(' ↔ ')+' · '+link.type+' · '+link.resolutionStatus,literal(link.resolution),literal(link.rationale))
  }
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
  router.post('/projects/:id/keep-separate',async(req,res)=>{
    const {expectedRevision,findingIds}=z.strictObject({
      expectedRevision:z.number().int().positive(),findingIds:z.tuple([z.uuid(),z.uuid()])
    }).parse(req.body)
    const workspaceId=req.session.workspaceId!
    const project=await getProject(db,workspaceId,req.params.id)
    if(project.revision!==expectedRevision) throw new ProjectPersistenceError('STALE_REVISION')
    const [left,right]=findingIds.sort()
    if(!suggestPairs(project).suggestions.some(s=>s.leftFindingId===left&&s.rightFindingId===right)){
      res.status(422).json({error:{code:'UNKNOWN_PAIR',message:'Choose a current suggestion.'}})
      return
    }
    const now=new Date()
    const event={id:randomUUID(),type:'pair.dismissed',entityId:left+':'+right,previousValue:null,nextValue:'Separate',createdAt:now}
    assertProjectBsonSize({...project,revision:expectedRevision+1,updatedAt:now,activity:[...project.activity,event]})
    const result=await collection.updateOne({_id:project._id,workspaceId,revision:expectedRevision,expiresAt:{$gt:now}},
      {$push:{activity:event},$set:{updatedAt:now},$inc:{revision:1}})
    if(!result.matchedCount)throw new ProjectPersistenceError('STALE_REVISION')
    res.json({data:{revision:expectedRevision+1}})
  })
  const relationships='/projects/:id/relationships'
  const version=z.strictObject({expectedRevision:z.number().int().positive()})
  const create=version.extend({findingIds:z.tuple([z.uuid(),z.uuid()])})
  const resolve=version.extend({
    resolutionStatus:z.enum(['Open','Deferred','Resolved']),
    resolution:z.string().trim().max(2000),
    rationale:z.string().trim().max(2000)
  })
  router.all([relationships,relationships+'/:link'],async(req,res,next)=>{
    const id=z.string().parse(req.params.id)
    const link=z.uuid().optional().parse(req.params.link)
    if(link ? !['PATCH','DELETE'].includes(req.method) : req.method!=='POST')return next()
    const workspaceId=req.session.workspaceId!
    const project=await getProject(db,workspaceId,id!)
    const action = !link ? {...create.parse(req.body),kind:'create' as const}
      : req.method==='DELETE' ? {...version.parse(req.body),kind:'delete' as const}
      : {...resolve.parse(req.body),kind:'resolve' as const}
    if(action.expectedRevision!==project.revision)throw new ProjectPersistenceError('STALE_REVISION')
    const now=new Date()
    const previous=project.relationships.find(r=>r.id===link)
    let updated:ProjectRecord['relationships'][number]|null=null
    if(action.kind==='create'){
      const pair=action.findingIds.sort()
      if(pair[0]===pair[1] || !pair.every(key=>project.findings.some(f=>f.id===key)) ||
        project.relationships.some(r=>r.findingIds.every(key=>pair.includes(key))) || project.relationships.length>=500){
        res.status(422).json({error:{code:'INVALID_PAIR',message:'Choose two distinct, unlinked findings within this project.'}})
        return
      }
      updated={id:randomUUID(),findingIds:pair,type:'Conflicting',resolutionStatus:'Open',resolution:'',rationale:'',updatedAt:now}
      project.relationships.push(updated)
    }else{
      if(!previous)throw new ProjectPersistenceError('NOT_FOUND')
      if(action.kind==='resolve'){
        if(action.resolutionStatus==='Resolved' && (!action.resolution || !action.rationale)){
          res.status(422).json({error:{code:'INCOMPLETE',message:'Record a resolution and rationale.'}})
          return
        }
        updated={...previous,resolutionStatus:action.resolutionStatus,resolution:action.resolution,rationale:action.rationale,updatedAt:now}
        project.relationships[project.relationships.indexOf(previous)]=updated
      }else project.relationships.splice(project.relationships.indexOf(previous),1)
    }
    project.activity.push({id:randomUUID(),type:'conflict.changed',entityId:updated?.id??previous!.id,
      previousValue:previous??null,nextValue:updated,createdAt:now})
    project.revision++
    project.updatedAt=now
    assertProjectBsonSize(project)
    const saved=await collection.updateOne({_id:project._id,workspaceId,revision:action.expectedRevision,expiresAt:{$gt:new Date()}},
      {$set:{relationships:project.relationships,activity:project.activity,updatedAt:now},$inc:{revision:1}})
    if(!saved.matchedCount){
      await getProject(db,workspaceId,id!)
      throw new ProjectPersistenceError('STALE_REVISION')
    }
    res.status(link?200:201).json({data:{revision:project.revision,relationship:updated}})
  })
  return router
}
