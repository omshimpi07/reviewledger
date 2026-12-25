# Single-service deployment

The repository contains a [Render Blueprint](../render.yaml). Hosting requires an authorized account owner. Review costs and current allowances before creating resources. Stop if a provider requires payment, a trial upgrade or a billing method you do not intend to use.

## Configuration

1. In a dedicated MongoDB Atlas project select the Free cluster tier. Create a dedicated database user with readWrite only on reviewledger. Keep its SRV URI in the hosting secret store. Encode special characters in credentials. Never commit a connection string.
2. Use the repository’s main branch and the Blueprint to create one free Node web service. Initial creation starts a deploy. Automatic redeploys are disabled. Supply MONGODB_URI privately. The Blueprint generates SESSION_SECRET. Preserve it across restarts. Leave hosted AI disabled and leave provider keys absent.
3. Use [Render’s outbound ranges](https://render.com/docs/outbound-ip-addresses) for that service in the Atlas network access list. These addresses can be shared. Avoid unrestricted network access. If the service must exist before the ranges are visible, an initial database connection may fail. Allow the ranges, then manually deploy the verified commit again.
4. The build runs npm ci --include=dev and npm run build. The server binds the supplied PORT on all interfaces in production. It requires a TLS SRV connection and uses Render’s [external URL](https://render.com/docs/environment-variables) for the HTTPS origin. Set APP_ORIGIN to the exact public HTTPS origin without a trailing slash for a custom domain. Keep one canonical origin.
5. The app assumes one trusted ingress proxy in production. Verify proxy headers on the host before sharing the URL. Keep a single instance for the in-memory request throttles. Use a shared rate limiter before scaling. Frontend, sessions and API must share one origin.

## Acceptance checks after deployment

- Confirm /health and /ready return 200. Readiness pings MongoDB. Unknown API routes must return JSON 404. HTTP should redirect to HTTPS. Check secure HttpOnly SameSite cookies without recording cookie values.
- In a fresh browser create and rename a project. Reload its findings link directly. In a second private browser confirm that the first project stays inaccessible.
- Import the fictional example, save a decision, reopen it after a service restart, then download the report. Confirm reopening the sample preserves edits. Delete only the temporary project. Test again after an idle period.
- If an update fails, redeploy the last verified compatible commit. Keep the database and session secret intact. Do not use test scripts against the hosted database.

## Service limits

[Render Free](https://render.com/docs/free) spins down after 15 idle minutes and shares 750 free instance hours per workspace per month. The first request after idle can be slow. Check bandwidth and build allowances too. Files on the web service are ephemeral. [Atlas Free](https://www.mongodb.com/docs/atlas/pause-terminate-cluster/) can pause after 30 days of inactivity. Confirm available space, network limits and account eligibility in the provider consoles. These limits are independent of the seven-day guest deadline. Keep local setup and a recorded demo available as a fallback.
