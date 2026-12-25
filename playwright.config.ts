import { defineConfig } from '@playwright/test'
import { randomBytes } from 'node:crypto'

const baseURL = 'http://127.0.0.1:4318'
export default defineConfig({
  testDir:'tests/e2e',
  use:{ baseURL, channel:process.env.BROWSER_CHANNEL || 'msedge' },
  webServer:{
    command:'node server/dist/server.js',
    env:{
      PORT:'4318', APP_ORIGIN:baseURL, NODE_ENV:'test',
      MONGODB_URI:'mongodb://127.0.0.1:27017/reviewledger_c01_test?directConnection=true',
      MONGODB_DB:'reviewledger_c01_test', SESSION_SECRET:randomBytes(32).toString('hex')
    },
    url:baseURL+'/health'
  }
})
