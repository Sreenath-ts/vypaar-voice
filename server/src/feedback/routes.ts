import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../auth/session.js";
import { prisma } from "../db.js";
import { logEvent } from "../log.js";

export const feedbackRouter = Router();
feedbackRouter.use(requireAuth);

const feedbackSchema = z.object({ message: z.string().trim().min(3).max(500) });

/** Free-text feedback from the shop. Stored for the team; the message is never written to the log. */
feedbackRouter.post("/", async (req, res) => {
  const parsed = feedbackSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "invalid_input", message: "Write a few words (3 to 500 characters)" });
    return;
  }
  await prisma.feedback.create({ data: { userId: req.userId!, message: parsed.data.message } });
  logEvent("feedback", { length: parsed.data.message.length });
  res.status(201).json({ ok: true });
});
