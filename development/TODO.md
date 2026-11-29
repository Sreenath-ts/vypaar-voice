# VyaparVoice — TODO

Tick items as they finish: `[x]`. Each item names its phase (see [PHASES.md](PHASES.md)).
Items marked **(discuss)** need a decision from you before work starts.

## Current focus
- [x] **Phase 0** — Foundations and project setup
- [x] **Phase 1** — Data model, seed, fuzzy matching, transactional billing (see PHASE1.md)
- [x] **Phase 2** — Login, PIN, language setup (see PHASE2.md; live speech unverified until a Sarvam key is set)
- [x] **Phase 3** — Voice pipeline: wake word, STT, understanding, speech out (see PHASE3.md; live microphone not yet tested)
- [x] **Phase 4** — Session engine and memory (see PHASE4.md; browser loop not yet tested with a microphone)
- [x] **Phase 5** — Five command flows: add, update, billing, sales, reminder (see PHASE5.md; not yet tested through the microphone)
- [x] **Phase 6** — Error handling and robustness: noise and retries, tap-card guesses, accent fallback, 5 s false wake, "not saved" messages (see PHASE6.md)
- [x] **Phase 7** — Home screen and cyberpunk UI: orb states, recent activity cards, neon theme (see PHASE7.md; orb motion not yet watched on a phone)
- [x] **Phase 8** — Multilingual QA: automated acceptance 87/87 in Hindi, Malayalam, English (see PHASE8.md). Native-speaker review and real-shopkeeper recordings still needed.
- [ ] **Phase 9** — Pilot deployment (after the Phase 8 next steps)

---

## Phase 0 — Foundations
- [x] Create monorepo layout: `client/`, `server/`, `shared/`
- [x] Docker compose for PostgreSQL with pgvector (host port 5433)
- [x] Prisma setup + enable pgvector extension
- [x] Backend config module (keys, model names, thresholds, timeouts)
- [x] `.env.example` and `.gitignore` for secrets
- [x] Lint, format, test runner for client and server
- [x] Health endpoint returns OK (verified)
- [x] Repo layout: single monorepo (default chosen, not yet confirmed)
- [x] Pilot hosting: local laptop first (default chosen, not yet confirmed)
- [x] Sarvam API key available
- [x] Node 22 and Docker present; pgvector image pulled
- [ ] Picovoice: not needed any more (wake word is openWakeWord)

## Phase 1 — Data model and seed
- [ ] Prisma models: User, Product, Bill, BillItem, StockMovement, Reminder, SessionLog
- [ ] Migration applied
- [ ] Seed script: 15 products with Hindi, Malayalam, English aliases
- [ ] Product lookup by name or alias (fuzzy)
- [ ] Bill create + stock reduction in one DB transaction
- [ ] Test: failed step rolls back everything
- [ ] **(discuss)** Money as paise (integer) or rupees (decimal)
- [ ] **(discuss)** Fixed unit list or free text
- [ ] **(discuss)** Cost price required or optional
- [ ] **(discuss)** Single shop per install for pilot

## Phase 2 — Login, PIN, language setup
- [ ] Phone + 4-digit PIN login, PIN hashed
- [ ] Session token (JWT or secure cookie)
- [ ] Lockout after repeated wrong PINs
- [ ] First-login language screen: Hindi, Malayalam, English
- [ ] Five command phrases stored per language
- [ ] Helper speaks the five phrases on first login (Bulbul v3)
- [ ] **(discuss)** OTP on sign-up or phone + PIN only
- [ ] **(discuss)** Who creates the account
- [ ] **(discuss)** Language changeable later from settings

## Phase 3 — Voice pipeline
- [ ] openWakeWord with `hey_jarvis.onnx` stand-in (threshold 0.6), wake phrase "Hey Jarvis"; custom wake word later
- [ ] Browser mic capture and chunking
- [ ] Saaras v4 speech-to-text via backend proxy
- [ ] sarvam-30b understanding: intent, entities, confidence
- [ ] Bulbul v3 text-to-speech for replies
- [ ] Wake chime and "Yes?" reply
- [ ] **(discuss)** Wake word trained in English only
- [ ] **(discuss)** STT audio proxied through server (recommended)
- [ ] Verify exact Sarvam model identifiers in config

## Phase 4 — Session engine and memory
- [ ] Session state machine: idle → wake → open → turns → read-back → complete/abort
- [ ] Start-command detection: exact, fuzzy, LLM fallback (15 phrases)
- [ ] One session at a time; "Shall I finish this one first?"
- [ ] 8-second listen window between turns
- [ ] Session context keeps turns, pending items, open questions
- [ ] Complete words and abort words, all three languages
- [ ] Session summary, embedding (multilingual-e5-base), store in SessionLog
- [ ] Retrieve top 5 similar sessions + catalogue before each reply
- [ ] Alias learning on user confirmation
- [ ] **(discuss)** Summarise aborted sessions too?
- [ ] **(discuss)** Retention and deletion of SessionLog embeddings
- [ ] **(discuss)** Make the 8 s / 5 s timeouts adjustable?

## Phase 5 — Five command flows
- [ ] Add product: extract, ask gaps one at a time, read back, save on "Add"
- [ ] Update product: before → after read-back, save on confirm
- [ ] Billing: catalogue prices, in-session questions, total override, confirm saves
- [ ] Sales report: today, last two weeks, this month, most profitable; under 20 words + card
- [ ] Sales report: "Are we done?" after 6 s silence
- [ ] Reminder: task + time, read back, save
- [ ] Reminder fires: speak + notification
- [ ] Reminder fallback: speak on next app open
- [ ] Each flow tested through confirm and through abort
- [ ] **(discuss)** Discount vs surcharge when total is overridden
- [ ] **(discuss)** Browser push notifications or "speak at next open" only
- [ ] **(discuss)** Profit display when cost price is missing

## Phase 6 — Error handling
- [ ] Noise: confidence below 0.6 → "Too noisy, please say it again."
- [ ] After two failures, tap cards with best guesses
- [ ] Accent handling via aliases, transliteration, embeddings (never reject)
- [ ] Uncertain item question ("Milma milk or Milma curd?")
- [ ] Unknown product: "Not in stock list. Add it first?"
- [ ] Missing detail: ask for that field only
- [ ] Low stock warning: "Only 2 left of Dairy Milk. Continue?"
- [ ] False wake: 5 s with no command → idle
- [ ] Network or AI failure: "Sorry, not saved."
- [ ] "Save" spoken only after DB confirms
- [ ] Test each failure case
- [ ] **(discuss)** Automatic single retry on save failure
- [ ] **(discuss)** Low-stock threshold: fixed or per product

## Phase 7 — Home screen and UI
- [ ] Dark theme, neon cyan and magenta tokens
- [ ] Mobile-first layout, 16 px gutters, no horizontal scroll
- [ ] Orb: listening pulse, thinking spin, speaking ripple
- [ ] Bottom: last 3 activities as neon cards
- [ ] Hint text: Say "Hey Jarvis"
- [ ] Tap orb to wake
- [ ] Tap-card fallback UI
- [ ] Login and language screens in same style
- [ ] Malayalam and Hindi font support (Noto)
- [ ] Check layout at 375 px width
- [ ] **(discuss)** Dark only for pilot
- [ ] **(discuss)** Helper voice: male/female, chosen by shopkeeper?

## Phase 8 — Multilingual QA
- [ ] Test script: Hindi
- [ ] Test script: Malayalam
- [ ] Test script: English
- [ ] Wake word works in all three
- [ ] All five flows complete and abort in all three
- [ ] Total override saves
- [ ] Reminder fires
- [ ] Helper recalls an earlier session
- [ ] Mixed-language sentences tested ("sugar oru kilo, biscuit moonu packet")
- [ ] Noisy-audio samples tested
- [ ] Real shopkeeper or native speaker test
- [ ] **(discuss)** Pilot testers and shop visit
- [ ] **(discuss)** Acceptance threshold for STT success

## Phase 9 — Pilot deployment
- [ ] Production deploy with HTTPS (needed for mic access)
- [ ] Session, failure and confidence logging (no audio stored without consent)
- [ ] Feedback mechanism for shopkeeper
- [ ] Database backup
- [ ] Two shops using it for one week
- [ ] **(discuss)** Consent and data privacy wording
- [ ] **(discuss)** Support plan during trading hours
- [ ] **(discuss)** Cost per shop per month

---

## Parking lot (ideas, not scheduled)
- [ ] Voice for supplier orders
- [ ] Credit (udhaar) tracking per customer
- [ ] WhatsApp summary of daily sales
