# Krikbuzz Live

A full-stack, real-time cricket match center built as a monorepo with **React + Vite + TypeScript + Tailwind CSS**, **Node.js + Express + TypeScript**, **PostgreSQL + Prisma**, **native WebSockets (`ws`)**, **JWT + bcrypt**, and **Gemini AI with deterministic fallbacks**.

## Live Deployment

| Service | URL |
| --- | --- |
| **Frontend (Vercel)** | https://krikbuzz-live-iota-ten.vercel.app |
| **Backend API (Render)** | https://krikbuzz-live-api-trke.onrender.com |
| **Health Check** | https://krikbuzz-live-api-trke.onrender.com/api/health |
| **Live Matches API** | https://krikbuzz-live-api-trke.onrender.com/api/matches |
| **WebSocket Stream** | `wss://krikbuzz-live-api-trke.onrender.com/ws?matchId=demo&since=0` |
| **GitHub Repository** | https://github.com/Karthik35k/Krikbuzz-Live |

---

## Features

| Feature | Status | Details |
| --- | --- | --- |
| Auth & RBAC | Implemented | Secure signup/login (`bcrypt` + JWT), `FAN` / `ADMIN` roles enforced on backend |
| Match Simulator | Implemented | Auto-creates match `"demo"`, emits a ball every 2.5s forever, persists all deliveries, keeps strictly increasing `seq` across restarts & match cycles |
| Legal Ball Scoring | Implemented | Wides and no-balls add runs/extras without advancing legal balls, overs, or over completion |
| WebSockets & Replay | Implemented | Native `ws` on `/ws?matchId=<id>&since=<seq>`, server-side buffer + dedup replay before live events, client-side `Set` dedup + exponential reconnect, tested for 50 concurrent clients |
| Over Predictions | Implemented | One per fan per over, buckets `"0-5"`, `"6-10"`, `"11+"`, locks when first delivery (including extras) starts, awards 10 pts exact / 3 pts adjacent, live leaderboard broadcast |
| Moderated Fan Chat | Implemented | Match-specific real-time chat, persisted in PostgreSQL, 5 messages / 10 seconds per user (`HTTP 429`), AI moderation with deterministic fallback (`HTTP 422`) |
| Grounded AI Commentary | Implemented | Async one-line commentary per ball (Gemini with deterministic fallback), never delays live broadcasts |
| Ask the Match | Implemented | Computes stats strictly from persisted DB records, never invents numbers, refuses unsupported questions |
| Responsive UI | Implemented | Mobile-first dark navy & emerald dashboard, live scoreboard, ball-by-ball feed, predictions, leaderboard, chat, Ask AI, auth modal, connection status, accessibility basics |
| CI & Deployment | Implemented | `Dockerfile`, `docker-compose.yml`, GitHub Actions CI, `render.yaml`, `apps/web/vercel.json`, `.env.example` |

---

## Repository Structure

```text
krikbuzz-live/
├── apps/
│   ├── server/                 # Node.js + Express + TS + Prisma + ws backend
│   │   ├── prisma/
│   │   │   ├── schema.prisma   # User, Match, Innings, Ball, Prediction, ChatMessage, Commentary
│   │   │   └── seed.ts         # Demo admin + fan accounts + demo match
│   │   ├── src/
│   │   │   ├── ai/             # Gemini client, commentary, moderation, Ask the Match
│   │   │   ├── config/         # Zod-validated environment configuration
│   │   │   ├── lib/            # Prisma singleton, scoring math, rate limiter, errors
│   │   │   ├── middleware/     # JWT auth, RBAC, centralized error handler
│   │   │   ├── routes/         # /api/auth and /api/matches routers
│   │   │   ├── services/       # Auth, match, prediction, chat services
│   │   │   ├── simulator/      # Serialized persistent match simulator
│   │   │   ├── ws/             # Native WebSocket hub with buffered replay
│   │   │   ├── app.ts          # Express application factory
│   │   │   └── index.ts        # HTTP + WS server bootstrap
│   │   └── tests/              # Vitest + Supertest unit & integration suites
│   └── web/                    # React + Vite + TS + Tailwind CSS frontend
│       ├── src/
│       │   ├── components/     # Header, Scoreboard, BallFeed, Predictions, Leaderboard, Chat, Ask AI, AuthModal
│       │   ├── hooks/          # useMatchStream (WS reconnect, replay, dedup)
│       │   ├── lib/            # API client & ball stream deduplication helper
│       │   ├── App.tsx
│       │   └── types.ts
│       ├── Dockerfile
│       ├── nginx.conf
│       └── vercel.json
├── .github/workflows/ci.yml    # GitHub Actions CI pipeline
├── .env.example
├── docker-compose.yml
├── Dockerfile
├── render.yaml
├── ARCHITECTURE.md
├── AI_USAGE.md
└── TEST_REPORT.md
```

---

## Required API Contract

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Public | Returns `{"status":"ok"}` |
| `POST` | `/api/auth/signup` | Public | `{email,password,name}` → creates `FAN` user, returns `{token,user}` |
| `POST` | `/api/auth/login` | Public | `{email,password}` → returns `{token,user}` |
| `GET` | `/api/auth/me` | JWT | Returns current authenticated user |
| `GET` | `/api/matches` | Public | Lists matches with live scoreboard & innings |
| `GET` | `/api/matches/:id/balls?since=<seq>` | Public | Returns `{"balls":[...]}` ordered by `seq ASC` |
| `WS` | `/ws?matchId=<id>&since=<seq>` | Public | Replays missed balls then streams `{"type":"ball","seq":...}` |
| `POST` | `/api/matches/:id/predictions` | JWT | `{innings,over,bucket}` (`"0-5"`, `"6-10"`, `"11+"`) |
| `GET` | `/api/matches/:id/leaderboard` | Public | Ranked fan leaderboard for the match |
| `POST` | `/api/matches/:id/chat` | JWT | `{text}` → `201`, `422` (moderation), `429` (rate limit) |
| `POST` | `/api/matches/:id/ask` | Public | `{question}` → `{"answer":"...", grounded, refused, provider}` |
| `POST` | `/api/matches/:id/simulate` | Admin JWT | Trigger step, wide/no-ball/wicket, pause/resume, or new cycle |

> **Over indexing convention:** `over` is **1-indexed** (`1..totalOvers`). Over `1` corresponds to deliveries displayed as `0.1` through `0.6`. Predictions lock immediately when the first delivery (legal **or** extra) of that over is persisted.

---

## Seeded Test Accounts

Running `npm run db:seed` creates:

| Role | Email | Password |
| --- | --- | --- |
| **ADMIN** | `admin@krikbuzz.live` | `AdminPass123!` |
| **FAN** | `fan@krikbuzz.live` | `FanPass123!` |
| **FAN** | `priya@krikbuzz.live` | `FanPass123!` |
| **FAN** | `rohit@krikbuzz.live` | `FanPass123!` |

*(You can override defaults with `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD`, `SEED_FAN_EMAIL`, `SEED_FAN_PASSWORD`.)*

---

## Local Setup

### Prerequisites
- Node.js 20+
- PostgreSQL 15+ (or Docker Compose)

### Option A: Local Development

**Windows (`cmd.exe`):**
```cmd
npm install
copy .env.example apps\server\.env
copy .env.example apps\web\.env
```

**macOS / Linux / Git Bash:**
```bash
npm install
cp .env.example apps/server/.env
cp .env.example apps/web/.env
```

Update `DATABASE_URL` in `apps/server/.env` with your PostgreSQL credentials (and ensure the `krikbuzz_live` database exists), then run:

```bash
# Generate Prisma client, apply migrations inside apps/server, and seed database
npm run db:generate
npm run db:deploy -w apps/server
npm run db:seed

# Run backend (http://localhost:4000) and frontend (http://localhost:5173)
npm run dev
```

### Option B: Docker Compose
```bash
docker compose up --build
```
- Frontend: `http://localhost:8080`
- Backend API: `http://localhost:4000`
- Health check: `http://localhost:4000/api/health`

---

## Verification Commands

```bash
npm run typecheck
npm run lint
npm test
npm run build
```

---

## Production Deployment

### 1. Backend + Managed PostgreSQL on Render (Recommended)
This repository includes a ready-to-use `render.yaml` Blueprint:
1. Push the repository to GitHub.
2. In Render Dashboard, click **New → Blueprint** and select the repo.
3. Render provisions `krikbuzz-live-db` (managed PostgreSQL) and `krikbuzz-live-api` (persistent Node service running `apps/server`).
4. Set `CORS_ORIGIN` to your deployed Vercel frontend URL (e.g. `https://krikbuzz-live.vercel.app`).
5. Optionally set `GEMINI_API_KEY` (when omitted, deterministic AI fallbacks run seamlessly).
6. Start command automatically executes `npx prisma migrate deploy && node dist/index.js`.
7. Run the seed script once in the Render Shell if you want the sample fan/admin accounts:
   ```bash
   npx tsx prisma/seed.ts
   ```
8. Verify:
   - `https://<your-api-domain>/api/health` → `{"status":"ok"}`
   - `https://<your-api-domain>/api/matches`
   - `wss://<your-api-domain>/ws?matchId=demo&since=0`

> **Alternative (Railway):** Create a PostgreSQL service + Node service pointing to repo root (`Dockerfile`) or `apps/server`. Set `DATABASE_URL`, `JWT_SECRET`, `CORS_ORIGIN`, `ENABLE_SIMULATOR=true`, `SIMULATOR_INTERVAL_MS=2500`.

### 2. Frontend on Vercel
1. Import the GitHub repository in Vercel.
2. Set **Root Directory** to `apps/web`.
3. Framework preset: **Vite** (`apps/web/vercel.json` handles SPA rewrites).
4. Configure environment variables:
   - `VITE_API_URL=https://<your-api-domain>`
   - `VITE_WS_URL=wss://<your-api-domain>`
5. Deploy and verify live WebSocket connectivity (`Live #seq` badge in header).

> Because the simulator runs inside the persistent Render/Railway backend process, live balls continue generating and persisting every 2.5 seconds even when your computer and browser are completely closed.

---

## Known Limitations & Trade-Offs

- **Single-node WebSocket hub & rate limiter:** In-memory room maps and sliding-window rate limiter comfortably handle 50–1,000+ concurrent clients on one node; horizontal scaling across multiple backend pods requires Redis pub/sub and a Redis-backed rate limiter (detailed in `ARCHITECTURE.md`).
- **Free-tier Render sleep:** Render free web services may spin down after 15 minutes of zero HTTP traffic; use a paid persistent tier (or Railway Hobby) for uninterrupted 24/7 background simulation.
- **Simulation rosters:** Player names and deliveries are realistically simulated for assessment demo purposes.
