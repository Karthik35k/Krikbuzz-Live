# Architecture — Krikbuzz Live

## High-Level System Diagram

```mermaid
flowchart LR
    subgraph Client["Frontend (Vercel / React + Vite)"]
        UI["Scoreboard / Feed / Predict / Chat / Ask AI"]
        Hook["useMatchStream Hook\n(Buffer + Dedup + Backoff)"]
    end

    subgraph Backend["Persistent Backend (Render / Railway)"]
        API["Express REST API\n(Zod + JWT + RBAC)"]
        Sim["Match Simulator\n(Serialized Queue, 2.5s tick)"]
        WS["Native WebSocket Hub\n(/ws?matchId&since)"]
        AI["AI Layer\n(Commentary, Moderation, Ask AI)"]
        RL["Sliding-Window Rate Limiter\n(5 msgs / 10s / user)"]
    end

    subgraph Data["Persistence & External"]
        PG[("PostgreSQL\n(Prisma ORM)")]
        Gem["Gemini API\n(Optional, Timeout + Fallback)"]
    end

    UI -->|HTTPS REST| API
    Hook <-->|WSS /ws?matchId&since| WS
    API --> PG
    API --> RL
    API --> AI
    Sim -->|Atomic Prisma Tx| PG
    Sim -->|Immediate Broadcast| WS
    Sim -->|Async Fire-and-Forget| AI
    AI -->|Grounded Context| Gem
    AI -->|Persist Commentary| PG
    AI -->|Broadcast Commentary| WS
    WS -->|Replay seq > since| PG
```

---

## Database Schema (Entity-Relationship)

```mermaid
erDiagram
    User ||--o{ Prediction : submits
    User ||--o{ ChatMessage : posts
    Match ||--o{ Innings : contains
    Match ||--o{ Ball : records
    Match ||--o{ Prediction : tracks
    Match ||--o{ ChatMessage : hosts
    Match ||--o{ Commentary : summarizes
    Innings ||--o{ Ball : groups
    Ball ||--o| Commentary : has

    User {
        string id PK
        string email UK
        string passwordHash
        string name
        enum role "FAN | ADMIN"
    }
    Match {
        string id PK "e.g. demo"
        string title
        int totalOvers
        int cycle
        int currentInnings
        int lastSeq
        enum status
        boolean simulatorPaused
    }
    Innings {
        string id PK
        string matchId FK
        int inningsNumber "unique per match"
        int displayInnings "1 or 2"
        int cycle
        int runs
        int wickets
        int legalBalls
        int extras
        int target
    }
    Ball {
        string id PK
        string matchId FK
        string inningsId FK
        int innings
        int over
        int ballInOver
        int seq "unique(matchId, seq)"
        boolean legalBall
        int runsOffBat
        int extras
        enum extraType
        int totalRuns
        boolean isWicket
    }
    Prediction {
        string id PK
        string userId FK
        string matchId FK
        int innings
        int over "unique(userId, matchId, innings, over)"
        string bucket "0-5 | 6-10 | 11+"
        int points
        int actualRuns
        string actualBucket
        enum status
    }
    ChatMessage {
        string id PK
        string matchId FK
        string userId FK
        string text
        boolean moderated
    }
    Commentary {
        string id PK
        string matchId FK
        string ballId FK UK
        int seq
        string text
        string provider
    }
```

### Critical Integrity Constraints
- `Ball`: `@@unique([matchId, seq])` guarantees strictly ordered, duplicate-free sequence numbers across restarts and match loops.
- `Prediction`: `@@unique([userId, matchId, innings, over])` guarantees exactly one prediction per fan per over.
- `Innings`: `@@unique([matchId, inningsNumber])` prevents duplicate innings rows while allowing infinite match cycles (Cycle 1 uses `inningsNumber` 1–2, Cycle 2 uses 3–4, keeping `displayInnings` as 1 or 2 for clean UI display and zero prediction uniqueness collisions).
- `Commentary`: `ballId @unique` ensures idempotent asynchronous commentary persistence.

---

## Monotonic Sequence & Restart-Safe Simulator

1. **Serialized write queue** (`MatchSimulator.queues`): prevents concurrent ticks or admin manual triggers from racing on the same match.
2. **Database-derived `nextSeq`**: inside every Prisma transaction, `nextSeq = MAX(seq for matchId) + 1` is computed from PostgreSQL (never purely from process memory).
3. **Illegal ball handling**: `WIDE` and `NO_BALL` set `legalBall = false`, increment `runs` and `extras`, and **never** increment `legalBalls` or advance `overs`.
4. **Over & match transitions**:
   - After 6 legal balls (or 10 wickets / target chased), the over closes and all `PENDING` predictions for `(matchId, innings, over)` are settled atomically inside the same transaction.
   - When the 2nd innings completes, the simulator automatically opens a new match `cycle` with fresh `Innings` rows while keeping `seq` strictly increasing forever.

---

## Race-Free WebSocket Replay Algorithm

A classic real-time bug occurs when a client reconnects with `since=N`: if a live ball `N+2` is broadcast while the server is still querying PostgreSQL for missed balls `[N+1]`, the client either drops `N+2` or renders `[N+2, N+1]` out of order.

### Server-Side (`apps/server/src/ws/hub.ts`)
1. Immediately register the new socket in the match room with `replaying = true`, `maxSentSeq = since`, and `buffer = []` **before** awaiting any database query.
2. While `replaying === true`, every live broadcast targeting the room appends into `client.buffer` instead of sending directly to the socket.
3. Query PostgreSQL for all persisted balls where `seq > since` ordered by `seq ASC`.
4. Send `connected`, then send each missed ball with `replayed: true`, updating `maxSentSeq = Math.max(maxSentSeq, ball.seq)`.
5. Drain `client.buffer` in FIFO order:
   - Drop any buffered `ball` event with `seq <= maxSentSeq` (deduplication).
   - Send remaining events and advance `maxSentSeq`.
6. Set `replaying = false` and emit `replay_complete`. All subsequent events stream directly.

### Client-Side (`apps/web/src/hooks/useMatchStream.ts` + `ballStream.ts`)
1. Tracks `lastSeqRef` and `seenSeqs: Set<number>`.
2. On disconnect, schedules reconnect with exponential backoff + jitter and passes `?matchId=<id>&since=<lastSeq>`.
3. Buffers non-replayed live events until `replay_complete`, then merges with `mergeBalls()` which deduplicates by `seq` and sorts ascending.
4. Supports asynchronous `commentary` patch events keyed by `seq` so commentary enriches existing ball cards without duplicating rows.

---

## Prediction Locking & Scoring

- **Lock rule**: Before inserting a prediction, the backend checks whether **any** `Ball` row already exists for `(matchId, innings, over)` (including wides and no-balls). If so, returns `HTTP 409`.
- **Settlement**: When an over completes (6 legal balls or innings ends), total runs = `SUM(totalRuns)` including all extras.
  - Buckets: `"0-5"` (0–5), `"6-10"` (6–10), `"11+"` (≥11).
  - Exact bucket: **10 points**
  - Adjacent bucket: **3 points** (`"0-5"` ↔ `"6-10"` or `"6-10"` ↔ `"11+"`)
  - Non-adjacent (`"0-5"` ↔ `"11+"`): **0 points**
- Updated leaderboard is broadcast immediately to every connected match client.

---

## Scaling to 100,000 Concurrent Fans

For this assessment, a single Node.js process cleanly supports 50–1,000+ concurrent WebSockets. To scale to **100,000 concurrent fans**:

1. **Decouple Simulator Worker**: Run the match simulator as a dedicated singleton worker (protected with a PostgreSQL advisory lock or leader election) writing to PostgreSQL and publishing events to **Redis Pub/Sub** (or Kafka/NATS).
2. **Horizontally Scaled WS Gateways**: Run 20–50 stateless WebSocket gateway pods behind an L7 load balancer (ALB / Cloudflare). Each pod holds ~2,000–5,000 open sockets, subscribes to `match:<id>` on Redis Pub/Sub, and fans out locally.
3. **Redis Hot Replay Buffer**: Keep the last 500–2,000 deliveries per match in a Redis Sorted Set / Stream (`match:<id>:balls` keyed by `seq`) so reconnect replays serve from RAM in <2ms instead of hitting PostgreSQL. Only deep historical replays fall back to a read replica.
4. **Database Scaling**:
   - Use **PgBouncer** transaction pooling in front of PostgreSQL.
   - Add read replicas for `/api/matches/:id/balls` and `/api/matches/:id/ask`.
   - Maintain materialized leaderboard rankings in a Redis Sorted Set (`ZINCRBY` on settlement) for O(log N) updates and O(1) top-N reads.
5. **Distributed Rate Limiting**: Replace the in-memory `SlidingWindowRateLimiter` with a Redis Lua sliding-window counter so the 5 msg / 10s limit is enforced globally across pods.
6. **CDN & Edge**: Serve the Vite static bundle via Vercel/Cloudflare Edge CDN; cache public scoreboard snapshots briefly (`s-maxage=1`) for polling fallbacks.
7. **OS / Socket Tuning**: Raise `ulimit -n` file descriptor limits, tune TCP keepalives, and batch high-frequency fan chat fan-out (e.g., 100ms micro-batches) during wicket spikes.

---

## Key Engineering Trade-Offs

| Decision | Trade-Off Chosen | Why |
| --- | --- | --- |
| Monorepo with self-contained `apps/server` and `apps/web` | Duplicate small TS interfaces rather than compiled `packages/shared` | Zero build-order friction on Vercel (`apps/web`) and Render (`apps/server`) deployments |
| In-memory WS hub + rate limiter | Single-node state | Meets all assessment requirements with zero extra infrastructure (Redis optional follow-up) |
| Deterministic moderation + Gemini enhancement | Strict regex/norm check runs first | Guarantees zero-latency, non-flaky `422` enforcement even without an API key or under Gemini outages |
| Cycle-based `inningsNumber` | Internal `inningsNumber` increments across loops while `displayInnings` stays 1 or 2 | Keeps `@@unique([userId, matchId, innings, over])` intact and prevents prediction collisions across infinite loops |
