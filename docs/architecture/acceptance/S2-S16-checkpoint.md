# Local acceptance checkpoint · 17 December 2026

PASS applies to the specific checks below. No stage has received owner acceptance through this report. The API evidence comes from tests/auth-staff.test.ts unless specified. Applications share HTTP contracts only.

| Stage | Check and evidence | Outstanding |
|---|---|---|
| S1, R1, S14 | PASS for rider sessions and staff sign-in with recovery codes in browser tests. tests/rate-limit.test.ts exercises PostgreSQL counters across two app instances. | Production rollout and additional MFA options remain unverified. |
| S2 | PASS for maintenance, read-only preview, reopening, cache invalidation, image conversion and deletion protection. See admin/e2e/settings.spec.ts and API tests. | Production media provider, registration switch browser coverage. SMTP deferred. |
| S3 | PASS for independent reviews, private evidence and racing decisions. | Broader claim lifecycle browser tests. Identity checks require a policy decision. |
| S4 | PASS for publishing a sourced destination, discovery and detail via admin/e2e/destinations.spec.ts. | Gallery, complete geography and map provider. |
| S5 | PASS for a route with recorded geometry and services in the API. | Editing and retiring linked records, broader track import testing. |
| S6–S7 | PASS for road reports, inbox isolation and dated service observation review. | Flags on other content, sanctions and additional delivery channels. |
| S8, MRN-17 | PASS for moderated suggestions and private saves. frontend/src/features/roads/Compare.test.tsx covers replacement at the three-item limit and missing or attributed values. Six frontend/e2e/compare.spec.ts checks passed with controlled responses. | Live-data comparison, elevation and comparable numeric cost data, place details and detours. |
| S9 | PASS for invitation consent, roles, version conflicts and private notes. | Linked stops and overnight flags implemented. MRN-20 fuel estimates and remaining budget implemented. Expense categories and checkpoint fuel gaps implemented. Exact detour distances and route refresh UX remain open. |
| S10 | PASS for concurrent joins, capacity, waitlist promotion and organizer status. | Published route selection and visibility verified locally. Event reports and broader organizer browser coverage remain open. |
| S11–S12 | PASS for independent safety review, edit invalidation, draft protection and restricted contact inbox. | Reviewed real content, checklist reuse, navigation, SEO, revisions and editorial previews. |
| S13 | PASS for private contacts, export and deletion request withdrawal. | Retention rules and destructive processing require approved policy. |
| S15 | PASS for encrypted offline plan reload, incorrect password rejection, unlock and lock via frontend/e2e/trips.spec.ts. | Recorded tracks and checkpoint services included. Additional device coverage and standalone saved places remain open. |
| S16 | BLOCKED for row analysis. See [schema review](../../database/LEGACY_MIGRATION_PLAN.md). | Obtain an authorized local snapshot and approve mapping before any import. |

## Session 31 follow-up

| ID | Verified locally | Remaining |
|---|---|---|
| MRN-16 | PASS · backend/tests/matches.test.ts, auth-staff.test.ts and frontend/e2e/compare.spec.ts. Published routes only, time and fuel constraints, difficulty, origin and surface preferences, recent report coverage and stable ties. The trip link preselects a route for explicit addition. | Saved preferences, dated restriction records, destination ranking and evaluation at scale. |
| C17 | PASS · backend/tests/auth-staff.test.ts. Three distinct flags get priority, a dangerous flag gets immediate attention, and public readers receive no counts or reporter identities. | Browser test of a multi-rider review and approval of the corroboration window. |
| MRN-34 | PASS · backend/tests/auth-staff.test.ts and admin/e2e/settings.spec.ts. Overview requires MFA and overview.view. Individual queue metrics require their matching permissions. Counts include seven-day intake. | Operations monitoring and support lifecycle. |

## Session 32 follow-up

- MRN-16 supports opt-in saved preferences and staff-listed seasons, weighted interests and route restriction exclusions. Versioned weights must sum to 100. Conflicting updates are rejected and successful changes audited. A season selection excludes routes without that tag. The tags describe editorial suitability and do not establish that a road is open.
- C1 and C8–C14 support optional narratives attached to a segment. Raw counts show distinct other riders reporting the same or different conditions within 30 days on either side of the observation. A rider reporting both can appear in both counts. Counts do not confer verified status. Riders can save private drafts and include up to 40 segments across published routes and up to three processed photos. Conditions apply to the primary segment. A saved itinerary can open a report with the route segments selected. The rider supplies dates, costs and narrative separately. Optional service notes, recommendations and tips follow the report through moderation. They do not update service listings. Stories appear on the original route. Each additional route follows its segment order. A hidden linked route or checkpoint suppresses the story and photos from public view.
- C3 also supports standalone service observations. Staff decisions require independent review and a current revision. Public data contains the observation ID, date and note. Rider IDs, review counts and reasons are private. Removal of the service ends public display.
- C17 includes dangerous and misleading flags on published services and road reports. Every open service flag enters the queue. A danger flag or three open flags gives priority. An independent moderator can keep the note published, request correction or reject it. Decisions close open flags and notify the author and reporters. A correction hides the note pending review. A reporter may raise a new concern after resolution.
- MRN-34 includes pending and flagged service observations, current and prior seven-day intake and the total number of published experiences. No external analytics service is used.

- X10 supports separate rider choices for future road and service flag outcomes. Other notices and email remain unchanged.

## Release checks

[Local release review and operations](../../RELEASE_READINESS.md) records synthetic recovery, runtime dependency auditing, remaining production blockers and the A–M evidence matrix.
