import { fileURLToPath } from 'node:url'
import type { Server } from 'node:http'
import { z } from 'zod'
import { hosting } from './hosting.js'
import { createApp } from './app.js'
import { connectMongo, type MongoRuntime } from './database/mongo.js'

const port = z.coerce.number().int().min(1).max(65535).parse(process.env.PORT ?? 3000)
const client = fileURLToPath(new URL('../../client/dist/', import.meta.url))

async function start(): Promise<void> {
  let runtime: MongoRuntime | undefined
  let server: Server | undefined
  try {
    const config=hosting(process.env,port)
    runtime = await connectMongo()
    server = await listen(runtime,config)
    console.log('ReviewLedger listening on port', port)
    let shuttingDown = false
    const shutdown = () => {
      if (shuttingDown) return
      shuttingDown = true
      server!.close((error) => {
        void runtime!.close().then(() => {
          if (error) process.exitCode = 1
        }).catch(() => {
          process.exitCode = 1
        })
      })
    }
    process.once('SIGINT', shutdown)
    process.once('SIGTERM', shutdown)
  } catch {
    if (server?.listening) {
      await new Promise<void>((resolve) => server!.close(() => resolve()))
    }
    await runtime?.close().catch(() => undefined)
    console.error('ReviewLedger startup failed')
    process.exitCode = 1
  }
}

function listen(runtime: MongoRuntime,config:ReturnType<typeof hosting>): Promise<Server> {
  return new Promise((resolve, reject) => {
    const app = createApp(client, {
      db: runtime.db,
      origin: config.origin,
      production:config.production,
      store: runtime.sessionStore,
      secret: runtime.sessionSecret
    })
    const listeningServer = app.listen(port, config.host, () => resolve(listeningServer))
    listeningServer.once('error', reject)
  })
}

await start()
