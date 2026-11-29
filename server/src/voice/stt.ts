import { config } from "../config.js";

export type Transcript = {
  transcript: string;
  languageCode: string | null;
  /** Sarvam's language_probability, used as the confidence signal (see PHASE3.md). */
  confidence: number | null;
};

/**
 * Sends a WAV clip to Sarvam Saaras v4 and returns the transcript.
 * Response fields verified against the live API: transcript, language_code, language_probability.
 */
export async function transcribe(wav: Buffer, language?: "hi" | "ml" | "en"): Promise<Transcript> {
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(wav)], { type: "audio/wav" }), "utterance.wav");
  form.append("model", config.sarvam.sttModel);
  form.append("mode", "transcribe");
  // Without a hint, Malayalam speech was detected as Kannada in a live test.
  if (language) form.append("language_code", config.sarvam.languageCodes[language]);

  const res = await fetch(config.sarvam.sttUrl, {
    method: "POST",
    headers: { "api-subscription-key": config.sarvam.apiKey },
    body: form,
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`Sarvam STT responded ${res.status}`);

  const body = (await res.json()) as {
    transcript?: string;
    language_code?: string | null;
    language_probability?: number | null;
  };
  return {
    transcript: (body.transcript ?? "").trim(),
    languageCode: body.language_code ?? null,
    confidence: typeof body.language_probability === "number" ? body.language_probability : null,
  };
}
