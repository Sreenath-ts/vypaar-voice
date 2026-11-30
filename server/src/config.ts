import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { z } from "zod";

// Load the repo-root .env (VyaparVoice/.env), wherever the process was started from.
dotenv.config({ path: fileURLToPath(new URL("../../.env", import.meta.url)) });

/**
 * Single source of truth for keys, model names and thresholds.
 * Values come from the environment (.env at the repo root) with safe defaults
 * for everything that is not a secret.
 */
const envSchema = z.object({
  PORT: z.coerce.number().int().positive().default(4000),
  CLIENT_ORIGIN: z.string().url().default("http://localhost:5173"),
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  SARVAM_API_KEY: z.string().default(""),
  JWT_SECRET: z.string().min(32, "JWT_SECRET must be at least 32 characters"),
});

const env = envSchema.parse(process.env);

export const config = {
  server: {
    port: env.PORT,
    clientOrigin: env.CLIENT_ORIGIN,
  },
  database: {
    url: env.DATABASE_URL,
  },
  auth: {
    // Secret: signs the session cookie. Never sent to the browser.
    jwtSecret: env.JWT_SECRET,
    sessionHours: 12,
    maxPinAttempts: 5, // wrong PINs before the account is locked
    lockMinutes: 15,
    cookieName: "vv_session",
  },
  sarvam: {
    // Secret: used only by server code, never sent to the browser.
    apiKey: env.SARVAM_API_KEY,
    sttModel: "saaras:v4", // Saaras v4 speech to text
    // Understanding model. The spec named sarvam-30b, but Sarvam now reports it as deprecated.
    // sarvam-105b works with reasoning_effort "low".
    llmModel: "sarvam-105b",
    ttsModel: "bulbul:v3", // Bulbul v3 speech
    ttsUrl: "https://api.sarvam.ai/text-to-speech", // UNVERIFIED: confirm request shape with a live key
    ttsSpeaker: "aditya", // Bulbul v3 speaker; "aditya" scored best on the Hey Jarvis test clips
    sttUrl: "https://api.sarvam.ai/speech-to-text",
    chatUrl: "https://api.sarvam.ai/v1/chat/completions",
    languageCodes: { hi: "hi-IN", ml: "ml-IN", en: "en-IN" } as const,
  },
  embeddings: {
    model: "multilingual-e5-base",
    hfModel: "Xenova/multilingual-e5-base", // ONNX build of multilingual-e5-base (q8)
    dimensions: 768,
    memoryTopK: 5, // similar past sessions retrieved before each reply
  },
  session: {
    listenWindowMs: 30_000, // already in timing; kept here for the session engine
    startFuzzyMin: 0.8, // similarity for a start command without an exact phrase match
    llmStartFallback: true,
  },
  thresholds: {
    wakeWord: 0.6, // openWakeWord score for the wake phrase (dev model: hey_jarvis.onnx)
    confidence: 0.6, // below this: "Too noisy, please say it again."
    productMatch: 0.75, // name or alias similarity needed to pick a product outright
    productCandidate: 0.6, // similarity needed to offer a product as a candidate
  },
  timing: {
    listenWindowMs: 30_000, // after each command, listen this long for the next one without the wake word
    falseWakeMs: 5_000, // no command after wake -> back to idle
    doneCheckMs: 6_000, // silence in a sales report -> "Are we done?"
  },
} as const;

export type Config = typeof config;
