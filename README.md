# ReviewLedger

ReviewLedger will help developers consolidate technical feedback while keeping each recommendation linked to its reviewer, original evidence and engineering decision.

## Current build

The React shell checks Express availability and supports retry. The server serves the Vite build and handles JSON errors. GET /health reports process availability only. Guest sessions, MongoDB persistence, imports, decisions and export are pending.

## Local setup

Use Node 24 and npm 11. Run npm ci from the repository root. No credentials are needed for M0.

- npm run dev runs Vite at http://localhost:5173 and Express on port 3000.
- npm run build then npm start serves the production bundle at http://127.0.0.1:3000.
- npm run check, npm run lint and npm test check TypeScript, ESLint and the Express tests.
- npm run test:e2e after building runs Playwright against a temporary local server on port 4318. Install Microsoft Edge or set BROWSER_CHANNEL to chrome with Chrome installed.

Keep .env.local in the root and use .env.example for variable names only. Only PORT is consumed so far. There is no hosted AI dispatch. The server uses loopback and local HTTP settings pending deployment hardening.

## Development record

Codex assisted with the original TypeScript workspace, shell, Express setup and tests. Code0 activities are pending. No Aura source or history was imported. Geist font licenses are in client/public.
