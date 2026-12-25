import express, { type ErrorRequestHandler } from 'express'
import {rateLimit} from 'express-rate-limit'
import helmet from 'helmet'
import { resolve } from 'node:path'
import type { Db } from 'mongodb'
import { guestRoutes } from './routes/guest.js'
import { projectRoutes, projectErrors } from './routes/projects.js'
import { ledgerRoutes } from './routes/ledger.js'
import { reviewErrors, reviewRoutes } from './routes/reviews.js'
import { GUEST_LIFETIME_MS, createWorkspaceSessionMiddleware } from './database/mongo.js'
import type { Store } from 'express-session'

interface SessionOptions {
  production?:boolean
  db: Db
  origin: string
  store: Store
  secret: string
}

export function createApp(clientDir?: string, sessions?: SessionOptions) {
  const app = express()
  if(sessions?.production) app.set('trust proxy',1)
  app.use(sessions?.production ? helmet() : helmet({ strictTransportSecurity: false, contentSecurityPolicy: {
    directives: { upgradeInsecureRequests: null }
  }}))
  app.get('/health', (_, res) => {
    res.set('Cache-Control', 'no-store').json({ data: { service: 'ReviewLedger', status: 'ok' } })
  })
  if (sessions) {
    app.get('/ready',rateLimit({windowMs:60000,limit:90}),async(_,res)=>{
      try {
        await sessions.db.command({ping:1},{timeoutMS:2500})
        res.sendStatus(200)
      }catch{res.sendStatus(503)}
    })
    app.use('/api',rateLimit({windowMs:60000,limit:240,standardHeaders:true,legacyHeaders:false,
      message:{error:{code:'RATE_LIMIT',message:'Please wait a minute before retrying.'}}}))
    const session=createWorkspaceSessionMiddleware(sessions.store,sessions.secret,sessions.production)
    app.use('/api',(req,res,next)=>session(req,res,(err?:unknown)=>{
      if(err||!req.session){
        res.status(503).json({error:{code:'SESSION_UNAVAILABLE',message:'Session service unavailable'}})
        return
      }
      next()
    }))
  }
  app.use('/api', express.json({ limit: '1mb' }))
  if (sessions) {
    app.use('/api/v1', guestRoutes(sessions.origin, GUEST_LIFETIME_MS,sessions.db,sessions.secret))
    app.use('/api/v1', ledgerRoutes(sessions.db))
    app.use('/api/v1/projects', reviewRoutes(sessions.db))
    app.use('/api/v1/projects', projectRoutes(sessions.db))
    app.use(reviewErrors)
    app.use(projectErrors)
  }
  const missing: express.RequestHandler = (_, res) => {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route not found' } })
  }
  app.use('/api', missing)
  if (clientDir) {
    app.use(express.static(clientDir))
    app.get(['/', '/status', '/projects', '/projects/*path'], (_, res) => {
      res.sendFile(resolve(clientDir, 'index.html'))
    })
  }
  app.use(missing)
  const handleError: ErrorRequestHandler = (err, _, res, next) => {
    if (res.headersSent) return next(err)
    const status = err.type === 'entity.too.large' ? 413 : err.type === 'entity.parse.failed' ? 400 : 500
    res.status(status).json({ error: { code: status === 500 ? 'INTERNAL' : 'INVALID_BODY',
      message: status === 500 ? 'Unexpected server error' : 'Invalid or oversized JSON' } })
  }
  app.use(handleError)
  return app
}
