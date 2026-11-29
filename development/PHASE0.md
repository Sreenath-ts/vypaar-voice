# Phase 0 — Foundations: working plan

Status: **complete** (scaffold built, verified). Phase 1 is next.

## Result (verified)
- `GET /health` returns `{"status":"ok", checks: {database: true, pgvector: true}}` on port 4000.
- Prisma migration `0_init` applied (enables pgvector).
- `npm run typecheck`, `npm run lint`, `npm test` (2 tests), `npm run build` all pass.
- Postgres runs in Docker on **host port 5433** (container port 5432). Host port 5432 is taken by a local Windows PostgreSQL service, so the app would otherwise connect to the wrong database.
- The repo-root `.env` holds `DATABASE_URL`. `SARVAM_API_KEY` is still empty: paste the key into `.env` yourself.

## Decisions (defaults, confirm or change)
- **Repo layout:** single monorepo with `client/`, `server/`, `shared/`.
- **Hosting:** local laptop first. HTTPS is needed later for the microphone on a real device, so it is part of Phase 9.
- **Accounts:** Sarvam API key ready. Picovoice is not needed (wake word is openWakeWord, phrase "Hello Helper").

## Environment check (this machine)
- Node 22.15.0, npm 10.9.2: OK
- Docker 28.3.2, daemon running: OK
- `pgvector/pgvector:pg16` image pulled: OK (pgvector is in the image; the extension still has to be enabled in the database)

## Steps
1. Create `client/`, `server/`, `shared/` with TypeScript, Tailwind, Express and Prisma.
2. Add `docker-compose.yml` using `pgvector/pgvector:pg16`, with a named volume.
3. Add `server/src/config.ts`: reads `.env` for `SARVAM_API_KEY` and `DATABASE_URL`; holds model names, `WAKE_THRESHOLD = 0.6`, `CONFIDENCE_THRESHOLD = 0.6`, `LISTEN_WINDOW_MS = 8000`, `FALSE_WAKE_MS = 5000`, `DONE_PROMPT_MS = 6000`.
4. Add `.env.example` (placeholders only) and `.gitignore` (`.env`, `node_modules`, models you do not want committed).
5. Prisma init; `CREATE EXTENSION IF NOT EXISTS vector;` in the first migration.
6. Express `/health` endpoint that also runs `SELECT 1` against Postgres.
7. Lint, format and a test runner on both sides.

## Done when
`docker compose up -d` starts Postgres; `npm run dev` starts client and server; `GET /health` returns OK with the database connected.

## Security reminder
The Sarvam key goes into `.env` only. Do not paste it into chat, into the docs, or into any committed file. If it was pasted anywhere shared, rotate it.
