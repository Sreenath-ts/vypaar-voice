# Phase 7 — Home screen and cyberpunk UI

Status: **built and checked** at 375 px in the browser: layout, colours, the home screen, the login screen, and no horizontal scroll. Typecheck, lint, build and 77 server tests pass. Phase 8 (multilingual QA) is next.

## What was built
- **Theme** (`client/src/index.css`): dark background with faint cyan and magenta glows, neon tokens, "neon-card" and "neon-button" styles, and no horizontal scroll on phones. Dark only, as decided for the pilot.
- **Fonts** (`client/index.html`): Orbitron for the title; Noto Sans, Noto Sans Devanagari and Noto Sans Malayalam for text, so Hindi and Malayalam render properly.
- **Orb** (`client/src/ui/Orb.tsx`): a glowing sphere. It breathes while listening, pulses faster and turns magenta while recording, spins a ring while thinking, and sends out three ripples while speaking. Tapping it wakes Helper, as the spec asks. Motion is switched off for users who prefer reduced motion.
- **Home screen** (`client/src/App.tsx`): title and logout at the top, the orb in the centre, the hint "Say 'Hey Jarvis'" (or "Tap the orb to start" before the first start), and the status line. Under the orb: the transcript, tap-card guesses, the sales card, and a short history.
- **Recent activity** (`client/src/ui/Activity.tsx`): the last three finished sessions as neon cards, with "Saved" or "Cancelled" and the time. Served by `GET /api/session/recent`. The list reloads when a session closes and every 20 seconds.
- **Login, language and setup screens**: the same palette and type. Language choices are neon cards.

## Verified
- **At 375 px:** the home screen and login screen fit the width; `scrollWidth` equals `clientWidth`, so there is no sideways scroll.
- **Screenshots:** the home screen with the orb and three activity cards, and the login screen.
- **Orb states:** the speaking classes were applied in the browser, and the three ripple rings exist. The screenshot caught the orb at rest, so the **motion itself is confirmed only in the CSS, not by watching it move**. Check it on a phone.
- Typecheck, lint, build pass; server tests pass (77).

## Decisions taken (defaults, confirm or change)
- **Hint text** is "Say 'Hey Jarvis'" once Helper is listening, since the wake phrase is still the stand-in. The custom wake word will change it.
- **Activity cards show the model's summary.** Summaries are written in English, so the cards are in English too. A Malayalam or Hindi summary would need a change to the summary prompt.
- **Only three cards**, as the spec says. There is no detail view yet.
- **Dark only**, no theme switch.

## Known gaps
- **The orb's motion is not watched frame by frame** (see above).
- **The newest activity card can take 10–20 seconds to appear**, because the summary is saved in the background.
- **Reminder notifications** are a spoken line and an in-app line only. No phone notification yet.
- **Fonts load from Google Fonts**. On a phone without internet the text falls back to system fonts, and Malayalam or Hindi may show as boxes until the font is cached.
- **The sales card** from Phase 5 is shown under the orb, not in its own panel.
