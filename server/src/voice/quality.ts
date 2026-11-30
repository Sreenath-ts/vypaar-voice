import { config } from "../config.js";
import type { Lang } from "./phrases.js";

// Speech quality: Sarvam's language probability is used when it is returned. When a language hint
// is sent, it is not returned, so a heuristic estimates whether the transcript looks like speech.

const SCRIPT: Record<Lang, RegExp> = {
  ml: /[ഀ-ൿ]/u, // Malayalam block
  hi: /[ऀ-ॿ]/u, // Devanagari block
  en: /[A-Za-z]/u,
};

/**
 * 0..1 estimate that the transcript is real speech in the shopkeeper's language(s).
 * Empty or punctuation-only text scores 0. Mixed-language text is fine: the script of the chosen
 * language or Roman letters both count.
 */
export function estimateConfidence(transcript: string, lang: Lang | undefined): number {
  const chars = [...transcript].filter((c) => !/\s/u.test(c));
  if (chars.length === 0) return 0;
  // Digits are speech too: "100" (a price) and "5" (a quantity) are real answers, not noise.
  const letters = chars.filter((c) => /\p{L}|\p{M}|\p{N}/u.test(c));
  const letterShare = letters.length / chars.length;
  if (letters.length < 2 && !/\p{N}/u.test(transcript)) return 0;

  const wordCount = transcript.split(/\s+/u).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
  const inScript = lang ? letters.filter((c) => SCRIPT[lang].test(c) || /[A-Za-z]/.test(c) || /\p{N}/u.test(c)).length / letters.length : 1;
  const scriptScore = lang ? inScript : 1;

  // Short but real phrases ("done") still score well; a single stray letter does not.
  const lengthScore = wordCount >= 1 ? 1 : 0.5;
  return Math.round(Math.min(1, letterShare * scriptScore * lengthScore) * 100) / 100;
}

/** Combines the service's probability (when present) with the heuristic. */
export function speechConfidence(
  transcript: string,
  lang: Lang | undefined,
  languageProbability: number | null,
): number {
  if (typeof languageProbability === "number") {
    return Math.min(languageProbability, estimateConfidence(transcript, lang) || 0);
  }
  return estimateConfidence(transcript, lang);
}

export function isTooNoisy(confidence: number): boolean {
  return confidence < config.thresholds.confidence;
}
