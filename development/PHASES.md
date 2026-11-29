# VyaparVoice — Development Phases

An always-ready voice assistant ("Helper") for small Indian shopkeepers. Runs inventory, billing, sales reports and reminders by voice in Hindi, Malayalam and English.

Each phase has: **Goal**, **Deliverables**, **Done when**, and **Discussion points** (decisions to settle with you before or during the phase).

---

## Phase 0 — Foundations and project setup

**Goal:** A runnable skeleton with the right tooling, so every later phase has a place to land.

**Deliverables**
- Monorepo layout: `client/` (React + TS + Tailwind, mobile-first), `server/` (Node + Express + TS), `shared/` (types and command names).
- PostgreSQL with pgvector running locally (Docker compose).
- Prisma set up against Postgres, with the pgvector extension enabled.
- Backend config module holding all keys, model names and thresholds (Sarvam, e5 model, wake threshold 0.6, confidence 0.6, 8 s listen window, 5 s false-wake timeout, 6 s "Are we done?" timeout). Secrets come from `.env`, never committed.
- Lint, format, and a test runner on both sides.

**Done when:** `npm run dev` starts client and server; the server connects to Postgres; a health endpoint returns OK.

**Discussion points**
- Single repo (recommended) or two separate repos?
- Hosting target for the pilot (a small VPS, Railway/Render, or local laptop first)?
- Status (confirmed): Sarvam API key ready; Node 22 and Docker present; pgvector image pulled. Picovoice no longer needed (wake word moved to openWakeWord).

---

## Phase 1 — Data model and seed data

**Goal:** The shop's data is stored correctly, and stock changes are atomic.

**Deliverables**
- Prisma models: `User`, `Product` (name, aliases, unit, price, cost, stock), `Bill`, `BillItem`, `StockMovement`, `Reminder`, `SessionLog` (summary, embedding vector).
- Seed script with 15 realistic kirana products, each with Hindi, Malayalam and English aliases (e.g. coconut oil → "velichenna", "nariyal tel").
- Repository functions: product lookup by name or alias (fuzzy), stock adjust, bill create.
- Bill confirm writes Bill, BillItems, StockMovements and stock reduction in one database transaction.

**Done when:** Seed runs cleanly; a bill with 3 items reduces stock exactly once; a failed step rolls back everything.

**Discussion points**
- Money: store in paise (integer) or rupees (decimal)? Recommended: integer paise.
- Units: fixed list (kg, g, packet, piece, litre) or free text?
- Should cost price be required, or optional until the shopkeeper enters it?
- Multi-shop support now, or a single shop per install for the pilot?

---

## Phase 2 — Login, PIN and first-run language setup

**Goal:** A shopkeeper can log in with phone + 4-digit PIN and choose a language.

**Deliverables**
- Phone + PIN login (PIN hashed with bcrypt or argon2, never stored in plain text), JWT or secure session cookie.
- Lockout after repeated wrong PINs.
- First-login screen: choose Hindi, Malayalam or English.
- On first login, Helper speaks the five commands in the chosen language (uses Bulbul v3; the phrases are stored as text per language so they can be re-played).

**Done when:** Login works; wrong PIN is rejected; first login plays the five command phrases in the chosen language.

**Discussion points**
- Do you want OTP verification on first sign-up, or is phone + PIN enough for the pilot?
- Who creates the account: the shopkeeper, or you during onboarding?
- Should the chosen language be changeable later from a settings screen?

---

## Phase 3 — Voice pipeline (wake word, STT, NLU, TTS)

**Goal:** Speech goes in, understanding comes out, and Helper speaks back.

**Deliverables**
- openWakeWord in the browser via onnxruntime-web, using the pretrained `hey_jarvis.onnx` as a development stand-in, threshold 0.6. Wake phrase: "Hey Jarvis". Replaced later by a custom wake word (`helper.onnx` from the openWakeWord training notebook). Always listening while the app is open; ignored while a session is open.
- Microphone capture and audio chunking in the browser.
- Sarvam Saaras v4 speech-to-text, with language hint from the user's chosen language, but accepting mixed-language input.
- Sarvam sarvam-30b for understanding: returns a structured intent, entities (product, quantity, unit, price) and a confidence.
- Bulbul v3 text-to-speech for replies, in the chosen language.
- Chime sound on wake, and the "Yes?" reply.

**Done when:** Saying "Hey Jarvis" plays a chime and "Yes?"; a spoken sentence comes back as structured JSON with entities; a typed reply is spoken aloud.

**Discussion points**
- The wake phrase is "Hey Jarvis" using `hey_jarvis.onnx` now. The custom wake word will replace it later; do we need test recordings from you for that?
- Where should STT audio be sent: directly from the browser, or proxied through our Express server? (Recommended: proxied, so keys never reach the browser.)
- Confirm exact Sarvam model identifiers in the backend config before coding.

---

## Phase 4 — Session engine and memory

**Goal:** Conversations behave like sessions: one at a time, many turns, always ending in complete or abort, with memory across days.

**Deliverables**
- Session state machine: idle → wake → session open → (turns) → read-back → complete | abort.
- Start-command detection: exact match first, then fuzzy match, then the language model as fallback. Covers all 15 phrases in the spec (5 commands × 3 languages).
- Only one session at a time. A second start command gets "Shall I finish this one first?"
- 8-second listen window between turns without the wake word.
- Session context: all turns, pending items and open questions kept until complete or abort (so "change sugar to 2 kilo" works).
- Complete words (done, save, ho gaya, sheri) and abort words (cancel, rehne do, venda).
- On session end: summary generated, embedded with multilingual-e5-base, stored in `SessionLog`.
- Before each reply, retrieve top 5 similar past sessions plus the catalogue (pgvector).
- Alias learning: when the user confirms a new alias (e.g. "velichenna" = coconut oil), save it to the product.

**Done when:** Two start commands in one session produce the "finish first" reply; an 8 s gap ends the window; a finished session is retrievable by a similar query in a later session.

**Discussion points**
- Should aborted sessions also be summarised and stored, or only completed ones?
- Retention: how long to keep SessionLog embeddings, and can the shopkeeper delete them?
- Is the 8-second window and 5-second false-wake window right for elderly users, or should it be adjustable?

---

## Phase 5 — The five command flows

**Goal:** All five flows work end to end, with correct data written only after confirmation.

**Deliverables**
1. **Add product**: extract name, quantity, unit, price; ask gaps one at a time ("Sugar price?"); read back the list; save on "Add".
2. **Update product**: change price and/or stock with a before → after read-back ("Save?").
3. **Billing**: read each item with catalogue price; questions stay in-session ("3 biscuit ethra?" → "30 rupees"); total override ("Make it 160") with discount shown; confirm saves sale and reduces stock.
4. **Sales report**: "Today's sale", "Last two weeks", "This month", "Most profitable item". Answer under 20 words spoken plus a card. After 6 s silence, ask "Are we done?"; yes or silence ends it.
5. **Reminder**: capture task and time ("Tomorrow 10 am"), read back, save. When due, speak it and show a notification; if the app is closed, speak it on next open.

**Done when:** Each flow completes through confirm and through abort, in one language at minimum.

**Discussion points**
- Billing discount: when the user overrides the total, is the difference always recorded as "discount", or can it be a surcharge too?
- Reminders when the app is closed: a browser push notification needs a service worker and user permission. Is "speak at next open" enough for the pilot?
- Profit calculation needs cost price. What do we show when cost is missing?

---

## Phase 6 — Error handling and robustness

**Goal:** Helper never silently fails and never claims success before the database confirms.

**Deliverables**
- Noise: confidence below 0.6 → "Too noisy, please say it again." After two failures, show best guesses as tap cards.
- Accent: never reject; match via aliases, transliterations and embeddings.
- Uncertain item: "Milma milk or Milma curd?"
- Unknown product in a bill: "Not in stock list. Add it first?"
- Missing detail: ask for that field only.
- Low stock: "Only 2 left of Dairy Milk. Continue?"
- False wake: no command within 5 s → back to idle.
- Network or AI failure: "Sorry, not saved." Save is only spoken after the DB commit returns.

**Done when:** Each failure case above is reproduced in a test and behaves as specified.

**Discussion points**
- What counts as "not saved" retry: should Helper offer to retry automatically once?
- Low-stock threshold: fixed number (e.g. 3) or per product?

---

## Phase 7 — Home screen and cyberpunk UI

**Goal:** The screen looks like the spec and reflects what Helper is doing.

**Deliverables**
- Dark background, neon cyan and magenta accents, mobile-first, 16 px gutters, no horizontal scroll.
- Centre orb: glows and pulses while listening, spins while thinking, ripples while speaking.
- Bottom: last 3 activities as neon cards (tap to open the detail).
- Hint text: Say "Hey Jarvis".
- Tap on orb wakes Helper (same path as the wake word).
- Tap-card fallback for uncertain input (from Phase 6).
- Login and language screens in the same style.

**Done when:** Orb state matches Helper state in every phase; layout works at 375 px width; tap-to-wake works without a microphone wake word.

**Discussion points**
- Should the app support a light theme for shop environments with bright sun? (Recommended: no, dark only for pilot.)
- Font choice for Malayalam and Hindi script rendering (needs Noto Sans Malayalam / Devanagari).
- Is the Helper voice a single male or female voice, and does the shopkeeper choose it?

---

## Phase 8 — Multilingual QA and acceptance

**Goal:** Prove the "Done when" list from the spec.

**Deliverables**
- Test script per language (Hindi, Malayalam, English) covering: wake word, all five flows completing, all five flows aborting, total override saving, a reminder firing, recalling an earlier session.
- Test with mixed-language sentences ("sugar oru kilo, biscuit moonu packet") and noisy audio samples.
- Test with real shopkeepers or native speakers in a noisy shop if possible.
- Bug list and fixes.

**Done when:** Every checkbox in the spec's "DONE WHEN" section is ticked in all three languages.

**Discussion points**
- Who are the pilot testers, and can we visit a shop for a half-day test?
- Acceptance threshold: what STT word-error rate or success rate is good enough to pilot?

---

## Phase 9 — Pilot deployment

**Goal:** Real shopkeepers use it, and we learn from them.

**Deliverables**
- Production deploy (server, Postgres, HTTPS — required for microphone access in browsers).
- Logging of sessions, failures and confidence scores (no audio stored without consent).
- Feedback mechanism for the shopkeeper.
- Backup for the database.

**Done when:** Two or more shops use it for a week without a data-loss bug.

**Discussion points**
- Consent and data privacy: what does the shopkeeper agree to about voice and sales data?
- Who supports the shop when Helper fails during trading hours?
- Cost per shop per month (Sarvam usage) — do we need pricing decided before pilot?

---

## Cross-cutting notes

- **Keys and config:** all keys, model names and thresholds in backend config. The client bundle contains only the openWakeWord model and onnxruntime-web assets; the Sarvam key stays on the server.
- **Never claim success before the DB confirms.**
- **Accent and language mix:** always match, never reject.
- **Mobile first:** every screen designed at 375 px first.
