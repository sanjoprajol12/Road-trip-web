# Local college demonstration

How to run My Ride Nepal on one machine for the college demonstration. Local only: none of this is for a server.

## What is real and what is a preview

| Part | Real (API and database) | Preview (labelled fixtures, read-only) |
|---|---|---|
| Public site | Sign-up, sign-in, account, profile, devices, activity, public rider profiles | `/demo`: explore, destination and route pages, recommendations, compare, along my route, experiences, report form, events, preparation and safety, My Rides and the trip planner, status and presenter notes |
| Staff portal | Sign-in with two-step verification, staff, riders, roles, audit log, **settings** (general and rider registration) | **Product preview** section: destinations and routes (with a GPX import check), moderation queue, recommendation rules, events |

Every preview screen says "Demonstration data". Place names are real; every figure, report, rider, organiser and service is illustrative. No preview action writes anything.

## Start

1. Database: PostgreSQL on 127.0.0.1:5442 (already running on the development machine). Apply new migrations once: `cd backend && npm run db:migrate`.
2. API: in `backend/.env` set `RIDER_EMAIL_VERIFICATION_MODE=local-demo`, then `npm run dev` (port 4000). The log warns that rider email confirmation is waived.
3. Public site: `cd frontend && npm run dev:demo` (port 5273). Open http://localhost:5273/demo.
4. Staff portal: `cd admin && npm run dev:demo` (port 5274). Sign in with a development staff account (password and authenticator code); the **Product preview** section appears under the main navigation.

Only one dev server per app can run at a time: stop the normal `npm run dev` first.

## Email confirmation in the demo

SMTP is **blocked** (the development mail server does not deliver; ISSUE-002 stays open). With `RIDER_EMAIL_VERIFICATION_MODE=local-demo`:

- a new rider can sign in and write at once; the account stays unconfirmed (`verified_at` is never set) and the site says so;
- no confirmation link is created or sent, and no token is ever shown on screen or in logs;
- staff two-step verification, permissions, CSRF, rate limits, suspension and validation are unchanged;
- the API refuses to start in this mode when `NODE_ENV=production` or when `APP_URL`/`ADMIN_URL` is not a loopback address.

After the demonstration set it back to `required` (the default). Accounts created during the demo are unconfirmed again and must confirm by email before writing.

## Builds

`npm run build` never contains the preview: the preview entry is swapped for an empty stand-in, and `npm run check` runs `scripts/verify-no-demo.mjs` on every build. A preview build exists only with `VITE_DEMO_PREVIEW=true`.

## Suggested walk-through

The public site's `/demo/status` page lists what is real, what is a preview, and presenter notes in order. In short: home → find my next ride (explain the reasons and the exclusions that are never relaxed) → destination → route (dated reports, conflicting and flagged ones) → along my route → trip planner (budget and fuel) → preparation → sign up a rider (real) → staff portal sign-in with two-step verification (real) → settings change, visible on the public `/api/v1/site` (real) → product preview screens.
