// openWakeWord detector running in the browser with onnxruntime-web.
// Mirrors the pipeline in openWakeWord 0.5.1 (utils.py and model.py):
//   raw 16 kHz audio (int16 values) -> melspectrogram -> x/10 + 2
//   -> embedding per 76-frame window (one per 8 new frames)
//   -> wake-word model over the last 16 embeddings -> score in [0, 1].
// Frame math: one 1280-sample chunk (80 ms) gives 8 new mel frames and one embedding.

import * as ort from "onnxruntime-web";

export const CHUNK_SAMPLES = 1280; // 80 ms at 16 kHz
const CONTEXT_SAMPLES = 480; // left context so the mel model sees 1760 samples
const MEL_BINS = 32;
const MEL_WINDOW = 76;
const MEL_HOP = 8;
const EMB_DIM = 96;
const WAKE_FRAMES = 16;
const WARMUP_CHUNKS = 5; // openWakeWord ignores the first 5 predictions

export type ModelUrls = { melspectrogram: string; embedding: string; wakeword: string };

export class WakeWordDetector {
  private melSession: ort.InferenceSession;
  private embSession: ort.InferenceSession;
  private wakeSession: ort.InferenceSession;
  private context = new Float32Array(CONTEXT_SAMPLES);
  private melFrames: Float32Array[] = [];
  private embeddings: Float32Array[] = [];
  private chunksSeen = 0;

  private constructor(
    mel: ort.InferenceSession,
    emb: ort.InferenceSession,
    wake: ort.InferenceSession,
  ) {
    this.melSession = mel;
    this.embSession = emb;
    this.wakeSession = wake;
  }

  static async load(urls: ModelUrls): Promise<WakeWordDetector> {
    // WASM files are copied to /ort by scripts/copy-ort.mjs. One thread avoids the
    // cross-origin isolation headers that multi-threaded WASM would need.
    // Dev only: Vite rewrites the ORT loader's import, so load it from jsDelivr at the same pinned version.
    ort.env.wasm.wasmPaths = import.meta.env.DEV
      ? "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/"
      : "/ort/";
    ort.env.wasm.numThreads = 1;
    const options: ort.InferenceSession.SessionOptions = { executionProviders: ["wasm"] };
    const [mel, emb, wake] = await Promise.all([
      ort.InferenceSession.create(urls.melspectrogram, options),
      ort.InferenceSession.create(urls.embedding, options),
      ort.InferenceSession.create(urls.wakeword, options),
    ]);
    const detector = new WakeWordDetector(mel, emb, wake);
    await detector.warmUp();
    return detector;
  }

  /**
   * Fills the feature buffers with ~4 s of low-level noise, as openWakeWord does on start-up,
   * so embeddings are available from the first real chunk. Prediction counting restarts after.
   */
  async warmUp() {
    const noiseChunks = 50; // 50 x 80 ms = 4 s
    for (let n = 0; n < noiseChunks; n++) {
      const noise = new Float32Array(CHUNK_SAMPLES);
      for (let i = 0; i < CHUNK_SAMPLES; i++) noise[i] = Math.floor(Math.random() * 2000) - 1000;
      await this.push(noise);
    }
    this.chunksSeen = 0;
  }

  /** Clears the audio history and warms up again (call when the mic restarts). */
  async reset() {
    this.context = new Float32Array(CONTEXT_SAMPLES);
    this.melFrames = [];
    this.embeddings = [];
    this.chunksSeen = 0;
    await this.warmUp();
  }

  /**
   * Feeds one 1280-sample chunk. `samples` holds int16-scale values (not normalised).
   * Returns the wake-word score for this chunk, or 0 while warming up.
   */
  async push(samples: Float32Array): Promise<number> {
    if (samples.length !== CHUNK_SAMPLES) {
      throw new Error(`Expected ${CHUNK_SAMPLES} samples, got ${samples.length}`);
    }

    // 1. Mel spectrogram over context + chunk, keeping the 8 newest frames.
    const input = new Float32Array(CONTEXT_SAMPLES + CHUNK_SAMPLES);
    input.set(this.context, 0);
    input.set(samples, CONTEXT_SAMPLES);
    this.context = samples.slice(CHUNK_SAMPLES - CONTEXT_SAMPLES);

    const melOut = await this.melSession.run({
      input: new ort.Tensor("float32", input, [1, input.length]),
    });
    const melData = melOut[Object.keys(melOut)[0]!]!.data as Float32Array;
    const frameCount = melData.length / MEL_BINS;
    for (let f = Math.max(0, frameCount - MEL_HOP); f < frameCount; f++) {
      const frame = new Float32Array(MEL_BINS);
      for (let b = 0; b < MEL_BINS; b++) frame[b] = melData[f * MEL_BINS + b]! / 10 + 2;
      this.melFrames.push(frame);
    }
    if (this.melFrames.length > MEL_WINDOW + MEL_HOP) {
      this.melFrames.splice(0, this.melFrames.length - (MEL_WINDOW + MEL_HOP));
    }

    // 2. One embedding per new chunk, from the last 76 mel frames.
    if (this.melFrames.length >= MEL_WINDOW) {
      const window = new Float32Array(MEL_WINDOW * MEL_BINS);
      const frames = this.melFrames.slice(-MEL_WINDOW);
      frames.forEach((frame, i) => window.set(frame, i * MEL_BINS));
      const embOut = await this.embSession.run({
        input_1: new ort.Tensor("float32", window, [1, MEL_WINDOW, MEL_BINS, 1]),
      });
      const embData = embOut[Object.keys(embOut)[0]!]!.data as Float32Array;
      this.embeddings.push(embData.slice(0, EMB_DIM));
      if (this.embeddings.length > 120) this.embeddings.splice(0, this.embeddings.length - 120);
    }

    this.chunksSeen++;
    if (this.embeddings.length < WAKE_FRAMES || this.chunksSeen <= WARMUP_CHUNKS) return 0;

    // 3. Wake-word model over the last 16 embeddings.
    const flat = new Float32Array(WAKE_FRAMES * EMB_DIM);
    this.embeddings.slice(-WAKE_FRAMES).forEach((e, i) => flat.set(e, i * EMB_DIM));
    const wakeInput = this.wakeSession.inputNames[0]!;
    const wakeOut = await this.wakeSession.run({
      [wakeInput]: new ort.Tensor("float32", flat, [1, WAKE_FRAMES, EMB_DIM]),
    });
    const scoreData = wakeOut[Object.keys(wakeOut)[0]!]!.data as Float32Array;
    return scoreData[0] ?? 0;
  }
}
