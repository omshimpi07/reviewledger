# ReviewLedger

**[Watch the four-minute demo on Google Drive](https://drive.google.com/file/d/1i7uDUT_Tx2SyedsoDnHShERuiCE4SokK/view?usp=sharing)** · [Run locally](#local-setup) · [Code0 development record](#development-record)

The walkthrough uses the local app, fictional payment reviews and synthetic narration. See how 16 recommendations become 14 findings, then follow a timeout disagreement through to the Markdown handoff.

ReviewLedger helps developers organize technical reviews by project. Import independent technical reviews, consolidate exact duplicates, inspect the original passages and export an engineering decision record. Guest projects persist across refreshes and server restarts.

![Two original sources behind a single rate-limiting decision](docs/screenshots/findings.png)

[Projects](docs/screenshots/projects.png) · [Mobile workspace](docs/screenshots/mobile.png) · [Setup](#local-setup) · [Code0 activities](#development-record) · [Deployment](docs/DEPLOYMENT.md)

## Two-minute walkthrough

Start with [local setup](#local-setup). The demo runs locally without sign-up, Atlas or AI credentials.

1. Choose **Explore Payment Gateway demo** in a fresh browser profile. Four fictional reviews produce **16 recommendations and 14 findings**. RL-001 shows two original sources for the same advice.
2. Press **Ctrl+K** or **⌘K** in the findings list. Search for `timeout`. Compare RL-004 and RL-009. The proposed values differ. Clear search and use **Compare → Conflicts** to record the disagreement.
3. Select RL-001, choose **Accepted**, enter a rationale and set **Implementation** to **In progress**. Save, refresh, then open **History**. On a phone, tap a row to open the inspector.
4. Choose **Import review**, enter a fictional reviewer name and paste these lines. Select **Preview**, then **Commit review** once.

~~~text
- Add rate limiting to public API routes.
- Alert on delayed settlement events.
~~~

The demo now has **18 recommendations and 15 findings**. RL-001 keeps its decision and flags new evidence. Open **Needs attention** to revisit it. Choose **Export** and confirm to download the saved Markdown report. Review quotations and names before sharing.

## Working with your own reviews

Choose **New project** to start from scratch. Use the pencil to edit project details and the trash icon to delete a project. Keep the same browser profile and hostname to retain access.

Expand **Original context** to check each highlighted passage against the full review. Opening the demo again preserves your changes.

To add feedback, choose **Import review**, enter the reviewer and paste numbered items, bullet points or paragraphs. Preview lets you edit interpretations without changing quotations. The parser fixes source boundaries at preview. If a paragraph needs splitting, revise the source before committing. Matching preserves case, punctuation, quantities and negation. A new occurrence on a decided finding flags it for reconsideration. Verification is recorded by the user.

Choose **Compare** to see which findings two reviews share and which appear in only one. Select **Conflicts** to link opposing recommendations, such as the two different timeout values. Deferred conflicts stay in Needs attention. Resolving a conflict requires an explanation and leaves individual decisions unchanged. The report includes the pair, status and reasoning.

You can paste an optional document during project creation and inspect it above the findings list. Open **Coverage** below the findings list to trace each recorded recommendation to a finding, even when filters are active. This audit cannot determine whether parsing captured every idea.

**Suggestions** ranks word overlap using the Jaccard score. A 45% threshold surfaces candidates, with up to 50 detailed explanations at a time. Compare shared terms and differences before deciding. **Keep separate** dismisses the pair for this project. Similarity never merges findings or decides conflicts.

## Local setup

Use Node 24, npm 11 and a running local MongoDB service. Clone the repository and open its root in your terminal.

~~~sh
git clone https://github.com/omshimpi07/reviewledger.git
cd reviewledger
npm ci
~~~

Copy `.env.example` to `.env.local` in the repository root on first setup. Keep this file private. To generate a new session secret locally, run the following command in a private terminal and copy its output into the empty SESSION_SECRET field. Never share the output.

~~~sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
~~~

Choose either development or built mode. Restart the server after changing configuration.

- Set MONGODB_URI to mongodb://127.0.0.1:27017 and MONGODB_DB to reviewledger.
- Set SESSION_SECRET to a private random value of at least 32 characters. Keep it stable across restarts.
- For development use PORT=3000 and APP_ORIGIN=http://localhost:5173. Run `npm run dev` and open http://localhost:5173.
- For the built app set APP_ORIGIN=http://127.0.0.1:3000. Run `npm run build` then `npm start`. Open http://127.0.0.1:3000.
- Leave provider keys empty and HOSTED_AI_ENABLED=false. No hosted dispatch is implemented.

If the workspace fails to open, check that MongoDB is running and that the browser URL matches APP_ORIGIN exactly. A stale edit (409) requires copying your draft, refreshing and reviewing the newer revision before saving again.

## Architecture

React, React Router and CSS Modules use a same-origin Express 5 JSON API. TypeScript and Zod define project boundaries. MongoDB stores bounded project documents and guest sessions. A unique workspace and slot index limits each guest to ten projects. A fixed seven-day deadline applies to the workspace and projects. Losing the browser cookie loses access.

POST /api/v1/workspace establishes a guest with a same-origin JSON request and X-Requested-With set to ReviewLedger. Send the returned token in X-CSRF-Token for project writes. GET and POST /api/v1/projects list and create projects. GET, PATCH and DELETE /api/v1/projects/:id operate on an owned project. Include expectedRevision in PATCH and DELETE JSON. Stale writes return 409.

The Vite client uses Lucide icons and local Geist fonts. Express serves the compiled client, API and deep links from one process. The native MongoDB driver shares a pool with connect-mongo. Each project embeds original reviews, UTF-16 ranges, findings, relationships and activity. A single conditional write checks workspace ownership, expiry and revision before updating the document. This keeps imports atomic but caps growth and makes concurrent editors reconcile stale changes.

| API under /api/v1 | Operation |
| --- | --- |
| POST /workspace/demo | Create or reopen the guest’s fictional demo |
| POST /projects/:id/reviews/preview | Return source ranges without saving |
| POST /projects/:id/reviews | Save an import with an idempotency ID and expected revision |
| GET /projects/:id/reviews/:reviewId | Read the original review |
| PATCH /projects/:id/findings/:findingId | Record decision, rationale and implementation history |
| POST /projects/:id/relationships | Link conflicting findings |
| PATCH or DELETE /projects/:id/relationships/:link | Resolve, defer or unlink |
| POST /projects/:id/keep-separate | Dismiss a suggested pair |
| GET /projects/:id/report | Download the saved Markdown snapshot |

## Verification

The M11 local release passed 36 Vitest tests and 13 Playwright tests in Edge on Windows. The browser suite covers widths from 320 to 1920 pixels, imports, two guest contexts, review comparison, draft protection, reload and export. Simulated cases include proxy headers, database outage, network failure and selected CRUD responses. The restart probe and integration suite use real local MongoDB. No provider or live hosting tests are included.

Use a local MongoDB instance on port 27017. Tests use the disposable reviewledger_c01_test database. Test guest sessions expire by TTL.

- `npm run check`, `npm run lint` and `npm test` cover types, lint, API handling and persistence.
- After building, run `node tests/restart.mjs` for a process restart and direct database assertions.
- Run `npm run test:e2e` with Edge installed, or set BROWSER_CHANNEL=chrome with Chrome installed. Includes real browser CRUD and separate simulated failure cases.

## Development record

The following three activities used the **Frigga Code0 VS Code extension**. Each entry describes the contribution, independent checks and outcome.

C01 used Code0 to implement the MongoDB connection lifecycle, bounded project repository, unique quota slots, session foundation and integration tests. Independent verification exercised concurrent writes, a server restart and cross-guest requests. We moved guest creation behind explicit workspace bootstrap and tightened test database restrictions.

[View the Code0 completion screenshot for MongoDB persistence](docs/screenshots/code0-mongodb.png). The 13 tests shown were the checks at that milestone. The release results are listed under [Verification](#verification).

C02 used Code0 for parsing, source offsets, exact grouping, atomic review imports, replay handling and integration tests. An independent fixture exposed a dropped-span bug. The server now checks every submitted range against a freshly parsed preview. After the correction, four fictional reviews produced 16 recommendations and 14 open findings, with both duplicate pairs attributed. Browser checks covered edited text, decision history, competing saves, new evidence and Markdown output.

C03 used Code0 to develop the independent membership audit, similarity scoring and focused tests. Independent probes caught five kinds of deliberately damaged membership data. We expanded warnings for version strings, spelled quantities and issue IDs, then bounded scoring work by comparing at most 500 findings and generating explanations only for the top results. On a small fictional set the scorer surfaced four of five related pairs, five of eight caution cases and none of four unrelated pairs. It missed a rate-limiting paraphrase. The threshold is provisional and scores reflect wording only.

Codex assisted with client and Express development, integration, independent tests and review. No Aura code has been imported. Geist licenses are in client/public. The pre-existing Aura reference informed the review rules. This repository contains a new web implementation and no Aura history or user data.

## Deployment and limits

The [Render and Atlas runbook](docs/DEPLOYMENT.md) describes a single-service deployment. The hosted configuration has been tested locally with simulated proxy headers. No live deployment is claimed.

Use fictional reviews. Guest identity belongs to a browser session and cannot be recovered after expiry or cookie loss. Limits include 25 reviews per project, 100 recommendations per import, 500 per project, 25,000 characters per review, 1 MiB JSON requests and an 8 MiB BSON ceiling. Imports stop at 6 MiB to reserve room for decisions. Reviewer labels and verification states are user supplied. Public AI dispatch is disabled.

Future work includes revision comparison, reversible suggestion dismissal and broader multilingual matching evaluation.

## Local security update

See [security notes](docs/SECURITY.md) for persistent hourly budgets, privacy warnings, workspace deletion and verification results. Use fictional data. Export important records before clearing a session.
