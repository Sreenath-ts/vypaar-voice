# VyaparVoice

VyaparVoice is a voice assistant named **Helper** for small Indian shopkeepers (kirana shops). The shopkeeper speaks in **Malayalam, Hindi or English** and Helper manages stock, bills, sales and reminders. There are no forms to fill in.

Helper is woken by **"Hey Jarvis"** (a stand-in wake word for now) or by tapping the orb. After each command it keeps listening for about 30 seconds, so the wake word is not needed for every request.

> Status: pilot in development. Malayalam and Hindi wording is a first draft and needs a native-speaker review. See [Known limits](#known-limits).

---

## What Helper can do

| Command | Example (English) | What happens |
|---|---|---|
| Stock check | "What is running low?", "How many biscuits?", "Price of oil" | Answers from the product list. Nothing is saved. |
| Add product | "Sunflower oil 1 litre, 5 pieces, 150 rupees each" | Fills in any missing field, reads it back, saves on OK. |
| Update product | "Biscuit price 12", "Biscuit stock 5 packets" | Changes one field, reads it back, saves on OK. |
| New bill | "New bill", then "Biscuit 2, sunflower oil 1", then "done" | Adds the items, reads the bill on "done", saves on OK. |
| Sales | "Today's sales", "Last week", "Biscuit sales this month", "Best seller" | Reads totals or product sales for a period. Nothing is saved. |
| Reminder | "Remind me tomorrow at 10 am to buy biscuits" | Reads the time and task back, saves on OK. |

**Confirm before saving.** Every change is read back. Say **OK** to save, or **cancel** to stop. Say **done** to hear a bill. Say **help** to hear the commands again.

The **Guide** button on the left shows example phrases in English, Malayalam and Hindi.

---

## How it works

```
 Browser (client/)                       Server (server/)                    Services
 ─────────────────                       ────────────────                    ────────
 Wake word (openWakeWord, ONNX)  ──┐
 Microphone → utterance (WAV)    ──┴──▶ /api/voice  ──▶ Speech-to-text ──▶ Sarvam STT
                                         Session engine (session/)
                                           commands, flows, sales,
                                           inventory, reminders
                                         LLM understanding ──────────────▶ Sarvam chat
 Speaker  ◀── text-to-speech (WAV) ◀──── Text-to-speech ─────────────────▶ Sarvam TTS
 Guide, setup, orb UI                    Prisma ──────────────────────────▶ PostgreSQL 16
                                                                             (pgvector)
```

- **Wake word and recording run in the browser.** The wake word model is openWakeWord running on onnxruntime-web. Only the recorded command is sent to the server.
- **The server holds every secret.** The Sarvam API key is read from `.env` and never sent to the browser.
- **Every session is saved** (state and turns), so a conversation can be reviewed later.
- **Commands are matched locally first.** The model is used only when the words are unclear, and it has a 15 second timeout with one retry.

### Project layout

```
VyaparVoice/
├── client/          React 18 + TypeScript + Vite + Tailwind (mobile-first UI)
│   ├── public/models/   wake word models (not in git; see setup)
│   └── src/voice/       Helper.tsx (listening loop), speech, lines, recording
│   └── src/ui/          Guide, setup and home screens
├── server/          Express 4 + TypeScript + Prisma 6
│   ├── src/session/     the conversation engine: commands, flows, sales, reminders, llm
│   ├── src/voice/       speech-to-text, text-to-speech, understanding, quality checks
│   ├── src/data/        inventory and sales data
│   ├── src/auth/        phone + PIN login, lockout, rate limit
│   ├── prisma/          schema, migrations, seed data
│   └── acceptance/      acceptance runs against the voice flows
├── shared/          types and command names used by client and server
├── scripts/         backup and restore, wake model fetch
├── development/     phase plans, specification and TODO
├── docker-compose.yml        local PostgreSQL 16 with pgvector
└── docker-compose.prod.yml   production compose file
```

---

## Requirements

- **Node.js 20 or newer** (22 is used in development)
- **Docker Desktop** (runs the PostgreSQL database)
- **Python 3** (only to download the wake word models once)
- A **Sarvam AI API key**

---

## Setup

Run all commands from the project root (`VyaparVoice/`).

**1. Install packages**

```powershell
npm install
```

**2. Create the environment file**

Copy `.env.example` to `.env` and fill in the values:

```powershell
copy .env.example .env
```

| Variable | Purpose |
|---|---|
| `PORT` | Server port (default `4000`) |
| `CLIENT_ORIGIN` | Browser address allowed to call the server (`http://localhost:5173`) |
| `DATABASE_URL` | PostgreSQL connection (matches `docker-compose.yml`) |
| `SARVAM_API_KEY` | Sarvam AI key. Keep it in `.env` only. Never paste it into code, chat or commits. |
| `JWT_SECRET` | Signs the login cookie. Use a random value of at least 32 characters. |

**3. Start the database**

```powershell
npm run db:up
```

This starts PostgreSQL 16 with pgvector on host port **5433** (5433 avoids a local PostgreSQL service on 5432).

**4. Create the database tables**

```powershell
npm run db:migrate
```

**5. Download the wake word models** (once)

```powershell
python scripts/fetch_wake_models.py
```

This places the three ONNX models in `client/public/models/`.

**6. Start the app**

```powershell
npm run dev
```

- Server: http://localhost:4000 (health check at `/health`)
- Client: http://localhost:5173

Allow microphone access in the browser. Log in with a phone number and a PIN. The first login for a new number creates the shop account with that PIN. Then say **"Hey Jarvis"** or tap the orb.

---

## Run with Docker (one command)

```powershell
docker compose up --build
```

Then open http://localhost:3000. This starts the app and its database. You don't need a `.env` file to start: without one the app runs, shows its login screen, and shows a "Voice is off" message until a Sarvam key is set. To add the key, copy `.env.example` to `.env`, fill it in, and run the command again.

The wake word models are not stored in git. The Docker build downloads them from the official openWakeWord package, so the image has them without the manual step in setup.

## Scripts

Run from the project root unless noted.

| Command | What it does |
|---|---|
| `npm run dev` | Starts the server and the client together |
| `npm run build` | Builds shared, server and client |
| `npm run typecheck` | Type checks all packages |
| `npm run lint` | Lints server and client (no warnings allowed) |
| `npm test` | Runs the server test suite (Vitest) |
| `npm run db:up` / `npm run db:down` | Starts or stops the PostgreSQL container |
| `npm run db:migrate` | Applies database migrations |
| `npm run db:generate -w server` | Regenerates the Prisma client |
| `npm run db:seed -w server` | Loads seed data (sample shop and products) |
| `npm run acceptance -w server` | Runs the acceptance scripts for the voice flows |
| `scripts/backup-db.sh` / `scripts/restore-db.sh` | Backs up and restores the database |

---

## Testing by voice

1. Start the app with `npm run dev`.
2. Sign in and wake Helper with "Hey Jarvis".
3. Try one command from the table above, then say **OK**.
4. Check the result on the home screen and in the database.

Test each command in Malayalam, Hindi and English. Note any wrong reading, the words you said and the reply. Those notes are the most useful input for fixes.

---

## Troubleshooting

| Problem | Fix |
|---|---|
| `EPERM` when running `prisma generate` | Stop `npm run dev` first (it locks the Prisma engine file), then run it again. |
| "DATABASE_URL" missing in a new shell | Set it from `.env`, or open a new terminal after creating `.env`. |
| Port 5433 already in use | Change the host port in `docker-compose.yml` and `DATABASE_URL` together. |
| Wake word never triggers | Check that the three models are in `client/public/models/`, and allow microphone access. |
| Voice replies are slow | The model is used for unclear speech. Check the Sarvam key and network. Replies can take 15 to 27 seconds on some turns. |
| Malayalam command misheard | Speech recognition still makes errors on some Malayalam words. Say the command again or use the Guide wording. |

---

## Security

- Secrets live only in `.env`, which git ignores. `.env.example` has no real values.
- Login uses a phone number and PIN, with a lockout after repeated failures and a rate limit.
- The browser never receives the Sarvam key or the database password.
- Wake word models and the local model cache are not committed (see `.gitignore`).

---

## Known limits

- The "Hey Jarvis" wake word is a stand-in. It will be replaced by a custom wake word.
- Profit is not calculated yet, because cost prices are not stored. "Profit" questions currently answer with the best seller.
- Hindi and Malayalam wording needs a native-speaker review.
- The 4-second pause for an unfinished sentence (for example "സോപ്പ് വില" followed by the price) is implemented but not yet tested by voice.
- The production setup in `docker-compose.prod.yml` and the hosting target are still to be decided.

---

## Development notes

- Plans and decisions: `development/PHASES.md`, with each phase in `development/PHASE0.md` to `PHASE8.md`.
- Specification: `development/SPEC.md`. Open items: `development/TODO.md`.
- Commit messages describe the change in plain words. Keep secrets out of commits and check `git diff --cached` before committing.
