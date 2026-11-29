import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../auth/session.js";
import { msg } from "./messages.js";
import { AlreadyActiveError, activeSessionFor, handleSilence, handleTurn } from "./engine.js";
import { bestStartGuesses } from "./commands.js";
import { prisma } from "../db.js";
import { logEvent, timed } from "../log.js";

export const sessionRouter = Router();
sessionRouter.use(requireAuth);

const languageField = z.enum(["hi", "ml", "en"]).optional();

const turnSchema = z.object({
  text: z.string().min(1).max(500),
  language: languageField,
});

/** One shopkeeper turn: the words go in, Helper's reply comes out. */
sessionRouter.post("/turn", async (req, res) => {
  const parsed = turnSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "invalid_input" });
    return;
  }
  try {
    const result = await timed("turn", { language: parsed.data.language ?? "auto" }, () =>
      handleTurn(req.userId!, parsed.data.text, parsed.data.language),
    );
    logEvent("turn_result", { command: result.command ?? "none", sessionOpen: result.sessionOpen });
    res.json(result);
  } catch (err) {
    if (err instanceof AlreadyActiveError) {
      res.json({ reply: msg("finishFirst", parsed.data.language ?? "en"), sessionOpen: true });
      return;
    }
    console.error("Turn failed:", err);
    res.status(500).json({ error: "turn_failed", reply: msg("notSaved", parsed.data.language ?? "en") });
  }
});

const silenceSchema = z.object({ language: languageField });

/** The 8-second listen window passed with no speech. */
sessionRouter.post("/silence", async (req, res) => {
  const parsed = silenceSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: "invalid_input" });
    return;
  }
  try {
    res.json(await handleSilence(req.userId!, parsed.data.language));
  } catch (err) {
    console.error("Silence handling failed:", err);
    res.status(500).json({ error: "silence_failed" });
  }
});

const guessSchema = z.object({ text: z.string().max(200).optional() });

/**
 * Best guesses after repeated misheard speech: tap cards. Outside a session, the closest start
 * phrases; inside one, Done and Cancel. Each card sends its text as a turn.
 */
sessionRouter.post("/guesses", async (req, res) => {
  const parsed = guessSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: "invalid_input" });
    return;
  }
  const open = await activeSessionFor(req.userId!);
  if (open) {
    res.json({
      guesses: [
        { label: "Done", text: "done" },
        { label: "Cancel", text: "cancel" },
      ],
    });
    return;
  }
  res.json({ guesses: bestStartGuesses(parsed.data.text ?? "", 3) });
});

/** The last three finished sessions, for the home screen's activity cards. */
sessionRouter.get("/recent", async (req, res) => {
  const rows = await prisma.sessionLog.findMany({
    where: { userId: req.userId! },
    orderBy: { endedAt: "desc" },
    take: 3,
    select: { id: true, summary: true, outcome: true, endedAt: true },
  });
  res.json({ activities: rows });
});

/** The open session, if any (used to restore the screen after a reload). */
sessionRouter.get("/active", async (req, res) => {
  const row = await activeSessionFor(req.userId!);
  res.json({ active: row ? { id: row.id, command: row.command, startedAt: row.startedAt, turns: row.turns } : null });
});
