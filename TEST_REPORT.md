# Test Report — Krikbuzz Live

All results below were executed locally against a real temporary **PostgreSQL 19** cluster (`127.0.0.1:5439`), **Node.js v24.12.0**, and **Vitest v2.1.9** — no database mocks were used for integration tests.

---

## Summary

| Check | Scope | Result |
| --- | --- | --- |
| Prisma Migration Deploy | `apps/server/prisma/migrations/20261224000000_init` | **PASS** — applied cleanly to empty PostgreSQL 19 DB |
| Database Seeding | `npm run db:seed` | **PASS** — seeded 4 users (1 admin, 3 fans) & match `demo` |
| Server Typecheck | `tsc --noEmit` | **PASS** — 0 errors |
| Web Typecheck | `tsc --noEmit` | **PASS** — 0 errors |
| Server Lint | `eslint src tests prisma` | **PASS** — 0 errors, 0 warnings |
| Web Lint | `eslint src` | **PASS** — 0 errors, 0 warnings |
| Server Production Build | `prisma generate && tsc -p tsconfig.build.json` | **PASS** — clean `dist/` output |
| Web Production Build | `tsc -b && vite build` | **PASS** — built in `7.09s` (`dist/assets/index-DakcVgBG.js`, `204.18 kB` gzip `61.15 kB`) |
| Server Unit Tests | `tests/unit.test.ts` | **PASS** — 12/12 passed (`12ms`) |
| Server Integration Tests | `tests/integration.test.ts` (Real PostgreSQL 19) | **PASS** — 8/8 passed (`3711ms`) |
| Web Unit Tests | `src/lib/ballStream.test.ts` | **PASS** — 2/2 passed (`9ms`) |

**Total Automated Tests: 22 passed, 0 failed, 0 skipped.**

---

## Detailed Test Coverage

### Backend Unit Tests (`apps/server/tests/unit.test.ts` — 12 passed)
1. Overs formatting using legal balls only (`0.0`, `0.1`, `0.5`, `1.0`, `2.2`, `20.0`).
2. Run rate & required run rate calculation (including divide-by-zero safety).
3. Legal vs illegal extra type detection (`NONE`, `BYE`, `LEG_BYE` vs `WIDE`, `NO_BALL`).
4. Over & ball-in-over index computation from legal balls.
5. Innings score aggregation excluding illegal balls from overs count.
6. Realistic delivery generator producing wides, no-balls, wickets, and scoring shots.
7. Prediction bucket mapping (`0-5`, `6-10`, `11+`).
8. Prediction scoring (`10` pts exact, `3` pts adjacent, `0` pts opposite).
9. Sliding-window chat rate limiter (allows 5 in 10s, blocks 6th with `retryAfter`, isolates per user, resets after window).
10. Deterministic chat moderation (allows friendly banter, blocks profanity/leetspeak/threats/betting spam).
11. Unsupported question detection for Ask the Match (weather, winner prediction, betting odds).
12. Grounded deterministic answer accuracy & out-of-scope refusal.

### Backend Integration Tests (`apps/server/tests/integration.test.ts` — 8 passed)
1. `GET /api/health` returns exact `{"status":"ok"}` (`511ms`).
2. Auth signup (role forced to `FAN`), duplicate email `409`, wrong password `401`, RBAC enforcing `401`/`403` for non-admin `POST /api/matches/:id/simulate` and `200` for admin (`473ms`).
3. Monotonically increasing `seq` across illegal balls (wide & no-ball + runs do not advance overs), simulated server restart (fresh `MatchSimulator` instance), and new match cycle loop, plus `GET /api/matches/:id/balls?since=<seq>` ordering (`550ms`).
4. Prediction uniqueness (`409` duplicate), lock on first delivery even when it is a wide (`409`), over settlement including extras (`10` pts exact vs `3` pts adjacent), and live leaderboard ranking (`376ms`).
5. Chat persistence, AI moderation returning `HTTP 422` without persisting abuse, and rate limiting returning `HTTP 429` with `Retry-After` header on the 6th request within 10s per user (independent users unaffected).
6. Grounded Ask the Match returning exact DB-calculated score/overs/run rate and refusing unsupported questions (`373ms`).
7. WebSocket reconnect replay (`/ws?matchId=demo&since=1`) delivering missed balls `[2, 3]` in order before `replay_complete`, then streaming live ball `4` in under 1 second with zero gaps or duplicates (`301ms`).
8. **50 concurrent WebSocket clients** connecting simultaneously, completing initial replay, and all receiving live broadcast ball `seq=2` within 1 second (`696ms`).

### Frontend Unit Tests (`apps/web/src/lib/ballStream.test.ts` — 2 passed)
1. Overlapping replayed + live ball buffering, deduplication by `seq`, and strict ascending ordering.
2. Asynchronous commentary update patching without duplicating ball records.

---

## Bug Found & Fixed During Testing

- **Ask the Match regex word-boundary bug:** In `apps/server/src/ai/askMatch.ts`, the unanchored wicket pattern `/(wicket|dismiss|fall|out)/` falsely matched `"about"` inside `"Tell me a joke about space cats"`. Caught immediately by `tests/unit.test.ts` and fixed by applying strict `\b` word boundaries to intent regexes. Re-run passed 20/20 backend tests.
- **Prisma migration UTF-8 BOM:** PowerShell `Out-File -Encoding utf8` added a BOM to `migration.sql`. Stripped and saved as UTF-8 without BOM before running `prisma migrate deploy` successfully.
- **Frontend `ImportMeta.env` types:** Added `apps/web/src/vite-env.d.ts` (`/// <reference types="vite/client" />`) to resolve TypeScript typecheck and Vite production build errors.

---

## Not Verified in This Environment

- **Live cloud deployment (Vercel / Render / Railway):** Not executed because no deployment credentials/CLI sessions were provided in this environment. Exact step-by-step instructions and config files (`render.yaml`, `apps/web/vercel.json`, `Dockerfile`, `docker-compose.yml`, `.env.example`) are included and ready.
- **Live Gemini API calls:** `GEMINI_API_KEY` is not set in this environment, so runtime tests exercised the deterministic fallback path (the Gemini integration code compiled cleanly via TypeScript).
- **Docker Compose runtime:** Docker CLI is not installed on this machine, so `docker compose up --build` could not be executed locally.
- **Interactive browser visual check:** Tested via Vite production build and client unit tests; live end-to-end clicking in a browser was not performed after stopping the temporary PostgreSQL process.
