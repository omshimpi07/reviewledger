import { randomBytes, randomUUID } from 'node:crypto'
import { Router } from 'express'
import { rateLimit } from 'express-rate-limit'
import { z } from 'zod'

declare module 'express-session' {
  interface SessionData { csrfToken?: string }
}

export function guestRoutes(origin: string, lifetime: number) {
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
  }), (req,res) => {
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
      guest.workspaceId = randomUUID()
      guest.workspaceExpiresAt = Date.now() + lifetime
      guest.csrfToken = randomBytes(32).toString('hex')
    }
    guest.csrfToken ??= randomBytes(32).toString('hex')
    guest.cookie.maxAge = guest.workspaceExpiresAt - Date.now()
    res.json({data:{csrfToken:guest.csrfToken, expiresAt:new Date(guest.workspaceExpiresAt)}})
  })
  router.use(['/projects','/workspace/demo'], (req,res,next) => {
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
  return router
}
