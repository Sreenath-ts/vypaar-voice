// Shared pieces for the voice loop: utterance capture, playback and the wake chime.

import { RECORDING } from "../config";
import { encodeWav, rms } from "./audio";
import { CHUNK_SAMPLES } from "./wakeWord";

const CHUNK_MS = (CHUNK_SAMPLES / 16_000) * 1000; // 80 ms

/** Plays a short two-tone chime so the shopkeeper knows Helper heard the wake word. */
export function chime() {
  const ctx = new AudioContext();
  [880, 1320].forEach((freq, i) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, ctx.currentTime + i * 0.12);
    gain.gain.exponentialRampToValueAtTime(0.2, ctx.currentTime + i * 0.12 + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + i * 0.12 + 0.1);
    osc.connect(gain).connect(ctx.destination);
    osc.start(ctx.currentTime + i * 0.12);
    osc.stop(ctx.currentTime + i * 0.12 + 0.12);
  });
  setTimeout(() => void ctx.close(), 400);
}

/** Plays base64 audio and resolves when it finishes (or cannot start). */
export function playBase64(audioBase64: string, mimeType: string): Promise<void> {
  return new Promise((resolve) => {
    const audio = new Audio(`data:${mimeType};base64,${audioBase64}`);
    audio.onended = () => resolve();
    audio.onerror = () => resolve();
    audio.play().catch(() => resolve());
  });
}

/**
 * Collects one utterance: ends on silence after speech, at the length cap, or when
 * nothing is said for `noSpeechMs`. A null result means no speech was heard.
 */
export class Utterance {
  private chunks: Float32Array[] = [];
  private elapsedMs = 0;
  private speechMs = 0;
  private silentMs = 0;
  private heardSpeech = false;
  private done: (wav: ArrayBuffer | null) => void = () => undefined;
  readonly finished: Promise<ArrayBuffer | null>;

  private watchdog: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly noSpeechMs: number = RECORDING.noSpeechMs) {
    this.finished = new Promise((resolve) => (this.done = resolve));
    // Wall-clock guard: if audio stops arriving (hidden tab, device stall), the utterance still ends.
    this.watchdog = setTimeout(() => this.forceEnd(), Math.max(this.noSpeechMs, RECORDING.maxMs) + 2000);
  }

  private forceEnd() {
    if (this.heardSpeech) this.finish();
    else this.done(null);
  }

  /** Returns true when the utterance is complete. */
  push(chunk: Float32Array): boolean {
    this.chunks.push(chunk);
    this.elapsedMs += CHUNK_MS;
    const level = rms(chunk) / 32767;
    if (level >= RECORDING.speechRms) {
      this.heardSpeech = true;
      this.silentMs = 0;
    } else {
      this.silentMs += CHUNK_MS;
    }

    if (this.heardSpeech) this.speechMs += CHUNK_MS;
    if (this.heardSpeech && this.silentMs >= RECORDING.endSilenceMs) return this.finish();
    // The length cap counts from the first word, not from the start of the listen window.
    if (this.heardSpeech && this.speechMs >= RECORDING.maxMs) return this.finish();
    if (!this.heardSpeech && this.elapsedMs >= this.noSpeechMs) {
      if (this.watchdog) clearTimeout(this.watchdog);
      this.watchdog = null;
      this.done(null);
      return true;
    }
    return false;
  }

  /** Ends the utterance at once with no result (used when the shopkeeper puts Helper to sleep). */
  cancel() {
    if (this.watchdog) clearTimeout(this.watchdog);
    this.watchdog = null;
    this.done(null);
  }

  private finish(): boolean {
    if (this.watchdog) clearTimeout(this.watchdog);
    this.watchdog = null;
    const total = this.chunks.reduce((n, c) => n + c.length, 0);
    const joined = new Float32Array(total);
    let offset = 0;
    for (const c of this.chunks) {
      joined.set(c, offset);
      offset += c.length;
    }
    this.done(this.heardSpeech ? encodeWav(joined) : null);
    return true;
  }
}
