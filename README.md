# Krikbuzz Live

A real-time cricket match centre: a live scoreboard and ball-by-ball feed over WebSockets, over-by-over predictions with a live leaderboard, moderated fan chat, AI commentary on every ball, and **Ask the match**, which answers questions from the stored data and refuses rather than invent a number.

> **Live:** https://13-127-91-103.sslip.io · **Demo admin:** given in the submission form · Match id: `demo` (always live, loops forever)
>
> **Judges:** [docs/JUDGING.md](docs/JUDGING.md) maps every rubric line to a 30-second check on the live site. `/status` shows both instances, the leader and the AI quota.

![Krikbuzz Live](docs/screenshot.png)

---

## Contents

- [Run it](#run-it)
- [Architecture](#architecture) (full design: [ARCHITECTURE.md](ARCHITECTURE.md))
- [API contract](#api-contract)
- [How it works](#how-it-works)
- [Walkthrough answers](#walkthrough-answers)
- [Testing](#testing)
- [Known limits](#known-limits)
- [Decisions and interpretations](#decisions-and-interpretations)

---

## Run it

Requires Node 20+ and Docker.

```bash
npm install
npm run db:up                # Postgres on :5433, Redis on :6379
cp .env.example .env         # optional: add GROQ_API_KEY / GEMINI_API_KEY
npm run build -w web         # the API serves the built client
npm run dev                  # API + WebSocket + simulator on http://localhost:8080
```

For UI work with hot reload, run `npm run dev:web` (Vite on :5173, proxying `/api` and `/ws` to :8080).

Without an LLM key, everything still works: commentary, summaries and Ask fall back to deterministic, data-only output.

**Production (2 instances + Redis + HTTPS):**

```bash
deploy/lightsail.sh          # AWS Lightsail box ($12, 2 GB): instance, static IP, firewall, secrets, image, HTTPS
# or on any Docker host:
cd deploy && cp .env.example .env   # set DOMAIN, POSTGRES_PASSWORD, JWT_SECRET, ADMIN_*, LLM keys
docker compose -f docker-compose.prod.yml up -d --build
```

The whole stack (Caddy, 2 API instances, Postgres, Redis) is tuned to fit a 512 MB box and was load-tested at 150 clients with all containers under 220 MB total. See [docs/DEPLOY.md](docs/DEPLOY.md).

---

## Architecture

The overview is below; the detailed design is in [ARCHITECTURE.md](ARCHITECTURE.md).

```
 Browser (React PWA)                     ┌────────────── one Lightsail box (2 GB) ──────────────┐
 ┌────────────────────┐    HTTPS / WSS   │  Caddy (TLS, round-robin, WS upgrade)                 │
 │ scoreboard, feed,  │ ───────────────▶ │     │                    │                           │
 │ predict, chat, ask │                  │  ┌──▼───────────┐   ┌────▼─────────┐                 │
 │ service worker     │                  │  │ api1         │   │ api2         │  Fastify + ws    │
 └────────────────────┘                  │  │ REST + WS hub│   │ REST + WS hub│                  │
                                         │  │ (leader)     │   │ (follower)   │                  │
                                         │  │ simulator    │   │              │                  │
                                         │  │ AI workers   │   │              │                  │
                                         │  └──┬───────┬───┘   └──┬───────┬───┘                  │
                                         │     │ pub/sub│          │       │                     │
                                         │  ┌──▼────────▼──────────▼┐  ┌───▼──────────────┐      │
                                         │  │ Redis (fan-out, rate  │  │ Postgres (users, │      │
                                         │  │ limits, presence)     │  │ balls, preds,    │      │
                                         │  └───────────────────────┘  │ chat, summaries) │      │
                                         │                             └──────────────────┘      │
                                         └───────────────────────────────────────────────────────┘
                                        LLM: per-task model chains (Groq, Gemini) under a quota budget → templates
```

| Layer | Choice |
|---|---|
| Client | React 19, Vite, Tailwind v4, Workbox service worker, Web Push, Web Speech API |
| API | Node, Fastify 5, Zod validation, JWT (HS256) + bcrypt |
| Realtime | `ws` on the same HTTP server, path `/ws`; Redis pub/sub between instances |
| Storage | Postgres 17 (all state), Redis 7 (ephemeral: fan-out, rate-limit windows, presence) |
| AI | Groq `gpt-oss-120b` (Ask, summaries), `qwen3.8-27b` (moderation, ~140 ms), `gpt-oss-20b` (overflow), Gemini Flash-Lite (background commentary); every path has a data-only fallback |
| Shared | `shared/`: types plus the **scoreboard reducer**, used by server, simulator and client alike |

Repository layout:

```
shared/   types, fictional squads, scoreboard reducer (+ unit tests)
server/   Fastify app, WS hub, simulator, predictions, chat, AI (+ integration tests)
web/      React client, service worker
scripts/  contract tests, load test, accessibility audit, screenshots
deploy/   docker compose (2 instances + Redis + Caddy), one-command Lightsail deploy
```

---

## API contract

| Method | Path | Notes |
|---|---|---|
| GET | `/api/health` | `{ "status": "ok" }` (details at `/api/health/details`) |
| POST | `/api/auth/signup` | `{email,password,name}` → `201 {token,user}`. Role is always `fan`; 409 on duplicate email |
| POST | `/api/auth/login` | `{email,password}` → `{token,user}`; 401 on bad credentials |
| GET | `/api/auth/me` | Bearer |
| GET | `/api/matches` | live matches with score snapshot |
| GET | `/api/matches/:id` | full scorecard, `predictionOpenFor`, summaries |
| GET | `/api/matches/:id/balls?since=<seq>` | `{balls:[...]}`: every ball with `seq > since`, ascending |
| WS | `/ws?matchId=<id>&since=<seq>` | replays balls after `seq`, then live. Each ball: `{"type":"ball","seq":N,...}` |
| POST | `/api/matches/:id/predictions` | Bearer, `{innings, over, bucket}` with bucket `0-5`, `6-10`, `11+` → 201; 409 `ALREADY_PREDICTED` / `OVER_LOCKED` |
| GET | `/api/matches/:id/predictions/me` | Bearer |
| GET | `/api/matches/:id/leaderboard` | `{leaderboard:[{rank,userId,name,points,predictions,exact}]}` |
| POST | `/api/matches/:id/chat` | Bearer, `{text}` → 201; **429** over 5 per 10 s; **422** blocked by moderation |
| GET | `/api/matches/:id/chat` | recent messages |
| POST | `/api/matches/:id/ask` | Bearer, `{question}` → `{answer, source}` (`source`: `data` / `ai` / `refusal`) |
| POST | `/api/matches/:id/simulate` | **admin only** (401/403). `{action: step|pause|resume|speed|reset, intervalMs?, ball?}`; `ball` forces a delivery, e.g. `{"wicketKind":"bowled"}` |
| GET/POST | `/api/push/key`, `/api/push/subscribe` | Web Push for wickets |

Errors are always `{ "error": { "code": "...", "message": "..." } }`.

Other WebSocket message types: `hello`, `replay_done`, `commentary` (`{seq,text}`, sent after the ball), `chat`, `over_scored`, `leaderboard`, `innings_summary`, `cycle` (a new match started), `presence`, `sim`.

---

## How it works

The full design is in **[ARCHITECTURE.md](ARCHITECTURE.md)**:

- [Sequenced balls and the scorecard](ARCHITECTURE.md#sequenced-balls-and-the-scorecard): one pure reducer shared by server, simulator and browser.
- [Realtime and reconnect replay](ARCHITECTURE.md#realtime-and-reconnect-replay): insert-then-publish, gap-free replay by `seq`, measured latency.
- [Predictions](ARCHITECTURE.md#predictions): locking in SQL, one per fan per over, scoring 10/3/0.
- [Chat: rate limit and moderation](ARCHITECTURE.md#chat-rate-limit-and-moderation): Redis sliding window, blocklist plus LLM.
- [AI: commentary, Ask, summaries](ARCHITECTURE.md#ai-commentary-ask-summaries): every number checked against the match data.
- [The AI budget](ARCHITECTURE.md#the-ai-budget): per-task model chains on free-tier quotas.
- [Win predictor and projection](ARCHITECTURE.md#win-predictor-and-projection), [Milestones](ARCHITECTURE.md#milestones), [Scaling out (G1)](ARCHITECTURE.md#scaling-out-g1).

---

## Walkthrough answers

**How does a reconnecting fan get missed balls?**
The client remembers the last `seq` it applied, also saved in localStorage, and reconnects to `/ws?since=<seq>`. The server joins the socket to the live room *first*, buffering live messages, then streams every stored ball with `seq > since` from Postgres in order. Next it flushes the buffer, skipping anything at or below the last sent seq, and finally switches to live. Because balls are inserted before they're published, every ball is either in the query or in the buffer: no gaps, no duplicates. The client also drops duplicates and resyncs on any gap. Covered by integration tests (including balls bowled *during* the replay query) and the load test's reconnect phase.

**How do you stop the AI from inventing stats?**
- The common questions never reach the LLM: they're answered from the reducer.
- The LLM only ever sees a facts JSON built from stored balls, never the open web or its own memory. The players are fictional, so outside knowledge can't help it anyway.
- It must say "not answerable" when the facts don't cover a question, and out-of-scope questions are refused up front.
- Every number in an LLM answer, a commentary line or a summary is checked against the facts, including numbers written as words ("seventy-five"). A single unknown number replaces the answer with a refusal or a template.
- The UI labels where each answer came from.

**What breaks first at 100,000 fans?** In order:
1. **One node's sockets.** 100k connections means about 100k sends per ball on one event loop, plus memory and file descriptors. The design already scales horizontally: add hub instances behind the load balancer, since Redis carries every ball to all of them. Plan for about 20–50k sockets per node, `ulimit` raised, `perMessageDeflate` off (as it is).
2. **Reconnect storms.** After a deploy or a stadium Wi-Fi drop, 100k fans hit `SELECT … WHERE seq > since` at once. The fix is to serve replay from an in-memory or Redis ring buffer of the last ~500 balls, keep Postgres for older `since` values only, and rely on client jitter (already in) to spread the load.
3. **Chat volume.** At 5 messages per 10 s per fan, 100k fans are unreadable and expensive to moderate. The fix is slow mode, sampled or sharded rooms, batched moderation with a small model, and broadcasting a sample.
4. **The prediction burst before each over.** Everyone submits in the same few seconds. The fix is queued batch inserts, uniqueness via Redis `SET NX`, and the leaderboard as a Redis sorted set.
5. **Single Postgres and Redis.** Ball writes are tiny (one every 2.5 s). The pressure comes from chat and predictions, so add read replicas and sharded pub/sub channels.

Not a problem: **LLM cost**. Commentary is at most one call per ball, never per fan, and the [AI budget](ARCHITECTURE.md#the-ai-budget) already rations it. Ask's common questions never touch the LLM. At real scale, swap the free tier for a paid key: the client and budget stay the same.

---

## Testing

```bash
npm test                                   # 24 unit (reducer, win predictor, milestones) + 54 integration/unit (API, WS, predictions, chat, AI, LLM budget, hardening)
npm run typecheck                          # shared, server, web
npm run contract -- https://<live-url>     # 13 contract checks against any deployment
npm run loadtest -- https://<live-url> 50 30   # N clients, latency, completeness, reconnect replay
npm run a11y -- <url>                      # axe-core audit of 8 views at mobile + desktop sizes (0 violations)
npm run offline-check -- <url>             # PWA: load, go offline, reload, assert the cached scorecard renders
BASE_URL=<url> CHROME=1 node scripts/features.mjs   # every feature through the real UI (22 checks), incl. a real wicket push via Chrome
node scripts/view.mjs <url> <outDir>       # read-only screenshots of every screen
node scripts/shots.mjs <url> <outDir>      # mobile + desktop screenshots (signs in, posts to chat)
```

GitHub Actions runs on every push:

- typecheck and all tests, against a Postgres service;
- an **end-to-end job** that boots the production build on a fresh database and runs the contract checks, a 50-client realtime test, the axe audit and the offline PWA check;
- the Docker image build.

Integration tests run against a real Postgres. They include 50 concurrent WebSocket clients, replay during live bowling, concurrent double predictions, the 6th chat message getting 429, and abusive messages getting 422.

---

## Known limits

- **One box.** The two API instances share one machine with Postgres and Redis, so G1 proves the design (fan-out across instances, leader failover) rather than hardware redundancy. Moving Postgres and Redis to managed services and the APIs to separate hosts needs no code changes, only different URLs.
- **Free-tier AI.** About 100 requests a day per Groq model. The [AI budget](ARCHITECTURE.md#the-ai-budget) keeps Ask and moderation working all day, but on a busy day more commentary falls back to templates. A paid key lifts this without code changes.
- **Replay window.** Reconnects replay up to 1,000 balls; older gaps rebuild from REST (see [ARCHITECTURE.md](ARCHITECTURE.md#realtime-and-reconnect-replay)).
- **Moderation** is a blocklist plus a small LLM. It catches slurs, threats and hate reliably in English and Hinglish, but subtle sarcasm can pass, and it fails open to the blocklist if every model is unavailable.
- **Push on iOS** works only after the PWA is installed to the home screen (a Safari rule).

---

## Decisions and interpretations

- **Over numbering:** `over` is 0-based everywhere in the API, matching cricket notation (over `3` = balls 3.1–3.6). The UI shows humans "Over 4". `predictionOpenFor` removes any guesswork.
- **"3 for the next one"** means the adjacent bucket (`0-5`↔`6-10`↔`11+`).
- **Bucket runs** include extras (wides, no-balls, byes, leg-byes).
- **Leaderboard** is cumulative across demo loops (`?scope=cycle` for the current match only).
- **Format:** 10 overs a side by default (`FORMAT_OVERS`), so graders see innings breaks, summaries and results within about 10 minutes.
- **WebSocket** is public (watching needs no login); all writes are REST with a Bearer token.
- **Fictional teams and players**, to avoid any real-person or trademark issues.
- **Admin pause is bounded.** The demo match must stay live, so an admin `pause` lasts at most 60 s (`SIM_MAX_PAUSE_MS`) before it resumes by itself. Speed is clamped to at most 3 s a ball.
- **Admin** is never self-assignable. It is configured via `ADMIN_EMAIL` / `ADMIN_PASSWORD` and created or updated at boot.
