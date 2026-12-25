import express, { type ErrorRequestHandler } from 'express'
import helmet from 'helmet'
import { resolve } from 'node:path'

export function createApp(clientDir?: string) {
  const app = express()
  app.use(helmet({ strictTransportSecurity: false, contentSecurityPolicy: {
    directives: { upgradeInsecureRequests: null }
  }}))
  app.get('/health', (_, res) => {
    res.set('Cache-Control', 'no-store').json({ data: { service: 'ReviewLedger', status: 'ok' } })
  })
  app.use('/api', express.json({ limit: '1mb' }))
  const missing: express.RequestHandler = (_, res) => {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route not found' } })
  }
  app.use('/api', missing)
  if (clientDir) {
    app.use(express.static(clientDir))
    app.get(['/', '/projects', '/projects/*path'], (_, res) => {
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
