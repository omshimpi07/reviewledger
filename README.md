# ReviewLedger

ReviewLedger helps developers organize technical reviews by project. Import independent technical reviews, consolidate exact duplicates, inspect the original passages and export an engineering decision record. Guest projects persist across refreshes and server restarts.

## Try the fictional example

Choose **Explore Payment Gateway demo**. Open a finding with two reviewers and expand Original context. Record a decision, rationale and implementation status, then reload and inspect History. Export downloads a Markdown snapshot of the saved project. Opening the demo again preserves your changes.

To add feedback, choose **Import review**, enter the reviewer and paste numbered items, bullet points or paragraphs. Preview lets you edit interpretations without changing quotations. The parser fixes source boundaries at preview. If a paragraph needs splitting, revise the source before committing. Matching preserves case, punctuation, quantities and negation. A new occurrence on a decided finding flags it for reconsideration. Verification is recorded by the user.

Choose **Compare** to see which findings two reviews share and which appear in only one. Select **Conflicts** to link opposing recommendations, such as the two different timeout values. Deferred conflicts stay in Needs attention. Resolving a conflict requires an explanation and leaves individual decisions unchanged. The report includes the pair, status and reasoning.

You can paste an optional document during project creation and inspect it above the findings list. Open **Coverage** below the findings list to trace each recorded recommendation to a finding, even when filters are active. This audit cannot determine whether parsing captured every idea.

**Suggestions** ranks word overlap using the Jaccard score. A 45% threshold surfaces candidates, with up to 50 detailed explanations at a time. Compare shared terms and differences before deciding. **Keep separate** dismisses the pair for this project. Similarity never merges findings or decides conflicts.

## Local setup

Use Node 24, npm 11 and a running local MongoDB service. Run `npm ci` in the repository root. Copy .env.example to .env.local only if the latter does not exist.

- Set MONGODB_URI to mongodb://127.0.0.1:27017 and MONGODB_DB to reviewledger.
- Set SESSION_SECRET to a private random value of at least 32 characters. Keep it stable across restarts.
- For development use PORT=3000 and APP_ORIGIN=http://localhost:5173. Run `npm run dev` and open http://localhost:5173.
- For the built app set APP_ORIGIN=http://127.0.0.1:3000. Run `npm run build` then `npm start`. Open http://127.0.0.1:3000.
- Leave provider keys empty and HOSTED_AI_ENABLED=false. No hosted dispatch is implemented.

## Architecture

React, React Router and CSS Modules use a same-origin Express 5 JSON API. TypeScript and Zod define project boundaries. MongoDB stores bounded project documents and guest sessions. A unique workspace and slot index limits each guest to ten projects. A fixed seven-day deadline applies to the workspace and projects. Losing the browser cookie loses access.

POST /api/v1/workspace establishes a guest with a same-origin JSON request and X-Requested-With set to ReviewLedger. Send the returned token in X-CSRF-Token for project writes. GET and POST /api/v1/projects list and create projects. GET, PATCH and DELETE /api/v1/projects/:id operate on an owned project. Include expectedRevision in PATCH and DELETE JSON. Stale writes return 409.

## Verification

Use a local MongoDB instance on port 27017. Tests use the disposable reviewledger_c01_test database. Test guest sessions expire by TTL.

- `npm run check`, `npm run lint` and `npm test` cover types, lint, API handling and persistence.
- After building, run `node tests/restart.mjs` for a process restart and direct database assertions.
- Run `npm run test:e2e` with Edge installed, or set BROWSER_CHANNEL=chrome with Chrome installed. Includes real browser CRUD and separate simulated failure cases.

## Development record

C01 used Code0 to implement the MongoDB connection lifecycle, bounded project repository, unique quota slots, session foundation and integration tests. Independent verification exercised concurrent writes, a server restart and cross-guest requests. We moved guest creation behind explicit workspace bootstrap and tightened test database restrictions.

C02 used Code0 for parsing, source offsets, exact grouping, atomic review imports, replay handling and integration tests. An independent fixture exposed a dropped-span bug. The server now checks every submitted range against a freshly parsed preview. After the correction, four fictional reviews produced 16 recommendations and 14 open findings, with both duplicate pairs attributed. Browser checks covered edited text, decision history, competing saves, new evidence and Markdown output.

C03 used Code0 to develop the independent membership audit, similarity scoring and focused tests. Independent probes caught five kinds of deliberately damaged membership data. We expanded warnings for version strings, spelled quantities and issue IDs, then bounded scoring work by comparing at most 500 findings and generating explanations only for the top results. On a small fictional set the scorer surfaced four of five related pairs, five of eight caution cases and none of four unrelated pairs. It missed a rate-limiting paraphrase. The threshold is provisional and scores reflect wording only.

Codex assisted with client and Express development, integration, independent tests and review. No Aura code has been imported. Geist licenses are in client/public. The server currently targets local HTTP only. Public hosting is pending.
