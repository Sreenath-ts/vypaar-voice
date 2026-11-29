import express, { Router } from "express";
import { z } from "zod";
import { config } from "../config.js";
import { requireAuth } from "../auth/session.js";
import { prisma } from "../db.js";
import { setupPhrases, type Lang } from "./phrases.js";
import { speak } from "./tts.js";
import { transcribe } from "./stt.js";
import { understand } from "./understand.js";
import { isTooNoisy, speechConfidence } from "./quality.js";
import { logEvent, timed } from "../log.js";

export const voiceRouter = Router();
voiceRouter.use(requireAuth);

/** The five setup phrases for the shopkeeper's chosen language (or ?language=xx). */
voiceRouter.get("/setup-phrases", async (req, res) => {
  const user = await prisma.user.findUnique({ where: { id: req.userId! } });
  const requested = typeof req.query.language === "string" ? req.query.language : user?.language;
  if (requested !== "hi" && requested !== "ml" && requested !== "en") {
    res.status(400).json({ error: "language_not_set" });
    return;
  }
  res.json({ language: requested, phrases: setupPhrases(requested as Lang) });
});

const speakSchema = z.object({
  text: z.string().min(1).max(500),
  language: z.enum(["hi", "ml", "en"]),
});

/** Speech in: a WAV clip from the browser, returned as text. ~30 s of 16 kHz mono is ~1 MB. */
voiceRouter.post("/transcribe", express.raw({ type: "audio/wav", limit: "5mb" }), async (req, res) => {
  if (!config.sarvam.apiKey) {
    res.status(503).json({ error: "stt_not_configured" });
    return;
  }
  if (!Buffer.isBuffer(req.body) || req.body.length < 44) {
    res.status(400).json({ error: "invalid_input", message: "Send a WAV clip" });
    return;
  }
  const lang = typeof req.query.language === "string" ? req.query.language : undefined;
  const language = lang === "hi" || lang === "ml" || lang === "en" ? lang : undefined;
  try {
    const result = await timed("stt", { language: language ?? "auto" }, () => transcribe(req.body, language));
    const confidence = speechConfidence(result.transcript, language, result.confidence);
    logEvent("stt_result", { confidence, tooNoisy: isTooNoisy(confidence), empty: result.transcript.length === 0 });
    res.json({
      transcript: result.transcript,
      languageCode: result.languageCode,
      confidence,
      tooNoisy: isTooNoisy(confidence),
    });
  } catch (err) {
    console.error("STT failed:", err);
    res.status(502).json({ error: "stt_failed", message: "Sorry, could not hear that. Please say it again." });
  }
});

const understandSchema = z.object({
  text: z.string().min(1).max(500),
  language: z.enum(["hi", "ml", "en"]).optional(),
});

/** Text in: structured intent and items from the understanding model. */
voiceRouter.post("/understand", async (req, res) => {
  const parsed = understandSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "invalid_input" });
    return;
  }
  if (!config.sarvam.apiKey) {
    res.status(503).json({ error: "understanding_not_configured" });
    return;
  }
  try {
    const result = await understand(parsed.data.text, parsed.data.language);
    res.json(result);
  } catch (err) {
    console.error("Understanding failed:", err);
    res.status(502).json({ error: "understanding_failed", message: "Sorry, not saved." });
  }
});

/** Speaks text with Sarvam Bulbul. The API key stays on the server. */
voiceRouter.post("/speak", async (req, res) => {
  const parsed = speakSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "invalid_input" });
    return;
  }
  if (!config.sarvam.apiKey) {
    res.status(503).json({ error: "tts_not_configured", message: "SARVAM_API_KEY is not set" });
    return;
  }
  try {
    const audio = await speak(parsed.data.text, parsed.data.language);
    res.json({ audioBase64: audio, mimeType: "audio/wav" });
  } catch (err) {
    console.error("TTS failed:", err);
    res.status(502).json({ error: "tts_failed", message: "Sorry, could not speak right now" });
  }
});
