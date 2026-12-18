# Rate Limits: Single-Instance Limitation and Shared-Storage Plan

Status: **implemented** (R1, owner commit 50782de; re-verified 2026-12-07, session 26): migration `0007_shared_rate_limits` (unlogged `rate_limit_hits`), `PostgresRateLimitStore` behind the API and auth limiters, worker clean-up. Tests 1–4 of §3 are explicit in `tests/rate-limit.test.ts`; test 5 holds because the whole backend suite (196/196 on 2026-12-07) runs against the shared store. Multi-instance deployment still needs the owner's review and a load check; history below. **Owner requirement (2026-11-29):** shared PostgreSQL counters are implemented and the five tests in §3 pass before any multi-instance deployment.

## 1. What is true today

- Every limit (the general `/api` limit and the per-route sign-in, sign-up, recovery and code limits in `src/modules/auth/limits.ts`) uses `express-rate-limit`'s in-memory store. Counters live in **one Node process** and reset when it restarts.
- This is correct for **exactly one API instance**. With two instances each keeps its own counters, so every limit is effectively multiplied by the number of instances (for example, 10 sign-in guesses a minute instead of 5 with two instances), and a restart clears an attacker's count.
- Both places are marked in the code with `shortcut:` comments (TD-19). The deployment shape (SYSTEM_ARCHITECTURE §8) states one instance until this plan is done.

Rider and staff reset submissions have separate IP counters (30 per 10 minutes each). Recovery email requests retain their email-and-IP counters. A rate-limited reset never consumes the submitted token.

## 2. Plan: counters in PostgreSQL (no Redis, TD-13 and TD-19)

| Element | Design |
|---|---|
| Table | `rate_limit_hits (key text, window_start timestamptz, hits integer not null, primary key (key, window_start))`, **UNLOGGED** (fast; losing counters in a database crash is acceptable). Created by a migration with the owner role; DML for `mrn_app` through the default privileges |
| Increment | one statement: `insert … on conflict (key, window_start) do update set hits = rate_limit_hits.hits + 1 returning hits`, with the window start computed in SQL (fixed windows, the same semantics as today) |
| Store | a class implementing `express-rate-limit`'s `Store` interface (`increment`, `decrement`, `resetKey`), about 60 lines, used by both the general and per-route limiters. No new package; if a maintained PostgreSQL store package exists at that time, it is verified under TD-24 first and compared |
| Keys | unchanged (IP, email + IP, session), prefixed with the limiter name; emails are lower-cased; nothing else personal is stored, and rows expire with their window |
| Clean-up | a pg-boss schedule in the worker deletes windows older than the longest window (1 hour) every 10 minutes |
| Failure mode | if the database is unreachable, the request fails like any other request that needs the database (the API cannot serve without it anyway); no silent fail-open |
| Cost | one indexed upsert per limited request; measured with the API p95 budget (X9) before switching |

## 3. Tests before it counts as done

1. Two app instances in one test, sharing the database store: their combined requests hit the limit at the configured count, not twice it.
2. A window rolls over and the count starts again.
3. The per-route keys stay separate (another email from the same IP still gets its own attempts), as today.
4. The clean-up job removes old windows and nothing current.
5. The existing rate-limit tests pass unchanged against the new store.

## 4. When

Before the API runs as more than one instance anywhere (production scaling, blue-green deploys that overlap two instances, or a second host). Until then, the deployment checklist (Phase 8) states "one API instance" as a hard requirement.
