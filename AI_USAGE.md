# AI Usage & Grounding Design — Krikbuzz Live

Krikbuzz Live integrates AI in three places, each designed around **strict grounding**, **zero live-feed latency**, and **deterministic fallbacks** when `GEMINI_API_KEY` is absent or unavailable.

---

## 1. Per-Ball Grounded Commentary (`apps/server/src/ai/commentary.ts`)

- **Asynchronous execution:** `scheduleBallCommentary()` is triggered fire-and-forget *after* the delivery transaction commits and the WebSocket `ball` frame is already broadcast. Gemini latency or timeouts never delay live deliveries.
- **Strict grounding:** Only persisted facts (`overLabel`, teams, `batter`, `bowler`, `runsOffBat`, `extras`, `extraType`, `totalRuns`, `isWicket`, `wicketType`, `scoreLabel`) are passed to the prompt.
- **Timeout & fallback:** Requests timeout after `4.5s`. On missing key, error, timeout, or invalid length, `buildDeterministicCommentary()` produces an accurate one-line broadcast call from the same structured facts.
- **Persistence & live patch:** Stored in the `Commentary` table (`ballId @unique`) and broadcast as `{"type":"commentary","seq":...}` to enrich the corresponding ball card in place.

---

## 2. Chat Moderation (`apps/server/src/ai/moderation.ts`)

- **Two-stage safety pipeline:**
  1. **Deterministic filter (always runs first):** Normalizes leetspeak/punctuation obfuscation (`f.u.c.k`, `0→o`, `1→i`, etc.) and blocks profanity, slurs, threats, harassment, betting-spam scams, and repetitive character spam immediately with `HTTP 422`.
  2. **Gemini semantic check (optional):** When `GEMINI_API_KEY` is set and the deterministic check passes, Gemini checks nuanced hostility/harassment with a strict JSON contract (`{"allowed":true}` / `{"allowed":false,"reason":"..."}`) and a `3s` timeout. Friendly cricket banter is explicitly permitted.
- **Never persists blocked messages:** Rejected messages return `HTTP 422` before database insertion and before WebSocket broadcast.

---

## 3. Ask the Match (`apps/server/src/ai/askMatch.ts`)

- **Zero hallucination design:** Every statistic is computed directly from PostgreSQL (`Match`, `Innings`, `Ball`, `Prediction`) via `computeGroundedMatchStats()`:
  - Runs, wickets, legal balls, formatted overs, run rate, target, required run rate
  - Extras breakdown (wides, no-balls, byes, leg-byes)
  - Fours, sixes, dot balls
  - Specific over breakdown, last over, highest-scoring over
  - Top batters (runs, balls faced excluding wides, 4s, 6s, strike rate)
  - Top bowlers (overs, runs conceded excluding byes/leg-byes, wickets excluding run-outs, economy)
  - Recent wickets & prediction leaderboard leader
- **Out-of-scope refusal:** Questions about weather, pitch reports, injuries, betting odds, player biographies/career stats, future match winners, next-ball predictions, or unrelated trivia are immediately **refused** with `refused: true` — no numbers are ever invented.
- **Gemini grounding wrapper:** When enabled and the question is in scope, Gemini receives *only* the verified JSON statistics object with instructions never to extrapolate or invent numbers; any failure falls back to `buildDeterministicAnswer()`.

---

## Configuration

```env
GEMINI_API_KEY=your-key-here   # Optional; leave empty for deterministic mode
GEMINI_MODEL=gemini-2.0-flash
```
