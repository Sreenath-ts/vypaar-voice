# Phase 6 — Error handling and robustness

Status: **built and verified** for noise, retries with tap cards, the false-wake timeout, and "not saved" messages (tested through a simulated microphone). The accent fallback was checked live with the model. Server tests: 77 pass. Typecheck, lint and build pass. Phase 7 (the home screen and the cyberpunk UI) is next.

## What was built
- **Confidence** (`server/src/voice/quality.ts`): the speech-to-text response does not give a confidence score when a language hint is sent, so a heuristic is used. It checks that the transcript has real letters in the shopkeeper's script (Roman letters are accepted too, since shops mix languages). Empty, punctuation-only, and single-letter transcripts score 0. When the service does return a language probability, it is used as well.
- **Too noisy** (`/api/voice/transcribe`): returns `confidence` and `tooNoisy` (below 0.6, set in config). The client says "Too noisy, please say it again." on the first miss.
- **Best guesses** (`POST /api/session/guesses`): after a second miss in a row, Helper shows tap cards. Outside a session these are the three closest start phrases. Inside a session they are "Done" and "Cancel". Tapping a card sends its text as a turn. Any successful turn clears the cards.
- **Accent fallback** (`resolveProduct` in `session/llm.ts`): when spelling and aliases find nothing, the model picks a product from the shop's own list. It may not return a name that is not in the list.
- **False wake**: after "Yes?", Helper waits 5 seconds for a command and then returns to idle with "I did not hear anything."
- **Not saved**: a failed turn, a failed commit, or a failed speech-to-text call says "Sorry, not saved." or "Sorry, could not hear that. Please say it again." Helper never says a save happened before the database confirms it.
- **Test setup**: server test files run one at a time, with a longer timeout, because they share one database and the embedding model loads on first use.

## Verified
- **Simulated microphone** (real code path; the browser has no microphone):
  - Noise gives "Too noisy, please say it again."
  - A second noise gives "Did you mean one of these? Tap one." with three cards.
  - Tapping "New bill, take note" opened a billing session and cleared the cards.
  - Saying nothing after the wake phrase returned to idle after exactly 5.0 seconds.
- **Live with the Sarvam model**: "nariyal tel" → Coconut Oil; "velichenna" → Coconut Oil; "chawal" → Rice; "petrol" → no match. The model did not invent a product for "petrol".
- **Tests**: quality scoring, guess cards, and the resolver (a valid pick is accepted, a name outside the list is refused, "no product" is accepted).

## Decisions taken (defaults, confirm or change)
- **Noise threshold** is 0.6 (from the spec). It has not been tuned with real shop noise.
- **Two misses before the cards.** One miss only asks again.
- **Cards after noise** are the closest start phrases, not product guesses, because the transcript is usually too garbled to match a product.
- **No automatic retry of a failed save.** Helper says "Sorry, not saved." and the shopkeeper says the command again. (This was an open question in the discussion points.)

## What changed from the first approach
- **Embedding matching for accents was tried and removed.** The model ranked "nariyal tel" nearest to Rice (0.796 against 0.762 for Coconut Oil), so it did not find the product. The model-based resolver does, and it is kept on a short, safe list.

## Known gaps
- **The heuristic confidence** is a stand-in until the service gives a usable score with a language hint. Garbled but letter-filled text can pass.
- **Noise was tested with white noise only.** Real shop noise (talk, fans, traffic) may produce different transcripts.
- **Accent matching depends on the model.** Each lookup that misses the catalogue costs one model call.
- **Tap cards inside a session** offer only Done and Cancel. Product choices in a bill still use the spoken "X or Y?" question.
