// Helpers for the speech acceptance test: adding background noise to a WAV clip, and scoring words.
import { numberWord } from "../src/session/numbers.js";

/** Adds uniform background noise (level 0..1 of full scale) to a 16-bit PCM WAV, keeping its sample rate. */
export function addNoise(wav: Buffer, level: number): Buffer {
  const rate = wav.readUInt32LE(24);
  const dataAt = wav.indexOf(Buffer.from("data"));
  const start = dataAt >= 0 ? dataAt + 8 : 44;
  const samples = Math.floor((wav.length - start) / 2);
  const out = Buffer.alloc(44 + samples * 2);
  // Fresh 44-byte header for mono 16-bit PCM.
  out.write("RIFF", 0);
  out.writeUInt32LE(36 + samples * 2, 4);
  out.write("WAVE", 8);
  out.write("fmt ", 12);
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20);
  out.writeUInt16LE(1, 22);
  out.writeUInt32LE(rate, 24);
  out.writeUInt32LE(rate * 2, 28);
  out.writeUInt16LE(2, 32);
  out.writeUInt16LE(16, 34);
  out.write("data", 36);
  out.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++) {
    const s = wav.readInt16LE(start + i * 2);
    const n = (Math.random() * 2 - 1) * level * 32767;
    out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(s + n))), 44 + i * 2);
  }
  return out;
}

/**
 * Lower-cases, drops punctuation, and writes number words as digits, so "one kilo" and "1 kilo" match.
 * The recogniser writes digits; the reference sentence is written in words.
 */
function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .normalize("NFKC")
    .replace(/[\p{P}\p{S}]/gu, " ")
    .split(/\s+/)
    .filter(Boolean)
    .map((t) => {
      const n = numberWord(t);
      return n === undefined ? t : String(n);
    });
}

/** Word error rate: word edits (substitutions, deletions, insertions) divided by the reference length. */
export function wer(reference: string, hypothesis: string): number {
  const r = tokens(reference);
  const h = tokens(hypothesis);
  if (r.length === 0) return h.length === 0 ? 0 : 1;
  let prev = Array.from({ length: h.length + 1 }, (_, j) => j);
  for (let i = 1; i <= r.length; i++) {
    const curr = [i];
    for (let j = 1; j <= h.length; j++) {
      const cost = r[i - 1] === h[j - 1] ? 0 : 1;
      curr[j] = Math.min((curr[j - 1] ?? 0) + 1, (prev[j] ?? 0) + 1, (prev[j - 1] ?? 0) + cost);
    }
    prev = curr;
  }
  return (prev[h.length] ?? 0) / r.length;
}
