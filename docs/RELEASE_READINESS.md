# Release readiness and operations

18 December 2026 · Local development review · Production release blocked

The rider and staff sites are suitable for a local demonstration with test data. The two React builds depend on a versioned HTTP API, PostgreSQL and a separate pg-boss worker. Each project has independent dependencies and CI. The API enforces authorization. Staff access requires MFA and the relevant permission. No production deployment or external monitoring was performed.

## Evidence and open risks

Owners below describe responsibilities for follow-up. PASS refers to the specified local check. Missing live evidence stays open.

| Area | Status | Severity | Evidence and next action | Owner |
|---|---|---|---|---|
| A Tests and CI | PASS locally | Medium | 216 backend, 145 frontend and 151 admin tests passed with build, types and lint. Verify the three CI runs against the exact release revisions. | Engineering |
| B Database recovery | PASS for synthetic recovery | High | PostgreSQL 18 restored 20 migration records, 54 public and queue tables, two built-in roles, a tagged route, and application access. Rehearse encrypted media, keys and realistic volume with time and data loss targets. | Operations |
| C Monitoring | BLOCKED | High | The local probe and timer templates passed checks. Connect an approved alert destination and test escalation. | Operations |
| D Deployment | NOT TESTED | High | The systemd templates passed static verification only. Rehearse the sequence below in staging. | Operations |
| E Accessibility | BLOCKED for complete coverage | Medium | Local accessibility checks covered 60 rider and 15 staff browser cases including selected axe, viewport and keyboard checks. Chromium, mobile emulation and Firefox passed. WebKit host libraries, physical devices and keyboard audits remain. | QA |
| F Supply chain | PASS for runtime advisory audit | Medium | npm audit --omit=dev reported zero vulnerabilities in each repository. Check dev tools, licenses and lockfile changes before release. | Engineering |
| G Performance | NOT TESTED under load | High | Main JS gzip sizes were 121.21 kB rider and 131.17 kB staff in the initial review. These exclude additional chunks. Measure full first load, API p95, recommendation sorting over the catalogue and correlated report queries including cross-route visibility at realistic volume. | Engineering |
| H Handover | PASS locally | Low | Handoff, roadmap, session evidence and this runbook updated. Record operational contacts before launch. | Engineering |
| I Scope | BLOCKED | High | See the [stage checkpoint](architecture/acceptance/S2-S16-checkpoint.md). Review real travel data, citations, seasonal restrictions, SEO metadata, canonical URLs, redirects and editorial approvals. | Product |
| J Authorization and abuse | PASS for exercised paths | High | API tests cover stale updates, private trips, moderation conflicts and permission scoping. Test source-IP trust at the proxy, malicious flag campaigns and upload limits in staging. | Security |
| K Privacy | BLOCKED | High | Owner-only export and deletion withdrawal tested. Retention, execution of erasure, consent copy and offline device handling require approved policy. | Product and privacy |
| L AI safety | N/A | None | Deterministic scoring only. No AI service or placement provider. | Product |
| M Critical journeys | PASS for selected cases | High | Six Chromium registration, confirmation and recovery cases passed against isolated Mailpit. A previous run covered 24 rider cases. Six targeted rider cases and three independent moderation cases passed across Chromium, emulated mobile and Firefox after adding service flags. Rehearse recovery from interrupted deployment, expired credentials and provider outages. | QA |

## Staging and rollback

1. Identify all three release revisions and their matching OpenAPI contract. Build with npm ci and npm run build in each repository. Run tests against isolated databases. Verify that both web builds pass node scripts/verify-no-demo.mjs. Store the previous artifacts and compatible schema revision.
2. Require HTTPS origins, separate web hosts, trusted proxy configuration and same-origin forwarding of /api. Keep the admin site and authenticated responses out of shared caches. Serve /ride-pack/ assets from the rider origin with the service worker limited to that directory. Verify that locally enabled demo verification is absent. Configure key custody, approved media storage, email delivery and retention before live traffic.
3. Back up the database and matching media before migration. Check the restore evidence and review SQL, privileges, application compatibility and migration duration. With deployment authorization, run node dist/database/migrate.js from the backend project with MIGRATION_DATABASE_URL injected for this step only. Use the restricted application connection for API and worker.
4. Start the API with node dist/server.js and the separate worker with node dist/worker.js using injected runtime configuration. Confirm /health/live and /health/ready. Check worker startup, queue health, staff MFA, a private trip, a moderated draft, a restricted route exclusion and a public route. Publish matching web artifacts only when these checks pass.
5. If readiness or privacy checks fail, stop rollout and restrict traffic. Preserve evidence without recording request bodies, credentials, trip notes or contact details. Revert the application artifacts together only if compatible with the current schema. For incompatible writes, pause writers and plan a forward repair or restoration to a separate target with the owner. Never assume a reverse migration is safe.

## Backup and restore

Run npm run build and python3 scripts/restore-rehearsal.py from backend as a non-root user with PostgreSQL 18 binaries. PG_BINDIR may override the default binary directory. This creates a private temporary cluster, disables TCP, migrates an empty database, writes synthetic data, dumps it in custom format and restores into a second empty database. It checks permissions and schema counts before stopping the server and releasing temporary files. It requires no application database connection or real data.

For an approved environment, set recovery time, recovery point, retention and key custodians before scheduling backups. Store encrypted database archives, point-in-time recovery material, media versions and checksums separately from encryption keys. Record the migration revision and backup time. Restore into an isolated empty target with outbound delivery and workers disabled. Validate ownership, grants, migration journal, constraints, sample decrypted fields, media checksums and queue state. Reconcile pending jobs, revocations and erasure requests before any cutover. Obtain owner approval for live restoration. Record measured downtime and data loss.

## Monitoring and incident response

Probe /health/live for process health and /health/ready for database availability. Watch error rate, latency, database connections and storage, backup age, failed jobs, oldest queued job, stale moderation queues and spikes in denied requests. The portal counts describe work queues only. Route operational alerts to an approved on-call contact and test delivery. On a failed readiness probe, remove the instance from rotation, inspect redacted logs by request ID and verify database connectivity. On suspected private data exposure, limit access immediately, preserve minimal evidence and escalate to the designated security and privacy owners. Confirm recovery with the affected workflow before restoring traffic.

## Local checks and staging templates

Run `node scripts/monitor.mjs` on the API host using its PORT (default 4000). Both endpoints must respond within three seconds each and readiness must report database availability. A failed probe exits 1. The local check cannot detect a failed public proxy, host outage or stalled worker. Configure external checks and an approved alert destination before release.

With the isolated fixture server running on port 4001, `node scripts/monitor.mjs --benchmark` makes one warmup and 20 sequential requests per path. Local p95 in milliseconds was 3.8 live, 3.7 ready, 7.9 route list and 8.8 matches. Repeat under representative concurrency and catalogue size in staging.

The optional Linux templates in deploy expect a dedicated myridenepal user, a system Node runtime on PATH, a built checkout at /srv/myridenepal/current/backend and root-managed /etc/myridenepal/runtime.env containing runtime credentials only. Match the probe port to the API. Keep the API behind the firewall and HTTPS proxy. Verify with `systemd-analyze verify deploy/*`. No units were installed. Production editorial storage is still disabled. Rider photos are in PostgreSQL and need backup, capacity and retention review.
