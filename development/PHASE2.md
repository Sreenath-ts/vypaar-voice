# Phase 2 — Login, PIN and language setup

Status: **built and verified in tests and locally**, except the live Sarvam speech call, which is **unverified** (no key in `.env` yet). Phase 3 is next.

## Decisions taken (defaults, confirm or change)
- **First login creates the account.** A new phone number signs up by logging in with a 4-digit PIN. There is no OTP yet (an open discussion point from Phase 2).
- **Seeded accounts have no PIN.** The first login to the demo number sets its PIN.
- **PIN is hashed with scrypt** (Node built-in, no native dependency) and a random salt. Stored as `scrypt$salt$hash`.
- **Session = signed JWT in an httpOnly cookie** (`vv_session`, HS256, 12 hours, SameSite=Lax). The token never reaches JavaScript.
- **Lockout:** 5 wrong PINs lock the account for 15 minutes. A correct PIN during the lock is refused. The counter resets on success or after the lock expires.
- **Phone numbers:** Indian mobile, 10 digits starting 6 to 9. `+91` and spaces are accepted and normalised.
- **Setup phrases:** the first phrase in each language is spoken for the five commands. The other accepted variants are kept in `server/src/voice/phrases.ts` for Phase 4 matching.

## What was built
- `server/src/auth/`: `pin.ts` (hash and verify), `session.ts` (JWT, cookie, `requireAuth`), `routes.ts` (login, logout, me, language).
- `server/src/voice/`: `phrases.ts` (five commands in hi, ml, en), `routes.ts` (`GET /api/voice/setup-phrases`, `POST /api/voice/speak`), `tts.ts` (Sarvam Bulbul call).
- Schema: `failedPinAttempts` and `lockedUntil` on User (migration `phase2_auth_lockout`).
- Config: `JWT_SECRET` (required, at least 32 characters; generated into `.env`), auth settings, Sarvam TTS settings.
- Client: `Login`, `LanguagePick`, `Setup` (plays the five phrases in order, shows them as text, falls back to text if voice fails) and a placeholder home.

## Verified
- Tests: 26 pass (auth 14, data 10, health 2). Covers PIN hashing, first login, phone normalisation, wrong PIN count, lockout, unlock after expiry, language, unknown language, session required, logout, phrase list.
- Typecheck, lint and build pass.
- Live run: login, set language, get phrases, logout and session checks all behave as expected. `speak` returns 503 `tts_not_configured` when no key is set.

## Unverified
- **Sarvam Bulbul request and response shape** (`server/src/voice/tts.ts`). The code assumes `POST https://api.sarvam.ai/text-to-speech` with `target_language_code`, `speaker` and `model`, and a response with `audios[0]` (base64). Speaker name `anushka` is also a guess. Check both against Sarvam's docs with your key before the pilot.
- Speech in a real browser (autoplay rules, Malayalam and Hindi voices).

## To run the phase yourself
1. Put your Sarvam key in `VyaparVoice/.env` as `SARVAM_API_KEY=...`. Restart the server.
2. `npm run db:up`, then `npm run dev`. Open the client URL (Vite prints it, normally http://localhost:5173).
3. Log in with a new 10-digit number and a 4-digit PIN, pick a language, and listen to the five phrases.

## Security notes
- The Sarvam key and JWT secret are server-only. The browser only gets the cookie and the API responses.
- The PIN lock is per account. It does not limit attempts across many accounts (rate limiting by IP is not added yet). Add it before any public exposure.
- Cookies are `secure` only in production, so local HTTP works. Pilot deployment needs HTTPS (Phase 9).
