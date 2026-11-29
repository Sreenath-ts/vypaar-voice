# Phase 3 — Voice pipeline (wake word, speech-to-text, understanding, speech out)

Status: **built and verified** for the wake word (in a real browser, against Sarvam-generated speech), speech-to-text, understanding, and speech output. The live microphone path (tap, chime, record, reply in the UI) is built but **not yet tested with a real microphone**. Phase 4 is next.

## What was built
- **Wake word (browser):** `client/src/voice/wakeWord.ts`. openWakeWord pipeline on onnxruntime-web: mel spectrogram, embedding, then the wake model. Threshold 0.6 (`client/src/config.ts`). Stand-in model: `hey_jarvis_v0.1.onnx`. Wake phrase shown to the user: "Hey Jarvis".
- **Microphone:** `client/src/voice/audio.ts`. 16 kHz mono, 80 ms chunks, resampling if the browser ignores the requested rate, WAV encoding.
- **Voice panel:** `client/src/voice/VoicePanel.tsx`. Tap to start. On a wake (voice or tap): chime, "Yes?", record until 1.2 s of silence (max 8 s, gives up after 6 s of silence), then transcribe and understand. Shows the transcript and the structured result.
- **Speech in:** `POST /api/voice/transcribe` (Sarvam Saaras v4, language hint from the shopkeeper's language).
- **Understanding:** `POST /api/voice/understand` (Sarvam chat, intent + items as validated JSON).
- **Speech out:** `POST /api/voice/speak` (Sarvam Bulbul v3, speaker `aditya`). Verified live.
- **Model fetch:** `scripts/fetch_wake_models.py` puts the three models into `client/public/models` from the official openWakeWord 0.5.1 wheel. Models are git-ignored; run the script on a fresh clone.

## Verified live (with your key)
- **Bulbul v3 TTS:** `{request_id, audios: [base64]}` as coded. Speaker `aditya` scored best for the wake phrase in tests.
- **Saaras v4 STT:** returns `transcript`, `language_code`, `language_probability`.
  - Without a language hint, Malayalam speech was detected as **Kannada** (`kn-IN`). With `language_code=ml-IN` the Malayalam transcript was correct. The server now passes the language hint.
- **sarvam-30b is deprecated** (API error: "Model 'sarvam-30b' has been deprecated; use sarvam-105b"). The code uses **`sarvam-105b`** with `reasoning_effort: "low"`. Its output on a Malayalam billing sentence: `sugar 1 kilo`, `biscuit 3 packet`, both correct. Config keeps the name so you can change it.
- **Wake word in the browser (dev build):** scores for Sarvam-generated "Hey Jarvis" clips: aditya 0.998, priya 0.61, shubh 0.98; a non-wake clip ("Hey Zavis") 0.01. The official Python package gives 0.998 for aditya, so the browser pipeline matches it on that clip.

## Bugs found and fixed while testing
1. **Wake word never fired on short clips:** openWakeWord starts with ~4 s of warm-up audio so embeddings exist from the first chunk. My first version waited for real audio, so the score stayed 0 on short clips. Fixed by the same warm-up (`warmUp()`, also run on `reset()`).
2. **Vite and onnxruntime:** Vite refuses to import files from `public/`, and onnxruntime imports its loader at runtime. Dev mode now loads the runtime from jsDelivr at the pinned version (1.31.1). Production serves it from `/ort/`, copied by `scripts/copy-ort.mjs`.

## Not verified yet
- **Real microphone** on a phone or laptop, including the browser's permission prompt and autoplay rules for the chime and "Yes?".
- **Wake word on real shopkeepers' voices** and in a noisy shop. Threshold 0.6 was set from the spec, not tuned. The custom `helper.onnx` replaces the stand-in later.
- **Production bundle wake test:** the detector was tested in the dev build. The production bundle uses the same code with the local `/ort/` path, but the browser test was not repeated against it.
- **Speech-in confidence:** with a language hint, Sarvam returns no `language_probability`, so the 0.6 "too noisy" check has no signal yet (Phase 6).
- **Latency:** `sarvam-105b` reasons before answering. Typical latency is not measured yet.

## Decisions taken (defaults, confirm or change)
- **Understanding model:** `sarvam-105b`, not `sarvam-30b` (deprecated).
- **Speaker:** `aditya` (best wake score in tests; the spec does not name a voice).
- **Recording end:** 1.2 s silence; speech level 0.02 normalised RMS. Needs tuning in a noisy shop (Phase 6).
- **Speech-in language:** the shopkeeper's chosen language is the hint. Mixed sentences still work, as the Malayalam test showed.
- **Confidence proxy:** `language_probability` when no hint is sent; none when a hint is sent.

## How to try it
1. Set `SARVAM_API_KEY` in `.env` (done), run `python scripts/fetch_wake_models.py` once, then `npm run db:up`, `npm run dev`.
2. Log in, go to the home screen, tap the circle to start listening, then say "Hey Jarvis" (or tap the circle again to wake Helper). Speak a command, e.g. "sugar oru kilo, biscuit moonu packet".
