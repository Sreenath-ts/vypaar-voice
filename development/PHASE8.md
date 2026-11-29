# Phase 8 — Multilingual QA and acceptance

Status: **automated acceptance passes 87 of 87 checks** in Hindi, Malayalam and English, against the live Sarvam services. This is a strong machine check. It is **not** a substitute for testing with real shopkeepers and native speakers, which has not happened yet. Phase 9 (pilot) needs that first.

## How it is run
`cd server && npm run acceptance` (writes `server/acceptance/last-run.json`). It creates three test shops, one per language, with the seed catalogue, and removes them at the end.

Per language (29 checks each):
- **Starts (5):** each of the five start phrases opens the right command, and a cancel closes it.
- **Add product (3):** items read back; "complete" saves them (product priced 30 rupees is in the inventory); a cancelled add saves nothing.
- **Update product (2):** the change reads back; saved, the price is 35.
- **Billing (4):** items read back; "total override" shows the new total; saved with the override total (60, against items of 70); a cancelled bill writes nothing.
- **Sales (1):** "today's sale" answers with figures.
- **Reminder (7):** asks what to remind, asks when, reads back the time, saves, fires when due, is delivered only once, and the reminder is spoken in the shop's language.
- **Memory (2):** a similar question recalls earlier sessions; every finished session is stored.
- **Speech (5):** the native-script sentences are spoken with Sarvam's voice, transcribed back, and scored by word error rate (WER). Clean and noisy versions of the items sentence are scored. A WER of 50% or less passes.

## Results
| Language | Checks | Passed | Speech WER (start / items / items noisy / done / cancel) |
|---|---|---|---|
| English | 29 | 29 | 50% / 0% / 0% / 0% / 0% |
| Hindi | 29 | 29 | 0% / 0% / 0% / 0% / 0% |
| Malayalam | 29 | 29 | 0% / 17% / 33% / 0% / 0% |

## Bugs found by the acceptance run and fixed
1. **A total above the items was accepted** ("Make it 100" on a bill of 70). The confirm message then showed a negative discount, and saving failed. The flow now refuses a total above the items and asks for a lower one, in each language.
2. **The word-error scorer counted "one" against "1"**, so spoken numbers looked like errors. The scorer now writes number words as digits. The recogniser already writes digits.
3. **Two test sentences were wrong** (Hindi "pachees" is 25, not 30), and the English override was higher than the items. Corrected. Hindi "saath" (60) and Malayalam "arubathu" (60) were added to the number words.

Fixes 2 and 3 were in the test, not the product. Fix 1 was a real product bug.

## What this does not prove
- **Native speakers did not write or check the sentences.** I wrote the Hindi and Malayalam text, and the same team wrote the Hindi and Malayalam reply wording. A native speaker must review both before the pilot.
- **The speech test uses synthetic speech and synthetic noise.** A recording of a real shopkeeper, in a real shop, has not been tested. The noise is uniform white noise, which is easier than shop noise.
- **Only the English wake phrase was tested.** "Hey Jarvis" was tested with English-language voices. The Hindi and Malayalam voices saying it, and the custom wake word, are not tested.
- **The microphone loop was tested in Malayalam only** (Phase 4 and 6). Hindi and English through a real or simulated microphone are not yet done.
- **Start-phrase speech checks** passed the start phrase's word error rate in English at 50% ("Newbill" for "New bill"), so the start detector depends on fuzzy matching in that case. The command still opened in the text test.
- **Acceptance threshold for speech is 50% WER**, a lenient bar chosen to flag only clear failures. A real target should be set after the pilot data is in.
- **Reminder time** was checked for "tomorrow 10 am", "kal subah das baje" and "naale raavile pathu manikku". Other phrasings are not covered.

## Next steps before the pilot
1. A native speaker reviews `server/acceptance/packs.ts` and the Hindi and Malayalam wording in `session/flowText.ts` and `session/messages.ts`.
2. Record a few real shopkeepers (and one in a noisy shop) and run them through the same speech measurement.
3. Run the microphone loop in Hindi and English.
4. Test the custom wake word when it is ready, and "Hey Jarvis" spoken in each language.
