// Client-side settings. Only non-secret values belong here; keys stay on the server.

export const WAKE = {
  modelUrls: {
    melspectrogram: "/models/melspectrogram.onnx",
    embedding: "/models/embedding_model.onnx",
    wakeword: "/models/hey_jarvis_v0.1.onnx", // dev stand-in; replaced by the custom wake word
  },
  threshold: 0.6,
  phraseHint: "Hey Jarvis", // stand-in phrase until the custom wake word replaces it
};

export const RECORDING = {
  speechRms: 0.02, // normalised level counted as speech (tune in a noisy shop; Phase 6)
  endSilenceMs: 1200, // silence after speech that ends an utterance
  maxMs: 8000, // hard cap on one utterance
  noSpeechMs: 5000, // false wake: no command within 5 s after "Yes?" returns to idle
  listenWindowMs: 30000, // after each command, listen this long for the next one without the wake word
  joinWindowMs: 4000, // a sentence that ends on an unfinished word ("വില") waits this long for the rest
};
