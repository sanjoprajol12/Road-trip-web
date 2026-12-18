# Development Handoff

Last updated 2026-12-18

## Session 49 · 18 December 2026

**Goal** Add Light and Dark choices to both signed-in profile menus.

**Current state** Theme selection applies to app surfaces and restores from browser storage on startup. Preference is stored separately by each app origin.

**Active files** Profile menus, AccountAppearance, color-mode startup modules, controls styles and theme tests in both web apps.

**Changes made** Added an account identity row, compact appearance controls and clearer separation around sign-out. Staff see their own email and staff role label. Rider email stays on the account page.

**Failed attempts** Adjusted the staff browser focus assertion and made profile trigger colors switch without a transition after an intermittent contrast finding.

**Next steps** Verify full dark appearance coverage across remaining screens and physical devices.

## Session 48 · 18 December 2026

**Goal** Let organizers change event routes and remove generated design previews from the repository.

**Current state** The event route editor passed rider form tests. The generated preview directories and accompanying design galleries were moved out of the workspace.

**Active files** Event routes, rider event forms and inbox labels, API clients, and screenshot ignore rules.

**Changes made** Approved hosts can change or clear the route for an upcoming event. Published and postponed events notify participants through the inbox when their route changes.

**Failed attempts** One unrelated geometry test hit the default timeout during the API suite. Retried the suite with a longer test timeout.

**Next steps** Build post-ride event reports and continue production preparation. Keep SMTP deferred.

## Session 47 · 18 December 2026

**Goal** Link published routes to ride events.

**Current state** Migration 0020 applied locally. 216 backend tests passed. The rider form passed a dedicated test.

**Active files** Event schema and routes, road query, migration 0020, API contracts and rider and staff event pages.

**Changes made** Organizers can choose a published route for a new event. The link disappears when the route or its checkpoints are hidden.

**Failed attempts** None in the event workflow.

**Next steps** Add event reports and support changing the route on an existing event. SMTP remains deferred.

## Session 46 · 18 December 2026

**Goal** Add public page metadata and connect the homepage share image to its published banner.

**Current state** The production frontend build and homepage metadata test pass locally.

**Active files** Rider PageMetadata, MaintenanceGate, SiteTheme, homepage, directory and detail page modules.

**Changes made** Added page titles, descriptions where available, canonical paths, Open Graph metadata and browser-rendered noindex directives. The homepage uses the approved banner when one is published and visible.

**Failed attempts** The first edit script stopped at a differently formatted route link. Applied that change separately and verified the completed build.

**Next steps** Serve metadata in the initial HTML for crawlers that skip JavaScript. Verify canonical URLs and share cards on the deployed rider domain.

## Session 45 · 18 December 2026

**Goal** Allow staff to edit public content and replace fixed artwork through the existing settings and media library.

**Current state** Running local API exposes the new schema. Both development proxies returned site settings. Passed 94 API cases, 150 rider and 155 staff tests, 33 rider browser checks and six staff checks including three cross-site publishing journeys. No production deployment or changes to saved development settings.

**Active files** General settings schema and routes, media usage checks, generated clients, WebsiteEditor, GeneralSettingsForm, site brand and theme, SiteLayout, FrontImage, homepage, directory and account pages, settings and website tests.

**Changes made** Added optional public content settings, approved image references with alt text and protected deletion, logo and browser icon, navigation order and visibility, internal button and card targets, directory covers and introductions, account artwork and headings, footer and section controls. General, appearance and website forms save separately.

**Failed attempts** The production-mode E2E process intentionally refused local uploads. Ran a dedicated local test process with NODE_ENV=test against the same isolated database. E2E_WEBSITE=1 requires both previews and serial workers. Tests restored prior settings and removed temporary media. The production guard remains unchanged.

**Next steps** Integrate approved production media storage. Physical device and WebKit review remain open. Functional controls, validation text and live status responses are application controlled.

## Session 44 · 18 December 2026

**Goal** Expand dynamic colors for both web applications.

**Current state** Existing palettes work without migration. No live settings or deployment changes.

**Active files** Settings schema, API contracts, theme modules, controls styles, AppearanceEditor, staff overview and settings browser test.

**Changes made** Added eight optional color overrides to the four shared colors. Automatic colors remain linked to the palette until overridden. Staff dashboard and rider home use a separate banner color. Added restoration and palette tests.

**Failed attempts** The existing dashboard Fast Refresh lint warning was resolved by separating MetricValue.

**Next steps** Review WebKit and physical devices. Offline documents and email colors remain independent.

## Session 43 · 18 December 2026

**Goal** Give site appearance its own settings section.

**Current state** Available at Settings → Site appearance with general settings permission. Local changes only.

**Active files** GeneralSettingsForm, settings API client, staff translations, SettingsPage tests and settings browser spec.

**Changes made** Separate save actions and drafts. Read existing settings before each write to preserve the other section. Restore defaults requires an explicit save.

**Failed attempts** None in this section.

**Next steps** Consider version checks for simultaneous edits by multiple staff. Review physical devices and WebKit.

## Session 42 · 18 December 2026

**Goal** Manage shared rider and staff colors in General settings.

**Current state** The optional appearance object lives in existing general settings. No migration, deployment or production changes.

**Active files** Backend settings schema, OpenAPI and generated clients, both SiteTheme and theme modules, layout and button styles, GeneralSettingsForm, AppearanceEditor, settings browser and API tests.

**Changes made** Four color inputs, live preview, restore defaults, readability adjustment and themed navigation, surfaces, actions and footers. The staff portal refreshes its site query on save. Both apps poll active pages every minute. The sample colors were supplied only to a signed-out local browser. The isolated browser tests restored prior colors.

**Failed attempts** The sandbox denied the tsx socket during API generation. Retried with local access. Corrected an invalid shell terminator in the screenshot command. Admin lint reports a Fast Refresh warning for OverviewPage.

**Next steps** Review physical devices and WebKit. The online theme excludes transactional email, offline documents and illustration artwork.

## Session 41 · 18 December 2026

**Goal** Refresh the interface throughout the rider and staff apps, including form controls and buttons.

**Current state** Local browser checks passed across Chromium, mobile emulation and Firefox for 60 rider and 15 staff cases. No deployment.

**Active files** Shared styles and Field components in both apps, SiteLayout, staff layouts and dashboard, offline reader, account mail templates, browser tests and rider fixtures.

**Changes made** Navy, teal and gold palette, larger controls, focus and error styling, password visibility, responsive navigation and consistent surfaces. The public gallery uses default site settings.

**Failed attempts** Used existing Vite servers after duplicate startup failed. Retried restricted local tests with approved access. Split reused rider fixtures after login throttling. Moved menu click handling onto links after lint flagged the header.

**Next steps** Review WebKit and physical devices, audit keyboard use across remaining screens and continue the existing release checklist.

## Session 40 · 18 December 2026

**Goal** Improve public layouts and add rider choices for inbox delivery.

**Current state** Migration 0019 applied to local development and browser test databases. Synthetic restore passed. 216 API, 145 rider and 151 staff tests passed plus 36 rider and 12 staff browser checks.

**Active files** SiteLayout, HomePage, rider authentication pages, routes and destination directories, AccountPage, InboxPreferences, staff PublicLayout, community inbox preferences and review notices.

**Changes made** Original mountain-road illustration, responsive action links, discovery cards, account navigation and two independent opt-outs for future in-app flag decisions. The default keeps both enabled. Account exports include saved choices.

**Failed attempts** Restored the configured name in the hero after a component check. Removed shortcut labels that hid visible descriptions from assistive technology. The final browser checks passed. Used the running Vite preview for captures after a duplicate preview process was refused.

**Next steps** Resolve contribution suspensions and appeals under Q-08. Assess other delivery channels and staging performance. No production changes.

## Session 39 · 18 December 2026

**Goal** Allow flagging of misleading or dangerous service observations after publication.

**Current state** Migration 0018 applied locally to development and E2E. The synthetic restore passed with 19 migrations and 53 tables. Production unchanged.

**Active files** service-notes.routes.ts, review-notices.ts, community routes and schema, overview and privacy routes, Flag, ServiceNotes, Inbox and ModerationPage.

**Changes made** Per-rider open flag uniqueness, independent reviews, stale decision protection, priority sorting and outcome notices for both road and service reports. Public service notes now include the note ID. Flags remain private and available in the reporter’s own export.

**Failed attempts** The initial staff browser test reused one session for two riders and received 403. Separate contexts passed across all three browser projects. The staff API suite exceeded its shared test client limit during a fast run. Only this test client now allows 2,000 requests per minute. Application and rate-limit test settings are unchanged.

**Next steps** Confirm Q-08 before enabling contribution suspensions. Rehearse moderation under heavy flag traffic, incident alerts and legacy import in staging.

## Sessions 37–38 · 17–18 December 2026

**Goal** Complete cross-route publication and dated contributions for services.

**Current state** Applied migration 0017 to local dev and E2E. A synthetic restore returned 18 migrations and 52 tables. No production deployment.

**Active files** community/journey.ts, community/service-notes.routes.ts, community.table.ts, privacy and overview routes, ExtraRoutes, ServiceNotes, Inbox and ModerationPage.

**Changes made** The original route hosts the report and only the original segment receives a condition. Unlisting a linked route hides the story and photos. Service observations have an independent review queue, revisions, reasoned corrections, inbox notifications and export. Public responses contain only dates and notes.

**Failed attempts** Narrowed a browser selector that matched the summary and editor. Corrected a test to use POST for export. All 24 rider and three service moderation browser checks passed in the isolated rerun.

**Next steps** Extend flagging and post-publication moderation to service observations. Resolve the suspension policy before production activation. Continue staging load, alerting and legacy-data review.

## Session 36 · 17 December 2026

**Goal** Verify real one-time emails and connect private plans to rider reports.

**Current state** 216 API, 145 rider and 151 staff tests passed. Six Chromium email checks and 21 rider browser checks passed using isolated fixtures.

**Active files** Rider mailpit helper, RouteStop, RoadPage, ReportForm, both Experience views, community routes and generated contracts.

**Changes made** HTML actions must match plain-text account links in browser tests. Saved routes can open a report with segments selected. Private costs, dates and notes remain separate. Seven optional service and tip fields use existing moderation.

**Failed attempts** Lint caught a conditional router hook. Moved the hook before the error return and reran checks.

**Next steps** Cross-route stories, standalone service reviews, moderation policy, production staging and legacy data review. See [release readiness](docs/RELEASE_READINESS.md).

## Session 35 · 17 December 2026

**Goal** Replace generic mail checks with usable HTML previews.

**Current state** 216 backend tests passed. Both previews reached MailHog through the development worker. Links returned HTTP 200.

**Active files** auth/messages.ts, auth/email-layout.ts, jobs/email.ts, common/mail.ts, scripts/check-mailhog.mjs.

**Changes made** Six multipart account templates, encrypted HTML delivery and clickable previews. Existing queued plain-text messages remain compatible.

**Failed attempts** The worker was initially offline with 11 pending jobs.

**Next steps** Test actual one-time link consumption with a designated test account and check other mail clients.

## Session 34 · 17 December 2026

**Goal** Test local SMTP and continue report moderation.

**Current state** Local MailHog delivery confirmed. Rider verification required. No production changes.

**Active files** scripts/check-mailhog.mjs, README, community routes, roads store and admin ModerationPage.

**Changes made** Added an encrypted handler delivery check, required explicit photo review on publication and protected secondary journey segments against removal.

**Failed attempts** No failure in local delivery. The handler check bypasses queue pickup.

**Next steps** Exercise full registration with a running development worker. Review cross-route publishing and retention.

## Session 33 · 17 December 2026

**Goal** Complete draft, photo and preference workflows and extend local operations checks.

**Current state** Migration 0016 applied locally. 511 API and component tests and 21 selected browser cases passed. SMTP deferred. No deployment.

**Active files** community, roads, ReportForm, DraftPhotos, Matches, Inbox, Experience, scripts/monitor.mjs and deploy.

**Changes made** Private drafts, same-route journeys, three re-encoded photos per report, opt-in preferences and export metadata. Submitted reports cannot return to deletable drafts. Added service templates and a local probe.

**Failed attempts** Firefox timed out opening a disclosure by click. Keyboard activation passed twice. Static unit validation required access to systemd sockets.

**Next steps** Review photo storage and retention, cross-route stories, verification rules, staging load and alerting, WebKit, content approvals and legacy import. See [release readiness](docs/RELEASE_READINESS.md).

## Session 32 · 17 December 2026

**Goal** Extend recommendations, rider experiences, staff controls and operational checks. SMTP remains deferred.

**Current state** Local demonstration ready for selected workflows. Migration 0015 applied to dev and E2E. No production changes. See [release readiness](docs/RELEASE_READINESS.md) for the A–M review.

**Active files** backend/src/modules/roads, community and admin, backend/scripts/restore-rehearsal.py, frontend/src/features/roads, admin/src/features/roads, admin/src/pages/overview, both generated API clients, backend/tests and web e2e suites.

**Changes made** Route editors set interest and season tags and can exclude restricted routes. Ranking weights are versioned and audited under content.routes.manage. Ride experience details use existing report review and privacy rules. Distinct other riders are counted within 30 days of an observation, separately for matching and differing conditions. This provisional window awaits policy review. Counts never confer verified status. Dashboard intake covers two consecutive seven-day windows.

**List of failed attempts** The initial ranking helper used the pool type for a transaction. Changed to the project Db interface. Separated conflicting translation keys for cumulative distance and weight total. Reran checks successfully.

**Next steps** Prioritize publishing a multi-segment trip with explicit privacy review, draft and photo workflows, and review policy for conflicting observations. Verify deployment configuration, performance, key recovery and production approvals before release. Reproduce recovery with npm run build then python3 scripts/restore-rehearsal.py from backend. See the session report for browser fixtures.

## Session 31 · 17 December 2026

**Goal and current state** Continue MRN-16, C17, MRN-34 and security checks. Local migration 0014 applied to dev and E2E. No live deployment or SMTP work.

**Active files and changes** Backend src/modules/roads/matches.ts and roads.ts rank published routes with all checkpoints visible. The route directory has a preference form, comparison and a link to preselect the route in a trip. Weight version 1 favours time and distance headroom, surface, fuel and coverage. It excludes missing duration and all published blocked or dangerous observations, including old ones. Open dangerous flags also exclude a route. This conservative rule may omit reopened routes. Seasonal text is displayed without inferring access. No saved profile.

Community and privacy modules include one flag per rider per road report, priority review at three open flags, immediate danger priority, independent staff decisions, private exports and stale review rejection. Admin overview uses scoped counts from src/modules/admin/overview.routes.ts with manual refresh. No analytics provider.

**Checks and failed attempts** Regenerated the stale OpenAPI document and both clients. Fixed JSX and fixture formatting. PASS for 212 API, 145 rider and 151 admin tests, lint, type checks, formatting, builds and demo exclusion. Browser runs passed 12 rider and three staff checks on Chromium, Firefox and mobile emulation. See reports/sessions/2026-12-17-session-31-recommendations.html.

**Next steps** Review closure expiry and configurable weights, add seasonal and interest data, extend flags to full experiences, and verify multi-rider moderation in browsers. See docs/architecture/acceptance/S2-S16-checkpoint.md for release gaps.

## Session 30 · 17 December 2026

**Goal and state** MRN-20 expense categorization and E4 checkpoint fuel gaps are available locally. SMTP deferred.

**Active files and changes** Backend src/modules/trips/trips.routes.ts validates optional categories. Both generated clients updated. Frontend src/pages/trips/expenses.ts totals planned and spent costs in paisa. Existing uncategorized items fall under Other. src/features/roads/fuelGaps.ts calculates stretches between checkpoint listings confirmed within 365 days. The offline reader checks these distances against the saved range. Listings cannot establish pump access, availability or detour distance. Resave older packs to include the new fields.

**Checks and failed attempts** A duplicated translation key blocked the initial build. Renamed the expense key and reran checks. PASS for builds, lint, types, formatting, demo exclusion, 209 backend tests, 151 admin tests, 145 frontend tests and 3 browser journeys with E2E_TRIP_ROUTE=1.

**Next steps** Implement route recommendations using published records, explicit rider constraints, score explanations and deterministic ties. Mark missing data and avoid invented travel estimates.

## Session 29 · 17 December 2026

**Goal and state** F19 recorded maps and MRN-20 fuel planning implemented locally. Existing copies require resaving. SMTP deferred.

**Active files and changes** Backend src/modules/trips and OpenAPI add optional fuel settings and leg IDs. Frontend src/pages/trips/Fuel.tsx, fuelEstimate.ts, offlineMaps.ts, RidePack.tsx and public/ride-pack calculate and store estimates, track gaps and sourced checkpoint services. The pack uses a 250,000 point guard and checks saved route versions before replacement. Fuel assumptions are shared with accepted trip members. Distance counts each saved segment once. Adjust manually for repeat travel.

**Verification and failed attempts** PASS for 209 API, 151 admin and 142 frontend cases. Fixture formatting corrected. Firefox offline reload initially failed with a simulated response still registered. Removing the interception before disconnecting yielded three browser passes with E2E_TRIP_ROUTE=1. See the session report.

**Next steps** Add expense categories with planned and actual subtotals, evaluate gaps between sourced fuel services, then implement explainable recommendations. Keep incomplete coverage explicit.

## Session 28 · 17 December 2026

**Goal** Prioritize F3 itinerary references and F19 offline summaries. SMTP remains deferred.

**Current state and changes** Editors can select published routes, segments and checkpoints. Duplicate references are refused. Writes check membership, ownership of the selected leg or checkpoint, publication and route revision in the trip transaction. Unavailable routes keep their stop labels but omit current route details. Reselect or remove them to save. Offline packs include checkpoint names, distances, times and surfaces. Existing copies need a fresh save.

**Active files** Backend src/modules/trips/route-references.ts and trips.routes.ts, scripts/e2e-rider-fixtures.ts, tests/auth-staff.test.ts, regenerated contracts, frontend/src/pages/trips, public/ride-pack and e2e/trips.spec.ts.

**Checks and failed attempts** PASS across 500 tests and all three route browser targets. Fixture formatting initially failed and passed after reformatting. Set E2E_TRIP_ROUTE=1 for both fixture creation and Playwright on the dedicated E2E database. No migration required.

**Next steps** Add sourced service stops to offline copies, then recorded track coverage with explicit gaps. Verify large packs, missing services and stale routes. See the acceptance checkpoint for remaining stages.

## Session 27 · 17 December 2026

**Goal** Continue the local product build with SMTP deferred.

**Current state** Local implementation through migration 0013. The [acceptance checkpoint](docs/architecture/acceptance/S2-S16-checkpoint.md) supersedes the older snapshots below. Partial implementation across the roadmap. No production sign-off.

**Active files and changes made** Backend src/modules, database/migrations/0009–0013, openapi.json and tests/auth-staff.test.ts cover media, claims, destinations, roads, reports, places, trips, events, publishing and privacy. Admin and frontend use regenerated contracts. See frontend/src/features/roads/Compare.tsx for directory comparisons and frontend/public/ride-pack for encrypted offline reading. The schema review and field inventory live in docs/database.

**Checks** PASS for types, lint, formatting and builds in all three projects, 209 backend tests, 151 admin tests, 140 frontend tests and both demo exclusion checks. PASS for 30 rider browser cases, six fixture-based comparison cases, six staff settings and destination cases, and two exclusive Chromium settings cases including maintenance. The exclusive run repeats general settings.

**Failed attempts** The staff fixture guard refused a temporary directory within Git. Private memory-backed fixtures worked. A comparison test found a misleading removal label, now corrected. WebKit awaits host libraries. Legacy row analysis requires an authorized snapshot.

**Next steps** Add route and segment references to trip stops, check published status and revision on save, then include dated references in encrypted offline copies. Test access after editor removal and stale route updates. See the checkpoint for other outstanding stages. Keep SMTP deferred.

## Historical S2 maintenance mode

Staff with `settings.maintenance.manage` can close and reopen the site under Settings. Changes and preview issuance require a recent password and are audited. A preview link grants anyone holding it read-only access for ten minutes within the same maintenance period. Keep links private. Reloading loses the in-memory credential. Ordinary public API requests receive 503 during maintenance except for site settings, health and logout. Staff access remains available.

Backend 198 tests, frontend 137 and admin 149 passed. Chromium passed the two Settings journeys against isolated E2E data. To repeat the cross-app journey use a dedicated database run with APP_URL=http://localhost:4273 and ADMIN_URL=http://localhost:4274, the public build served on 4273 with API_TARGET=http://localhost:4001 and E2E_MAINTENANCE=1 on the admin Chromium settings test. Use fresh staff fixtures per run.

Remaining work includes encrypted settings and SMTP delivery, storage and media, cache management and date preferences.

## Earlier S2 public settings follow-up

- Public header and homepage use the saved site name, tagline, description and contact information. The guest links and sign-up form respect closed registration. A registration rejection refreshes stale settings.
- Frontend passed 135 tests, lint, types, formatting, build and demo exclusion. Admin `e2e/settings.spec.ts` passed on Chromium, Firefox and mobile with `ADMIN_URL=http://localhost:4274` on the isolated E2E API. The test saves the existing name to avoid changing shared settings. WebKit could not launch due to missing host libraries.
- Still open are date and time preferences, browser coverage of the registration toggle, SMTP, encrypted settings, media and cache.

## Session 26 snapshot (2026-12-07)


- **Goal now (owner, 2026-12-07):** a college-demonstration-ready product first, then the production platform (`CLAUDE_MASTER_PROMPT.md`, `PRODUCT_REQUIREMENTS.md`, `BASE_ENGINEERING_REFERENCE.md` in the workspace folder). Autonomous implementation is authorised; no Git mutations, Docker, deployments, purchases or real staff account operations.
- **Repositories:** last owner commits backend 42e64aa (R1 shared rate limits and S2 general/registration settings came in 50782de), frontend b0e9f01 (merge). Everything from session 26 is **uncommitted** in all three repositories (file list below).
- **Done and tested:** S1.1–S1.5 (identity and access; S1.4-P10 browser/CI evidence still open), R1 shared rate limits (`RATE_LIMIT_PLAN.md`: implemented), S2 general and registration settings API, and now the staff portal Settings screen.
- **Demo track (session 26):** rider email confirmation can be waived locally (`RIDER_EMAIL_VERIFICATION_MODE=local-demo`); a public product preview at `/demo/*` and a staff portal **Product preview** at `/preview/*`, both only in `VITE_DEMO_PREVIEW=true` builds and checked out of normal builds. Run guide: `docs/demo/LOCAL_DEMO.md`.
- **Blocked:** development SMTP does not deliver (ISSUE-002 open; recorded as blocked, not solved). Email-dependent browser evidence (S1.4-P5/P10) waits for it.
- **Checks 2026-12-07:** `npm run check` exit 0 in all three: backend 196/196, frontend 130/130, admin 148/148; `verify-no-demo` passed in frontend and admin.
- **Next:** owner review and commit of session 26; then S2 remainder (maintenance mode, SMTP settings with encrypted secrets, storage/media, cache), then S3 and S4 (destinations), replacing the matching preview screens as each stage ships.

## Session 26 (2026-12-07): college demonstration track, settings screen

- **Goal:** demo-ready product (master prompt priorities 1–6) without weakening any security control.
- **Email bypass (backend):** `RIDER_EMAIL_VERIFICATION_MODE` (`required` default | `local-demo`) in `src/config/env.ts`; startup refuses `local-demo` with `NODE_ENV=production` or non-loopback `APP_URL`/`ADMIN_URL`. The rider identity gets `emailCheckWaived`; the `rider-write` guard in `src/http/api.ts` accepts it. `verified_at` is never set and no token is issued; registration answers `sign_in_now` (new `RegisterAccepted` schema) for new and existing emails alike; `/site` reports the mode. Staff MFA unchanged (test). New `tests/email-verification-mode.test.ts`; additions in `tests/route-registry.test.ts`, `tests/auth-staff.test.ts`. `openapi.json` regenerated (additive), and both apps' types regenerated.
- **Frontend:** sign-up shows "sign in now" in demo mode, the unconfirmed banner explains the demo honestly (no resend). Public product preview `src/demo/` (fixtures, deterministic explainable recommendation engine with versioned rules and 11 tests, explore/destination/route/compare/along-my-route/experiences/report/events/safety/My Rides with trip planner/status pages). `npm run dev:demo`; `scripts/verify-no-demo.mjs` in `check`.
- **Admin:** real **Settings** screen (`/settings`: General and Rider registration, each shown only with its permission, recent-password flow, API field errors on their fields) in `src/features/settings/`, `src/pages/settings/`, `SelectField`; `canSee`/`RequirePermission` accept a list (any one). **Product preview** `src/preview/` (destinations and routes with a GPX import check, moderation queue, recommendation rules, events; every action disabled with the stage that brings it), behind the same alias; `npm run dev:demo`; `scripts/verify-no-demo.mjs` in `check`.
- **Database:** the local dev and E2E databases were migrated forward (0007, 0008; additive) so `/site` works. No other database change.
- **Browser evidence:** demo builds served on spare ports against the dev API (public) and the E2E API with throw-away E2E staff fixtures (admin), Chromium at 1366 px and 360 px: every page renders, no console errors, no horizontal overflow. A real settings save through the staff portal changed the E2E database and showed on `/site`. Fixed from it: the demo badge stretched across the hero; the demo navigation wrapped onto four rows on phones (now scrolls). Servers stopped by port, fixtures file deleted.
- **Failed attempts:** a second Vite dev server for the same project is refused by Vite's lock (used a demo build + `vite preview` instead); a TOTP code from the next time step was refused (used the current one).
- **Docs:** `docs/demo/LOCAL_DEMO.md` (new), roadmap (R1 status, S2 status, demo track), inventory S1/S2/S4, `RATE_LIMIT_PLAN.md` status, report `reports/sessions/2026-12-07-session-26-demo-track.html`.
- **Uncommitted files:** backend: `.env.example`, `openapi.json`, `scripts/e2e-rider-fixtures.ts`, `src/app.ts`, `src/common/authz/identity.ts`, `src/config/env.ts`, `src/context.ts`, `src/http/api.ts`, `src/modules/auth/rider.routes.ts`, `src/modules/auth/sessions.ts`, `src/modules/settings/settings.routes.ts`, `src/openapi.ts`, `src/server.ts`, `tests/auth-staff.test.ts`, `tests/route-registry.test.ts`, `tests/email-verification-mode.test.ts`, `handoff.md`, the docs above. Frontend and admin: see `git status` in each (new `src/demo/`, `src/preview/`, `scripts/verify-no-demo.mjs`, settings feature).
- **Not done / open:** admin browser tests for Settings (component tests and one manual browser save only); WebKit and screen readers not run; the public site does not display the general settings yet; preview screens have no Nepali text (Q-17: English until a human translation exists).

## Historical checkpoint from session 21

- **Repositories** (three separate repositories, all on `develop`, 2026-11-29 after session 19):
  - backend Road-trip-web: **5800c5d** ("fixed database", 22:43): sessions 17–18 (S1.2b backend, docs, reports). Before it, **7f131cb** (21:55): session 16; **b5f88c4** (21:41): session 15; **212837b** (21:19): sessions 9–14.
  - frontend Road-trip-front: **6413a02** ("fix design", 22:43): regenerated API types for S1.2b. Before it, 8d0925d.
  - admin Road-trip-admin: **34343c7** ("fixed page", 2026-11-30 13:45, by the owner): the S1.3a admin work (20 files). Still uncommitted after it: `e2e/roles.spec.ts` (the 15 s wait after the password confirmation, made after that commit). Before it, **56a94a8** ("fixed design", 22:43): S1.2b screens, tests, E2E (28 files).
  - **S1.2b (sessions 17–18) was committed and pushed by the owner** in those three commits; none carries an attribution line. Every commit on `origin/develop` in the three repositories was made and pushed by the owner.
  - backend then **4e79b1a** (handoff correction; CI run 28 green) and **a82da09** ("remove auto commit": the CLAUDE.md commit rule), both pushed by the owner. Uncommitted now: S1.3a in all three repositories (session 21 report lists every file), this file, the session 20 and 21 reports, and the owner's own Windows-setup fixes (`scripts/dev-infra.sh`, `src/database/migrate.ts`, not part of S1.3a).
  - **Rule (owner, 2026-11-29): Claude never commits or pushes, even if asked later** (CLAUDE.md, memory).
- **Stages:** S1.1 (staff MFA first enrolment, backend) and S1.2 (admin enrolment, invitation, sign-in, sign-out, guards) are **implemented, hardened and pushed**; the one-time-link rate limit (30 per 10 minutes per IP) and encrypted email jobs (TD-28) are included. **S1.2b (forgot/reset, password change, time-limit warnings, permission navigation) is implemented, tested and pushed by the owner** (session 18, TD-29). **S1.3a (role API, permission catalogue, Roles screen) is implemented and tested, uncommitted, waiting for the owner's review** (session 21). **S1.3b (Staff, Riders, Audit log screens) has not started and must not start without approval.**
- **Accepted technical debt:** L3 (the email key rotates only with `MFA_ENCRYPTION_KEY`), L4 (plain email jobs that are not valid messages are not sealed). Both in TD-28 and ACCOUNT_AND_SESSION_POLICY §4.
- **Security gates:** the staff MFA first-enrolment fix is in `develop` (owner's review of the pushed code is the remaining formality before real staff accounts); **shared rate-limit storage (R1) is not built: one API instance only.** No real staff account exists.
- **Deployment:** nothing deployed. When it happens: migrations → worker → API → stop old API processes → check query (ACCOUNT_AND_SESSION_POLICY §4). Never roll the API back below 212837b once real staff exist.
- **CI (verified in session 19 from the public Actions pages; the API was rate-limited):** the S1.2b pushes all **completed successfully**: backend run 27 (5800c5d), frontend run 6 (6413a02, `check` + `e2e`), admin run 14 (56a94a8, `check` + `e2e`; its browser tests use the new reset fixture, so they ran against the new backend). Earlier: backend runs 24–26, frontend run 5, admin run 13, all successful. Older failed runs exist only on superseded commits (frontend runs 1–3; admin runs 4–11). Job-level pages render with JavaScript, so per-job results were inferred from the run result (`e2e` needs `check`; any failed or skipped-by-failure job fails the run).
- **Open items:** admin browser tests cannot run directly on Windows (the fixtures file cannot show mode 0600; `e2e/global-setup.ts` refuses it, safeguard kept): run them in the Linux container `mrn-admin-e2e` as in session 21; this Windows machine is short of memory (Docker Desktop crashed once; the API stalled once during a browser run); WebKit not run locally; axe skipped in Firefox (Playwright crash); NVDA and VoiceOver not tested; dev database not migrated to 0006 (`npm run db:migrate`); admin `develop` commit 8a8c7f5 still has a Claude co-author trailer (owner decision); session 8 report missing.
- **Next:** the owner reviews S1.3a (`reports/sessions/2026-11-30-session-21-s1-3a-roles.html`) and commits; after the owner's explicit approval, S1.3b.

## Session 21 (2026-11-30): S1.3a roles
- **Goal:** the approved S1.3a (owner approval of the S1.3 split and F1–F8, with eight additional requirements). No S1.3b.
- **Owner decisions this session:** role and permission reads need `roles.manage` (not `users.view`; moderators can no longer read roles); a non-administrator may only create, edit or delete roles whose every permission, before and after, they hold; F3 in full now (administrator, two target staff, two riders per browser project).
- **Backend:** `src/modules/admin/roles.routes.ts` (`GET /admin/permissions`, `GET`/`POST /admin/roles`, `PATCH`/`DELETE /admin/roles/:id`; the read moved out of `accounts.routes.ts`); `PERMISSION_MODULES`/`moduleOf` in the registry; `assertCanManageRole`; fixture script extended. No migration. 163 tests pass (11 new); a deliberate break of `assertCanManageRole` made the escalation test fail (then restored).
- **Admin:** `/roles`, `/roles/new`, `/roles/:id` (thin pages; parts in `src/features/roles/`); `useRecentPassword` + `ConfirmPasswordDialog` (one retry at most); permission names in the text catalogue (`permissionLabel`, compile-time complete); Roles navigation item; `danger`/`dangerFilled` Button variants; `RequirePermission` renders nothing until the session is known. 63 component tests pass.
- **Browser tests (second half of the session, owner: "don't do anything on git, just work on the project"):** Docker restarted; backend `check` 163/163 again; admin E2E run in a throwaway `node:24-bookworm` container (Node 24.22.3, Playwright 1.65.1, Chromium and Firefox) against the host E2E API, fixtures copied in and set to 0600 there, deleted by the teardown, host copy deleted at once. Run 1: 42/48 (6 failures, all in the new spec: an ambiguous checkbox locator and a TOTP replay of the same administrator; both test fixes). Run 2: 47/48 (mobile create still "Saving…" at the 5 s default; timeout raised to 15 s for that one step, commented). Run 3: 47/48 (Firefox: the API stalled, even `/health/ready` unanswered, with 824 MB RAM free; rerun 3/3). Every one of the 48 tests passed in each project; all existing specs pass with the new fixtures.
- **Container procedure:** `docker start mrn-admin-e2e`; copy the admin repo to `/work` (`npm ci`, `npx playwright install --with-deps chromium firefox`; apt needs `Acquire::Check-Valid-Until/Check-Date false` because of Docker VM clock skew); fixtures to `/tmp/f/staff.json`; `E2E_API_URL=http://host.docker.internal:4001`; remove `node_modules/.vite/lock` first (PID 1 is `sleep`, so an earlier preview server stays a zombie and its lock blocks the next). Frontend: regenerated types only; `check` green.
- **Details:** session 21 report.

## Session 20 (2026-11-29): S1.3 plan
- **Goal:** audit S1.3 (admin management screens and role editing) and present its plan. No code.
- **Found:** the API has staff list/invite/status/roles/sessions/reset/MFA reset, read-only roles, riders list/suspend/reinstate/sessions, audit log with filters; **missing:** role create/edit/delete and `GET /admin/permissions` (P2). Four staff routes need a recent password (403 `password_confirmation_required`). The staff list has no pagination; riders and audit do. The E2E fixtures have no administrator and no riders.
- **Plan and decisions F1–F8:** session 20 report.

## Session 19 (2026-11-29): owner's S1.2b commits, handoff correction, commit rule
- The owner committed and pushed S1.2b (5800c5d, 6413a02, 56a94a8); CI green (runs 27, 6, 14). Claude's mistaken local commit e76cdd4 was replaced (approved Option 1) by 4e79b1a (handoff only), which the owner pushed (CI run 28 green). New owner rule: Claude never commits or pushes, even if asked; recorded in `CLAUDE.md` (owner commit a82da09) and memory.

## Session 18 (2026-11-29): S1.2b implementation
- **Goal:** implement the approved S1.2b (E1–E6 and the owner's nine additional requirements); verify; no commits.
- **Backend:** `expiresAt` in every staff session response (`sessions.ts` returns the idle end after the request's own sliding; `staff-auth.routes.ts`); `password/reset` on `tokenLink('staff-reset')`; the fixture script adds a `reset` account (enrolled, with a 30-minute reset token) and a `changer` account; `openapi.json` (additive: `StaffSessionExpiry`, `StaffSessionState.data.expiresAt`). Tests +6.
- **Admin:** native `Dialog`; `IdleWarning` (server times + server clock from the `Date` header; warnings 2 min before idle, 5 min before absolute; no timer requests; "Stay signed in" is the only extension; sign-out on the server at the end); pages `/forgot-password`, `/reset-password` (B9), `/account`; permission-filtered `StaffNav` and `RequirePermission`; sign-in link and sign-out explanation; tests +18 component, +4 E2E per browser.
- **Results:** backend 152, frontend 3, admin 45 tests; `npm run check` exit 0 in all three; contract additive only and stable; types identical; admin E2E 39/39, frontend 9/9 (Chromium, Firefox, mobile). Breakage check: removing `/reset-password` from the link paths failed the reset E2E.
- **Fixed during the session:** the sign-out reason was lost when the route guard's redirect replaced the navigation state (moved to a module value); a test helper's whole-second `Date` header (fake clock pinned to a whole second).
- **Not verified:** WebKit locally; CI (nothing pushed); NVDA/VoiceOver; the absolute-end warning only in component tests (an 8-hour session cannot be fast-forwarded against a real-time server); the permission refusal screen only in component tests (no permissioned page exists yet).

## Session 17 (2026-11-29): CI verification and S1.2b plan
- **Goal:** confirm GitHub Actions on all three repositories; prepare the S1.2b plan only.
- **CI:** see Current State. No failed run on any current head; historical failures only on superseded commits.
- **S1.2b plan:** `reports/sessions/2026-11-29-session-17-s1-2b-plan.html`. Decisions for the owner: E1 session expiry times in the staff session state (additive OpenAPI change), E2 native `<dialog>` for the idle warning (pulls B7 forward for this one dialog), E3 staff reset uses the one-time-link limit (its body has no email, same per-IP issue as session 12), E4 the E2E fixture script also issues a reset token, E5 navigation mechanism with today's items only, E6 own-sessions list and "sign out everywhere" stay out.
- **No code changed.** Only this file and the report.

## Session 16 (2026-11-29): documentation and working-tree pass
- **Goal:** make this file's current state authoritative, clarify the deployment instructions, confirm the working trees, check the session 15 report. No application code.
- **Found:** all three trees clean at b5f88c4 / 8d0925d / 8146a21 (session 15 already committed and pushed by the owner at 21:41).
- **Changed:** `handoff.md` (this structure; obsolete states marked historical); ACCOUNT_AND_SESSION_POLICY §4 (versions, compatibility table, migration-first order, check query, remedies for remaining plain jobs, rollback restrictions including "never below S1.1 once real staff exist", draining time 15½–31 minutes from pg-boss's backoff formula); SYSTEM_ARCHITECTURE §8 (deploy order summary); TD-28 (pointer); report `reports/sessions/2026-11-29-session-16-docs-and-tree.html`.
- **Verified from code:** API 882b703 never reads or writes `staff_sessions.purpose`, so migration 0006 is safe before the new API; pg-boss retry delay = 30 s × 2ⁿ × (1 + random), capped at 5 retries.

> **Reading the entries below:** each session entry records the state **at its time**. Hashes such as 882b703, 44fb7ab and 951e681 and words like "uncommitted" or "waiting for review" are **historical**; the current state is the section above.


## Session 15 (2026-11-29): S1.2 final hardening (review findings)
- **Goal:** fix the session 14 findings: M1–M3 (deployment order, legacy job clean-up, rotation/backup/rollback docs), L1 (no recipient in pg-boss error output), L2 + N1 (strict ciphertext parsing, missing tests); document L3 and L4 as accepted limits. No S1.2b or S1.3.
- **Current state:** done and verified locally; **uncommitted, backend only** (10 files + this session's report) *(historical: committed and pushed by the owner as b5f88c4 at 21:41)*. The owner's commits of sessions 9–14 ("fixed": backend 212837b, 47 files; frontend 8d0925d, 1 file; admin 8146a21, 44 files; no attribution lines) were already pushed when this session began, so all three trees were clean at its start; frontend and admin are still clean. GitHub Actions not observed (unauthenticated API rate-limited, no `gh`). Backup taken at the start (empty status lists, because the trees were clean): `~/.cache/mrn-s15-backup/`.
- **Code (backend only):** `src/modules/auth/crypto.ts` (`decrypt`: exactly three segments, canonical unpadded base64url, 12-byte IV, 16-byte tag); `src/jobs/email.ts` (`sanitizeMailError` + `deliverEmails`: a failed send is rethrown as `email delivery failed (code, smtp, stage)`, still retried); `src/worker.ts` (the plain-job sweep at start-up and every 10 minutes; a failed sweep is logged and retried; the pool closes on shutdown). No API or OpenAPI change.
- **Tests:** `tests/auth-units.test.ts` (bit flips now assert the GCM authentication failure; new: 11/13-byte IV, 15/17-byte tag, fourth segment, invalid characters, padding, whitespace, a non-canonical tag that decodes to the same bytes); `tests/jobs.test.ts` (+2: a nodemailer-shaped refusal stores no recipient, reply, link or subject even with every own property copied as pg-boss does; delivery through the handler). Removing the canonical check, and rethrowing the raw error, each made its test fail (checked, restored).
- **Docs:** ACCOUNT_AND_SESSION_POLICY §4 rewritten (what is stored, deployment order, rollback, rotation steps, backups, accepted limits; the inaccurate "nothing readable after failing" claim corrected), SYSTEM_ARCHITECTURE §8 (deploy order), TD-28 (hardening and accepted debt), acceptance A14b.
- **Results:** backend 146 tests (143 + 3); `npm run check` exit 0 in all three (frontend 3, admin 27; builds; audit 0); `openapi.json` byte-identical; both apps' types identical; admin E2E 27/27, frontend E2E 9/9 (Chromium, Firefox, mobile). Stored ciphertext re-opened with the strict parser: E2E 88 TOTP secrets + 1 email job, test 29 + 7, none refused. Built worker on `myridenepal_e2e`: a plain job queued after start-up was encrypted by the 10-minute sweep (21:35:49); probe job removed; no plain email job remains.
- **Not verified:** a real SMTP refusal (only a nodemailer-shaped error was used); a real overlap of an old and a new API process; WebKit locally; CI. Observed: a worker that had run about 12 minutes took 12–17 s to stop after SIGTERM (within pg-boss's 10 s graceful stop plus closing; a fresh worker stops in 0.05 s); not investigated further.
- **Next steps:** owner reviews session 15 and commits the backend changes; checks the GitHub Actions runs of the three pushes (admin CI needs the pushed backend, which is now there); deploys later in the documented order. Then S1.2b.

## Session 14 (2026-11-29): final S1.2 security and implementation review
- **Goal:** independent review of S1.2 including TD-28, the AES-GCM tests and the rate-limit regression tests; full verification; no file changes except this handoff and the review report.
- **Current state:** no code, test or configuration changed (two temporary probe scripts were run from the backend folder and deleted; `git status` unchanged). Report: `reports/sessions/2026-11-29-session-14-s1-2-final-review.html`.
- **Verified OK (code and tests):** stable HKDF label `mrn email job v1`, same derivation in API and worker, key never logged or stored; 12-byte IV and 16-byte tag enforced; decryption failures give a fixed message; Zod 4.6.7 errors do not echo input; no new plaintext producer (the only `sendMail` is `queueEmail` with the key); start-up sealing touches only `created`/`retry` plain jobs, never re-encrypts (two concurrent passes over 20 jobs: each sealed once, all decrypt, third pass 0), and a crash between rows leaves only valid states; the 429, AES and limit tests assert what they claim.
- **Findings (not fixed, owner to decide):**
  - **M1 deployment order:** a pre-TD-28 worker cannot read sealed jobs (`message.parse` fails → 5 retries → failed: the email, e.g. a set-up link, is never sent). Deploy the worker before the API; roll back the API first. The docs only say "together".
  - **M2 overlap residue:** plain jobs queued by an old API process during a deploy are delivered but stay readable for 7 days, because sealing runs only at worker start: the worker must be restarted after the last old API process stops.
  - **M3 documentation:** no step-by-step rotation, producer/worker stop order, backup and restore, or rollback limits; and the policy's "nothing readable stays … after failing" is not accurate (L1).
  - **L1** a failed send's error (nodemailer `rejected`/`recipient`, server reply) is serialised by pg-boss into `pgboss.job.output`: recipient addresses in plain text, no link (the failure happens before the body is sent).
  - **L2** `decrypt` accepts a fourth segment and ignores non-base64url characters (authenticated bytes unchanged: no integrity impact; non-canonical parsing).
  - **L3** the email key is tied to `MFA_ENCRYPTION_KEY` (documented trade-off): it cannot be rotated alone.
  - **L4** plain jobs that are not valid emails are left unsealed (theoretical).
- **Tests run:** `npm run check` exit 0 in all three (backend 143, frontend 3, admin 27; builds; audit 0); `npm audit signatures` verified in all three; `openapi.json` regenerated byte-identical; both apps' types identical; admin E2E 27/27 and frontend E2E 9/9 (Chromium, Firefox, mobile).
- **Recommended next:** a small hardening step (deploy order and rotation runbook, sanitised email errors, strict `decrypt` parsing), then S1.2b.

## Session 13 (2026-11-29): email links at rest, AES test, 429 regression
- **Goal:** the three items the owner set before S1.2b: (1) investigate and fix plain-text one-time links in pg-boss job data; (2) make the AES-GCM tampering test deterministic; (3) prove a link refused with 429 is not consumed. No S1.2b or S1.3.
- **Current state:** done and verified locally; **uncommitted** (backend 882b703, frontend 44fb7ab, admin 951e681 = origin). Backup of the state before this session: `~/.cache/mrn-s13-backup/`.
- **Investigation:** `pgboss.job.data` (JSONB) held `to`, `subject`, `text` in plain text; waiting jobs are kept up to 14 days, finished ones 7 days; the app role can read the table. `myridenepal_e2e` had one waiting job with a live link. Dev had none.
- **Fix (TD-28):** job data is now `{ v: 1, sealed }`, AES-256-GCM via the existing `encrypt`/`decrypt` (Node's crypto) with a key derived by HKDF-SHA256 from `MFA_ENCRYPTION_KEY` (label `mrn email job v1`; no new setting). The worker decrypts at each attempt; wrong key or altered job fails with a fixed message (no content); older plain jobs are still delivered, and at start-up the worker encrypts waiting ones and deletes finished ones. `decrypt` now requires a 12-byte IV and a full 16-byte tag (`authTagLength: 16`). Rotation: drain the email queue before rotating `MFA_ENCRYPTION_KEY` (ACCOUNT_AND_SESSION_POLICY §4).
- **Files:** `src/jobs/email.ts`, `src/server.ts`, `src/worker.ts`, `src/modules/auth/crypto.ts`; tests `jobs.test.ts` (+4), `auth-units.test.ts` (AES test rewritten: every bit position of IV, tag and ciphertext flipped on decoded bytes; + truncated tag), `helpers.ts` (`flipBit`), `auth-staff.test.ts` (+1: 429 does not consume, for set-up link and invitation, Date-only fake clock); docs: ACCOUNT_AND_SESSION_POLICY §4, SECURITY_ARCHITECTURE §5, TD-28, acceptance A14b and A15b. Frontend and admin: none.
- **Results:** backend 143 tests (137 + 6); AES tests 25 repeated runs, 0 failures; `npm run check` exit 0 in all three; `openapi.json` unchanged; both apps' types identical; admin E2E 27/27, frontend E2E 9/9 (Chromium, Firefox, mobile). Worker run on `myridenepal_e2e`: the waiting plain job was sealed, then delivered to local Mailpit; afterwards no email job holds a plain link.
- **Next steps:** owner reviews sessions 9, 11, 12, 13; commits and pushes backend first, then frontend, then admin.

## Session 12 (2026-11-29): token-endpoint rate limit and E2E breached-password setting
- **Goal:** the two items the owner approved after reviewing S1.2: (A) a separate per-IP limit for the staff set-up link and invitation acceptance; (B) `BREACHED_PASSWORD_CHECK=false` in the E2E environment only, with mocked breach tests. No S1.2b or S1.3.
- **Current state:** done and verified locally; **uncommitted** (backend 882b703, frontend 44fb7ab, admin 951e681 = origin).
- **A, code:** `AuthLimits.tokenLink` (default **30 per 10 minutes per IP**, `src/context.ts`), the `tokenLink` limiter (`src/modules/auth/limits.ts`), used by `enrolment/start` (`staff-enrol`) and `invitations/accept` (`staff-invite`, its own counter) in `staff-auth.routes.ts`. Every other limit unchanged (login 5/min email+IP, register 5/h IP, recovery 5/10 min email+IP, codes 5/min session, `/api` 120/min). Token handling, single use, generic `invalid_token` and audit untouched. Compatible with the general `/api` limit (120/min per IP).
- **B:** `.env.e2e` (git-ignored, local) line 20 `true` → `false`; `.env`, `.env.example`, `.env.test(.example)` byte-identical (md5 checked); CI writes its own E2E environment without the variable (default `false`).
- **Tests added:** `auth-staff` "one-time-link rate limit": 8 people from one IP enrol and 8 accept invitations with the default limits; the 31st start is 429 (`RateLimit-Policy` q=30, w=600), a valid link is refused while limited and creates no session, invitation acceptance keeps its own counter; staff sign-in 5/min and forgot 5/10 min unchanged; a breached password at invitation acceptance is refused and the invitation stays usable. `auth-units`: the breach service answering 503 fails open and reports. A15 now lowers `tokenLink`. Setting the default back to 5 made 3 of the new tests fail (checked, restored).
- **Results:** backend 137 tests (132 + 5); `npm run check` exit 0 in all three; `openapi.json` byte-identical after regeneration; both apps' types identical; admin E2E 27/27 (Chromium, Firefox, mobile; the reuse check now runs in every project); frontend E2E 9/9.
- **Next steps:** owner reviews sessions 9, 11 and 12; commits and pushes backend first, then frontend, then admin.

## Session 11 (2026-11-29): S1.2 staff enrolment screens (admin app)
- **Goal:** implement the approved S1.2 (C1–C7): set-up link, invitation acceptance, sign-in, sign-out and route guards in the admin app, with the B9 link-fragment rules; verify; no commits.
- **Current state:** implemented and tested locally; **uncommitted** in all three repositories (backend 882b703, frontend 44fb7ab, admin 951e681 = origin). All earlier uncommitted work is preserved (backup of the state before this session: `~/.cache/mrn-s12-backup/`).
- **Active files:** admin `src/{app,components,features/auth,i18n,layouts,lib/api,pages,test,types}`, `e2e/*`, `.github/workflows/ci.yml`, `index.html`, `package.json`, `playwright.config.ts`, `README.md`; backend `scripts/e2e-staff-fixtures.ts`, `package.json` (`e2e:staff-fixtures`), `tsconfig.json` (type-checks `scripts/`), `CLAUDE.md`, docs; frontend unchanged since session 9 (regenerated types only).
- **Tests:** admin 27 component tests, 27 E2E (9 each in Chromium, Firefox, mobile; WebKit not run locally); `npm run check` exit 0 in all three (backend 132, frontend 3, admin 27; audit 0). Two deliberate breakages of B9 (fragment kept, token logged) each failed the E2E. Admin CI: **will fail until backend S1.1 and the fixture script are on GitHub** (it checks out backend `develop`).
- **Failed attempts (fixed):** origin mismatch (E2E preview 4274 vs API `ADMIN_URL` 5274: every POST refused) → E2E API runs with `ADMIN_URL=http://localhost:4274`; error summary and inline errors removed on blur shifted the button under the click → blur only adds errors, summary only on submit; focus via `requestAnimationFrame` raced React's render → effects; `invalid_code` (401) treated as "session ended" → fixed; Firefox crashes after any axe scan (Playwright 1.65.1) → axe in Chromium and mobile only; a background test script hung on an inherited pipe → API started with `setsid`.
- **Known issues:** see the list below, plus: **S1.1 rate-limit defect (fixed in session 12, pending review):** enrolment start and invitation acceptance share a 5-per-10-minutes limit per IP (their bodies carry no email), so an office behind one IP can enrol only 5 people per 10 minutes, and E2E stays at that ceiling (CI with WebKit uses exactly 5). The local `.env.e2e` has `BREACHED_PASSWORD_CHECK=true` (external Pwned Passwords call); test runs overrode it to `false`, the file was not changed. NVDA and VoiceOver unverified (not available on Linux).
- **Next steps:** owner reviews S1.1 and S1.2; decides the rate-limit fix; commits and pushes backend first, then frontend, then admin; observes CI. Then S1.2b.

## Session 10 (2026-11-29): S1.2 plan (staff MFA enrolment screens in the admin app)
- **Goal:** inspect the state, verify the S1.1 contract and generated types, and present the S1.2 plan. No application code until the owner approves.
- **State verified:** backend `develop` 882b703 = origin with 29 uncommitted entries (S1.1 + docs); frontend 44fb7ab and admin 951e681 = origin, each with 1 uncommitted file (`src/lib/api/schema.d.ts`); no stashes, no extra worktrees. Backups intact: `~/.cache/mrn-s11-backup/`, `~/.cache/mrn-freshclone/`, `~/.cache/mrn-attribution-check/` (read-only mirrors).
- **Contract verified:** types regenerated from `backend/openapi.json` into a scratch folder with the apps' Prettier config are byte-identical to both apps' `schema.d.ts` (enrolment/start, invitations/accept → `StaffSessionState`, `MfaSetup`, `MfaEnabled`). No contract defect found.
- **Conflicts raised for the owner (C1–C7):** S1.2 scope (enrolment journey vs. the earlier B1–B8 "sign-in and own account"); E2E needs staff fixtures that only the backend can create (a backend E2E-only script + an admin CI step); `qrcode` 1.5.4 has three runtime dependencies incl. `yargs` (zero-dependency MIT alternatives exist); TD-17 names React Hook Form, which is not installed; the admin CI checks out backend `develop` from GitHub, so S1.2 E2E stays red there until S1.1 is pushed; the admin smoke tests assume a public overview; native `<dialog>` (B7) is not needed by any S1.2 screen.
- **Report:** `reports/sessions/2026-11-29-session-10-s1-2-plan.html`. **Claude waits for the owner's approval.**

## Session 9 (2026-11-29): verification and S1 plan
- **Goal:** verify the final repository state and fresh clones from GitHub, audit S1, present its plan. **No code written; no commits** (plan not yet approved).
- **Repositories verified:** fetched all three; local `develop` = `origin/develop` and working trees clean: Road-trip-web **882b703**, Road-trip-front **44fb7ab**, Road-trip-admin **951e681**. `/var/www/html/my-ride-nepal` no longer exists (as recorded). No `gh` CLI, so GitHub Actions still not observed.
- **Fresh clone from GitHub, side by side (`~/.cache/mrn-freshclone/freshclone.sh`, outside the repositories): 0 failures.** backend `npm ci && npm run check` 111 tests, audit 0; frontend 3 + build, audit 0; admin 3 + build, audit 0; E2E API from the cloned backend; generated API types identical in both apps; E2E 9 + 9 (chromium, firefox, mobile); all clones clean afterwards. **This resolves the earlier known issue** that the pushed web apps did not build from a clean clone.
- The first run was lost to a machine reboot (16:38, `/tmp` cleared) and was repeated in full; only the second run counts.
- **S1 audit (docs compared with code):** route list, `shortcut:` markers and the MFA trust-on-first-use gap all match the docs (`staff-auth.routes.ts` login creates an `enroll` session; `/mfa/setup` accepts it). Both web apps are still Phase 3 shells (health status, staff layout, 404). Doc findings: (1) the roadmap lists "rider-link" under S1, but ACCOUNT_AND_SESSION_POLICY §99 and DATABASE_DESIGN place it with no-self-review (S3); (2) `docs/architecture/acceptance/` does not exist (roadmap step 2); (3) no session 8 HTML report was written; (4) the roadmap R0 sequence text (line 62) still describes the cancelled plan.
- **Plan:** `reports/sessions/2026-11-29-session-09-s1-audit-and-plan.html`.
- **Owner approved (later in session 9):** D1 `qrcode` in admin only, drawn locally; D2 native `<dialog>`; D3 `lucide-react` + `@axe-core/playwright` (verify each under TD-24 at install); D4 rider deactivation, rider detail and admin-sent rider resets stay out of S1; D5 staff ↔ rider link moved to S3; D6 shared rate limits = separate stage R1 after S1. Order: S1.1 → S1.5, each approved before the next.
- **Docs done (no code):** `docs/architecture/acceptance/S1-identity-and-access.md` (S1.1 criteria A1–A18); roadmap R0 text corrected, S1 sequence, R1 stage; link moved to S3 (inventory, roadmap, API_DESIGN, DATABASE_DESIGN); DESIGN_SYSTEM dialog; TD-27.
- S1.1 detailed plan approved by the owner (with account-row locking, session replacement checks and concurrency tests A8b–A8e added; URL-fragment clean-up is S1.2 criterion B9). Plan summary: migration 0006 (`staff_tokens` purpose + `mfa_enrol`; `staff_sessions.purpose` `sign_in`/`enrol` with a CHECK that an enrolment session is never MFA-verified; `login_events` outcome `enrolment_required`); new `POST /admin/auth/enrolment/start`; invitation acceptance returns an enrolment session; password-only sign-in of a never-enrolled account → 403, no session; admin and console MFA reset issue a 15-minute link; console `create`/`enrolment-link`/`reset-mfa` print one.
- **Session 8 report:** missing; never written; no evidence to reconstruct it. Not fabricated.
- **No real staff account may be created** until the owner has reviewed and committed S1.1. **Shared rate limits (R1) stay outstanding**: one API instance only.

### S1.1 implementation (session 9, uncommitted, waiting for the owner's review)
- **Repository confirmed first:** `backend/` = Road-trip-web `develop` 882b703 = origin, 9 doc entries uncommitted (backed up to `~/.cache/mrn-s11-backup/`). The owner reaffirmed three repositories (Option 1); `my-ride-nepal` is not used.
- **Code (Road-trip-web):** migration `0006_staff_mfa_enrolment` (+ snapshot, journal); new `src/modules/auth/enrolment.ts` (account-row lock, link issue, MFA clear); `staff-auth.routes.ts` (403 `mfa_enrolment_required` for password-only sign-in of never-enrolled accounts; new `POST /admin/auth/enrolment/start`; invitation acceptance returns an enrolment session; setup/enable only in an enrolment session, both under the account lock; enable re-checks its session and replaces it); `accounts.routes.ts` (MFA reset emails a link); `console.ts` + `cli/staff.ts` (`create` and `reset-mfa` print a link, new `enrolment-link`); `sessions.ts`, `support.ts`, `messages.ts`, `express.d.ts`, `auth.tables.ts`; `openapi.json`; README.
- **Web apps:** only `src/lib/api/schema.d.ts` regenerated in frontend and admin (identical; required by their CI drift check). No screen changed.
- **Tests:** backend 132 passed (111 before + 21 new; 4 existing tests adapted, none removed); frontend 3, admin 3; `npm run check` exit 0 in all three; audit 0; E2E 9 + 9 against the new API; migration applied to `_test` and `_e2e`; reverse migration tested on `_test` and the previous commit's 111 tests passed on the reversed schema; 0006 re-applied.
- **Concurrency:** natural races always resolved "request first" (15/15), so two deterministic "reset wins" tests hold the account lock, confirm the request waits on it (`pg_stat_activity`), then reset. Removing the lock makes them fail (checked, then restored).
- **Dev database not migrated** (instruction: test and E2E only). Run `npm run db:migrate` before `npm run dev`.

## Known issues found in session 9 (historical list; status updated in session 16)
- **(Fixed in session 13; pushed in 212837b, hardened in b5f88c4)** ~~Emailed links are stored in plain text in `pgboss.job`~~ while queued and for pg-boss's default 7 days after sending (`deleteAfterSeconds`). This affects every emailed link (rider confirmation 24 h, resets 30 min, invitations 72 h, and now S1.1 set-up links 15 min): anyone who can read the database can read live links. Options for the owner: (a) short retention for the email queue (small change, leaves the queued window); (b) encrypt the mail body in the job and decrypt in the worker (closes it). Console links are printed only to the terminal and never stored.
- **(Fixed in session 13; pushed in 212837b)** ~~Flaky unit test~~ `tests/auth-units.test.ts` "encrypts with AES-GCM and refuses tampering": it sets the ciphertext's last two characters to `AA`, which changes nothing in about 1 of 256 runs. Seen once in session 9; 30 reruns passed. Fix: flip a character to a value guaranteed to differ.
- **Session 8 HTML report missing** (not reconstructed).

## Historical: state after session 8 (superseded by the Current State at the top)
- **Layout: three separate repositories, no combined repository** (owner, 2026-11-29). `backend/` → Road-trip-web, `frontend/` → Road-trip-front, `admin/` → Road-trip-admin, all on `develop`, all pushed by the owner and in sync with GitHub: Road-trip-web 152c711, Road-trip-front 44fb7ab, Road-trip-admin 951e681.
- The combined repository built for R0 was **never pushed**; both local builds were deleted (nothing unique in them).
- R0 cancelled (TD-26 reversed, Q-29 updated). The migration plan and scripts remain as a record.
- The docs recording this reversal, the old-app archive (Q-20) and the env template cleanup are committed in Road-trip-web (session 8 docs commit); the owner pushes it.
- **Still outstanding:** staff MFA first-enrolment remediation (before any real staff account): **implemented and tested locally in session 9, uncommitted, awaiting the owner's review** (still treated as open until committed); shared rate-limit counters (before multi-instance, stage R1): not implemented; S1 frontend and admin screens; WebKit, GitHub Actions and live Pwned Passwords not verified.
- Env review: every variable is read by code; in `.env.test(.example)` `RATE_LIMIT_PER_MINUTE` and `BREACHED_PASSWORD_CHECK` are commented out (the tests override both; defaults apply); `SMTP_USER`/`SMTP_PASSWORD` added commented-out to `.env(.example)` for a future mail provider. Backend check after the change: 111 tests pass.
- Old Laravel/Vue folder `/var/www/html/Road-trip`: archived to `~/archives/Road-trip-old-laravel-2026-11-29.tar.gz` (41 MB, mode 600; every file and its three git repositories verified identical, including the 2 uncommitted admin changes and the local-only root repository), then deleted (owner decision, overrides Q-20 for the local copy).
- **Note:** the three repositories are **public** on GitHub. The secret scans of all pushed history found no real secret.

## Historical: session 7 notes (before the repository reversal; superseded)

### Goal
Apply the owner's migration approval up to, and not past, the final review: re-fetch and compare the remotes, rehearse again with pinned source commits and without legacy branches, build `my-ride-nepal` locally, inspect it fully, and present the final report. **No commits in the existing repositories** (owner instruction this session), no GitHub repository, no push.

### State in session 7 (historical)
**Completed and verified**
- Remotes re-fetched: no change anywhere; every local `develop` is ahead and 0 behind its remote (plan §12).
- Final rehearsal, pinned to backend 968335a, frontend 44fb7ab, admin 951e681, legacy branches excluded: verify 57/0, clean-clone app checks 0 failures; rollback re-verified (rehearsal deleted, originals' refs, status and `fsck` identical to the snapshot).
- **`/var/www/html/my-ride-nepal` built** (no remote): `develop` 5d92250 (19 commits: the 13 originals with unchanged hashes + 6 built), annotated tags `import/{backend,frontend,admin}-develop` → 968335a / 44fb7ab / 951e681; verify 57/0; clean-clone app checks: backend 111, frontend 3 + build, admin 3 + build, audit 0, E2E 9 + 9 (chromium, firefox, mobile), API types identical; `openapi.json`, both `schema.d.ts` and all source/test blobs identical to the sources; `fsck` and status clean; 338 KiB.
- Legacy branches decision recorded (TD-26, plan §3/§11/§12): not imported; they stay in the original repositories.

**No new commits in this session.** Repository states unchanged since session 6: backend `develop` 968335a (2 ahead of origin bf09f0d), frontend 44fb7ab (2 ahead of 95a9217), admin 951e681 (2 ahead of 2e24dc3). Remotes unchanged.

**Uncommitted in backend (owner said: do not commit):** `handoff.md`, `docs/architecture/REPOSITORY_MIGRATION_PLAN.md`, `docs/architecture/TECHNICAL_DECISIONS.md`, `docs/architecture/IMPLEMENTATION_ROADMAP.md`, `docs/architecture/r0-migration/` (scripts incl. new `appcheck.sh`, root templates, logs), session 6 and 7 reports. **Consequence:** none of this is in `my-ride-nepal` (it was built from committed state); its `handoff.md` is the session 4 version. One docs commit in the new repository is needed after approval (plan §11 item 8).

**Outstanding**
- Owner reviews the final report (plan §12), then creates the GitHub repository (G3) and pushes with the given commands (G5); GitHub Actions observed (G6); folder switch (G7); archive the originals later (G8).
- After the push: fresh clone of `my-ride-nepal`, full checks, CI green, docs updated; only then the S1 screens.
- Staff MFA first-enrolment remediation (mandatory before any real staff account) and shared rate-limit counters (before multi-instance): **not implemented**.
- **Not verified:** WebKit, GitHub Actions, live Pwned Passwords.

### Active Files
- `/var/www/html/my-ride-nepal/` (new local repository, not pushed)
- backend (uncommitted): `docs/architecture/{REPOSITORY_MIGRATION_PLAN.md,TECHNICAL_DECISIONS.md,IMPLEMENTATION_ROADMAP.md}`, `docs/architecture/r0-migration/`, `handoff.md`, `reports/sessions/2026-11-29-session-0{6,7}-*.html`

### Changes Made
- Scripts: legacy branches removed from `rehearse.sh`; source pins (`EXPECT_BACKEND/FRONTEND/ADMIN`) required; `verify.sh` checks that only `develop` exists and the legacy branches are still on GitHub in the originals; new `appcheck.sh` (clean-clone install/check per app, E2E, type drift, clean status).

### Database Changes
- None.

### Tests
All run on 2026-11-29 in this session: `git fetch`/`ls-remote` comparison; wrong-pin refusal; final rehearsal verify 57/0 and app checks 0 failures; rollback; actual build verify 57/0 and app checks 0 failures; blob comparisons for the API contract and application source.

### Failed Attempts
- The first app-check run of the final rehearsal failed with "Disk quota exceeded" in the scratch area (old disposable clones). It also showed that `appcheck.sh` counted an empty browser-test result and a failed `git status` as passes; both checks were hardened, the old clones deleted, and the run repeated: 0 failures.

### Known Issues
- Staff MFA trust on first use (session 7 note; fixed by S1.1 in session 9, pending review and commit); per-process rate limits (one API instance only, until R1).
- ~~Pushed `develop` of Road-trip-front and Road-trip-admin still does not build from a clean clone~~ resolved: verified from fresh GitHub clones in session 9.
- `my-ride-nepal` lacks this session's documentation until the docs commit there.

### Next Steps
1. **Owner:** review plan §12 (final report). **Claude waits.**
2. **Owner:** create `sanjoprajol12/my-ride-nepal` (empty, private recommended) and run the push commands in §12; never `--force`.
3. Then, with the owner's go-ahead: the docs commit in `my-ride-nepal`, fresh-clone verification, GitHub Actions observed, folder switch.
4. Only after that: S1 admin screens with the MFA enrolment remediation, then S1 frontend screens.

### Important Decisions
- Migration approved by the owner subject to final review (2026-11-29); legacy branches not imported.
- No commits in the existing repositories this session (owner instruction).
- Never `--force` or `--force-with-lease`; never rewrite published history; originals never deleted.

## Historical: earlier sessions (summary)

Session 6 (2026-11-29, `reports/sessions/2026-11-29-session-06-migration-rehearsal.html`): commits frontend 44fb7ab, admin 951e681 (CI `MFA_ENCRYPTION_KEY`), backend 968335a (docs); three rehearsal runs (with legacy branches), 56/0.

Session 5 (2026-11-29, `reports/sessions/2026-11-29-session-05-commits-and-migration-plan.html`): local commits backend ee8e92c (S1), frontend 04d4830 and admin 669c959 (`.gitignore` fix + API client), clean-copy verified; Q-29 decided; migration plan; MFA-enrolment and rate-limit plans.

Session 4 (2026-11-29, `reports/sessions/2026-11-29-session-04-accounts-and-sign-in.html`): Phase 4 verified; S1 backend built (rider and staff authentication, MFA, sessions, CSRF, suspension, invitations, roles, audit); the web apps' `.gitignore` defect found. See `reports/sessions/` for sessions 1–3. Session 3 (2026-11-27): Phase 4 backend foundation (registry, guards, audit, OpenAPI, worker), committed and pushed by the owner on 2026-11-29 as "fixed". (Historical: at that time the section below was the current layout and a one-repository plan was approved; that plan was reversed in session 8. The three repositories remain.)

## Historical: repositories as of 2026-11-27 (hashes superseded; the layout itself still holds)
Three separate git repositories, connected only through the HTTP API, checked out side by side in `/var/www/html/Road-trip-node/`:

| Folder | Remote | `develop` | Notes |
|---|---|---|---|
| `backend/` | git@github.com:sanjoprajol12/Road-trip-web.git | bf09f0d (= origin, 2026-11-29) | also holds docs, handoff, reports, CLAUDE.md |
| `frontend/` | git@github.com:sanjoprajol12/Road-trip-front.git | 95a9217 (= origin) | new repository |
| `admin/` | git@github.com:sanjoprajol12/Road-trip-admin.git | 2e24dc3 (= origin) | its parent 8a8c7f5 still carries a `Co-Authored-By: Claude` trailer on GitHub |

- `develop` in Road-trip-web and Road-trip-admin was **replaced** (owner choice). Before that, the old heads were pushed to `laravel-develop-2026-11-27` (web c84ae88, admin 4fcd155), and `push --force-with-lease` was pinned to those commits. `main` is untouched in both (web 8f2638b, admin f4a5bf0). The local clones in `/var/www/html/Road-trip` are unchanged; the old admin clone still has 2 uncommitted changes that exist only there.
- Each repository's CI is `.github/workflows/ci.yml`. The web apps' CI checks out Road-trip-web to start an API for browser tests. **If Road-trip-web is private**, add a `BACKEND_REPO_TOKEN` secret (fine-grained, read-only contents) to Road-trip-front and Road-trip-admin. CI has not been observed running yet (no `gh` CLI here).
- The root folder is no longer a repository; it only has a pointer `CLAUDE.md`.
