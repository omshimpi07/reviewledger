import { defineConfig } from '@playwright/test'
const baseURL = 'http://127.0.0.1:4318'
export default defineConfig({
  testDir:'tests/e2e',
  use:{ baseURL, channel:process.env.BROWSER_CHANNEL || 'msedge' },
  webServer:{ command:'npm start', env:{ PORT:'4318' }, url:baseURL+'/health' }
})
