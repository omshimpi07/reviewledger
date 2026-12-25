import { randomBytes, randomUUID } from 'node:crypto'
import type {Db} from 'mongodb'
import {budgets} from '../limits.js'
import { Router } from 'express'
import { rateLimit } from 'express-rate-limit'
import { z } from 'zod'

declare module 'express-session' {
  interface SessionData { csrfToken?: string }
}

export function guestRoutes(origin: string, lifetime: number,db:Db,secret:string) {
  const limits=budgets(db,secret)
  const router = Router()
  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store')
    if (['GET','HEAD'].includes(req.method)) return next()
    if (req.get('Origin') !== origin || !req.is('application/json')) {
      res.status(403).json({error:{code:'ORIGIN', message:'Same-origin JSON required'}})
      return
    }
    next()
  })
  router.post('/workspace', rateLimit({
    windowMs:60000, limit:60, standardHeaders:true, legacyHeaders:false,
    message:{error:{code:'RATE_LIMIT', message:'Too many workspace requests'}}
  }), async (req,res) => {
    if (req.get('X-Requested-With') !== 'ReviewLedger') {
      res.status(403).json({error:{code:'HEADER',message:'Workspace header required'}})
      return
    }
    if (!z.strictObject({}).safeParse(req.body).success) {
      res.status(400).json({error:{code:'INVALID_BODY',message:'Expected an empty JSON object'}})
      return
    }
    const guest = req.session
    if (!guest.workspaceId || !guest.workspaceExpiresAt || guest.workspaceExpiresAt <= Date.now()) {
      if(!await limits.guest(req.ip!,res))return
      guest.workspaceId = randomUUID()
      guest.workspaceExpiresAt = Date.now() + lifetime
      guest.csrfToken = randomBytes(32).toString('hex')
    }
    guest.csrfToken ??= randomBytes(32).toString('hex')
    guest.cookie.maxAge = guest.workspaceExpiresAt - Date.now()
    res.json({data:{csrfToken:guest.csrfToken, expiresAt:new Date(guest.workspaceExpiresAt)}})
  })
  router.use(['/projects','/workspace/demo','/workspace/clear'], (req,res,next) => {
    const guest = req.session
    if (!guest.workspaceId || !guest.workspaceExpiresAt || guest.workspaceExpiresAt <= Date.now()) {
      res.status(401).json({error:{code:'SESSION_EXPIRED',message:'Open a guest workspace first'}})
      return
    }
    if (!['GET','HEAD'].includes(req.method) &&
        (!guest.csrfToken || guest.csrfToken !== req.get('X-CSRF-Token'))) {
      res.status(403).json({error:{code:'CSRF',message:'Invalid workspace token'}})
      return
    }
    next()
  })
  router.post('/projects',limits.guard('project'))
  router.post('/workspace/demo',limits.guard('demo'))
  router.post('/projects/:id/reviews/preview',limits.guard('preview'))
  router.post('/projects/:id/reviews',limits.guard('import'))
  router.get('/projects/:id/report',limits.guard('report'))
  router.get('/projects/:id',limits.guard('analysis'))
  router.delete('/workspace/clear',async(req,res,next)=>{
    z.strictObject({confirm:z.literal('DELETE')}).parse(req.body)
    const workspaceId=req.session.workspaceId!
    if(limits.active.has(workspaceId)){
      res.status(409).json({error:{code:'BUSY',message:'Wait for active requests to finish.'}})
      return
    }
    await db.collection('projects').deleteMany({workspaceId})
    req.session.destroy(err=>{
      if(err)return next(err)
      res.clearCookie('reviewledger.sid',{path:'/'})
      res.sendStatus(204)
    })
  })
  return router
}
