import type { RequestHandler } from 'express'
import session, { type Store } from 'express-session'
import MongoStore from 'connect-mongo'
import { MongoClient, type Db } from 'mongodb'
import { z } from 'zod'
import { ensureProjectIndexes } from './projects.js'

export const GUEST_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000

const configSchema = z.object({
  MONGODB_URI: z.string().url(),
  MONGODB_DB: z.string().min(1),
  SESSION_SECRET: z.string().min(32)
})

export type MongoConfig = z.infer<typeof configSchema>

export function readMongoConfig(env: NodeJS.ProcessEnv = process.env): MongoConfig {
  return configSchema.parse({
    MONGODB_URI: env.MONGODB_URI,
    MONGODB_DB: env.MONGODB_DB,
    SESSION_SECRET: env.SESSION_SECRET
  })
}

export interface MongoRuntime {
  client: MongoClient
  db: Db
  sessionStore: Store
  sessionSecret: string
  close: () => Promise<void>
}

let runtimePromise: Promise<MongoRuntime> | undefined

export function connectMongo(config = readMongoConfig()): Promise<MongoRuntime> {
  if (!runtimePromise) {
    runtimePromise = openRuntime(config).catch((error: unknown) => {
      runtimePromise = undefined
      throw error
    })
  }
  return runtimePromise
}

async function openRuntime(config: MongoConfig): Promise<MongoRuntime> {
  const parsedConfig = configSchema.parse(config)
  const client = new MongoClient(parsedConfig.MONGODB_URI, { serverSelectionTimeoutMS: 5000, maxPoolSize: 10, ...(process.env.NODE_ENV==='production'?{tls:true}:{}) })

  try {
    await client.connect()
    const db = client.db(parsedConfig.MONGODB_DB)
    await ensureProjectIndexes(db)
    await db.collection('usage_limits').createIndex({expiresAt:1},{expireAfterSeconds:0})
    await db.collection('sessions').createIndex({expires:1},{expireAfterSeconds:0})
    const sessionStore = MongoStore.create({
      client,
      dbName: parsedConfig.MONGODB_DB,
      collectionName: 'sessions',
      ttl: Math.floor(GUEST_LIFETIME_MS / 1000),
      autoRemove: 'disabled'
    })

    return {
      client,
      db,
      sessionStore,
      sessionSecret: parsedConfig.SESSION_SECRET,
      close: async () => {
        await client.close()
        runtimePromise = undefined
      }
    }
  } catch (error) {
    await client.close()
    throw error
  }
}

declare module 'express-session' {
  interface SessionData {
    workspaceId?: string
    workspaceExpiresAt?: number
  }
}

export function createWorkspaceSessionMiddleware(
  store: Store,
  secret: string,
  production=false
): RequestHandler {
  return session({
    name: 'reviewledger.sid',
    secret,
    store,
    resave: false,
    saveUninitialized: false,
    rolling: false,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      secure: production,
      maxAge: GUEST_LIFETIME_MS
    }
  })
}
