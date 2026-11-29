import { config } from "../config.js";
import type { Lang } from "./phrases.js";

/**
 * Calls Sarvam Bulbul v3 text-to-speech and returns base64 audio.
 *
 * UNVERIFIED against the live API: the request body and response shape
 * ({ audios: [base64] }) follow Sarvam's documented TTS endpoint as we understand it.
 * Confirm with a real key before relying on it (see development/PHASE2.md).
 */
export async function speak(text: string, language: Lang): Promise<string> {
  const res = await fetch(config.sarvam.ttsUrl, {
    method: "POST",
    headers: {
      "api-subscription-key": config.sarvam.apiKey,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      text,
      target_language_code: config.sarvam.languageCodes[language],
      speaker: config.sarvam.ttsSpeaker,
      model: config.sarvam.ttsModel,
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    throw new Error(`Sarvam TTS responded ${res.status}`);
  }
  const body = (await res.json()) as { audios?: string[] };
  const audio = body.audios?.[0];
  if (!audio) throw new Error("Sarvam TTS returned no audio");
  return audio;
}
