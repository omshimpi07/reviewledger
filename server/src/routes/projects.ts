import { Router, type ErrorRequestHandler } from 'express'
import { auditCoverage, suggestPairs } from '../domain/analysis.js'
import { MongoError, type Db } from 'mongodb'
import { z } from 'zod'
import {
  createProject, deleteProject, getProject, listProjectSummaries,
  ProjectPersistenceError, updateProjectMetadata, type ProjectRecord
} from '../database/projects.js'

function workspaceView(p: ProjectRecord) {
  return {
    id:p._id.toHexString(), name:p.name, description:p.description,
    revision:p.revision, createdAt:p.createdAt, updatedAt:p.updatedAt, expiresAt:p.expiresAt,
    coverage:auditCoverage(p), analysis:suggestPairs(p),
    document:p.document, findings:p.findings, relationships:p.relationships, activity:p.activity,
    recommendations:p.recommendations,
    reviews:p.reviews.map(({id, reviewerName, reviewerType, title, importedAt, documentVersion}) =>
      ({id, reviewerName, reviewerType, title, importedAt, documentVersion}))
  }
}

const revision = z.strictObject({expectedRevision:z.number().int().positive()})

export function projectRoutes(db: Db) {
  const router = Router()
  router.get('/', async (req,res) => {
    const rows = await listProjectSummaries(db, req.session.workspaceId!)
    res.json({data:rows.map(({_id,...fields}) => ({id:_id.toHexString(),...fields}))})
  })
  router.post('/', async (req,res) => {
    const p = await createProject(db, req.session.workspaceId!, new Date(req.session.workspaceExpiresAt!), req.body)
    res.status(201).json({data:workspaceView(p)})
  })
  router.get('/:id', async (req,res) => {
    res.json({data:workspaceView(await getProject(db, req.session.workspaceId!, req.params.id))})
  })
  router.patch('/:id', async (req,res) => {
    const {expectedRevision,...changes} = revision.loose().parse(req.body)
    const p = await updateProjectMetadata(db,req.session.workspaceId!,req.params.id,expectedRevision,changes)
    res.json({data:workspaceView(p)})
  })
  router.delete('/:id', async (req,res) => {
    const {expectedRevision} = revision.parse(req.body)
    await deleteProject(db,req.session.workspaceId!,req.params.id,expectedRevision)
    res.sendStatus(204)
  })
  return router
}

export const projectErrors: ErrorRequestHandler = (err,_,res,next) => {
  if (err instanceof z.ZodError) {
    res.status(400).json({error:{code:'INVALID_INPUT',message:'Check the project fields and revision.'}})
  } else if (err instanceof ProjectPersistenceError) {
    const [status,message] = ({
      INVALID_ID:[400,'Invalid project ID'], NOT_FOUND:[404,'Project unavailable'],
      STALE_REVISION:[409,'This project changed. Reload before retrying.'],
      LIMIT_REACHED:[422,'Guest workspaces allow ten projects.'],
      DOCUMENT_TOO_LARGE:[413,'Project size limit exceeded.']
    } as const)[err.code]
    res.status(status).json({error:{code:err.code,message}})
  } else if (err instanceof MongoError) {
    res.status(503).json({error:{code:'DB_UNAVAILABLE',message:'Database unavailable'}})
  } else next(err)
}
