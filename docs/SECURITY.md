# Local release security notes

Use fictional or redacted data. Guest workspace access depends on a browser cookie. The server uses the session identity and checks a fixed seven-day deadline on requests. MongoDB removes expired records asynchronously. There is no account recovery.

**Clear guest workspace** on Projects requires typing DELETE. The endpoint checks origin, JSON, session and CSRF, deletes only projects owned by the session and destroys that session. Close other tabs first. Deletion spans multiple documents and the session store, so it is not transactional. Retry after errors. Previously downloaded reports, backups and independent quota counters remain.

## Data boundaries

The UI checks common credential patterns before submitting project, review, decision and conflict forms. Detection is heuristic and can be bypassed through the API. It cannot identify all confidential information. Original text and history are stored in MongoDB without application-level encryption. Downloaded Markdown includes quotations, reviewer names and decisions. Review it before sharing.

Keep .env.local out of Git. Restrict access on each machine separately. File permissions do not prevent access by software running as the owner, privileged administrators or replacement of files in writable directories. Keep MongoDB bound to loopback and use database authentication on shared devices. No provider keys are required.

## Budgets

The in-memory API guard allows 240 requests per IP per minute. Workspace bootstrap allows 60 and readiness allows 90 per minute. The single Express process permits two concurrent guarded operations per workspace. MongoDB stores keyed counters in usage_limits with a TTL index, without raw IP addresses. Hourly windows reset at the hour independently of TTL cleanup. Changing the session secret changes the counter namespace.

| Operation | Hourly allowance |
| --- | --- |
| New guest | 30 per IP, 300 across the service |
| Project creation | 20 per IP |
| Demo requests including reopen | 12 per IP |
| Project creation and demo combined | 200 across the service |
| Project detail reads | 180 per workspace |
| Preview | 60 per workspace |
| Import | 30 per workspace |
| Markdown export | 30 per workspace |

Attempts consume quota, including retries and some failed operations. Visitors sharing an IP share its limits. HTTP 429 includes Retry-After. Fixed windows allow bursts across boundaries. These budgets do not guarantee a maximum database size or availability under distributed traffic.

## Evidence and boundaries

Release a4b799b passed 36 Vitest and 12 Edge tests, type checking, lint, build, the fictional 16-to-14 scenario and the process restart probe. A real database-backed export quota returned 429 before and after restart. Clearing a guest removed its fixture and invalidated the old cookie. Separate tests simulated session-store failure, concurrent limiter requests and a database outage. npm audit reported zero known vulnerabilities at verification time.

Before hosting, independently verify proxy topology, TLS, database permissions, backup retention, storage alerts and abuse monitoring. Review deletion races and use a shared concurrency guard before scaling. No live cloud load test or independent penetration test was performed.
