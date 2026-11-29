import { Router } from "express";
import { requireAuth } from "../auth/session.js";
import { prisma } from "../db.js";
import { dueReminders } from "./due.js";

export const reminderRouter = Router();
reminderRouter.use(requireAuth);

/**
 * Reminders that are due now. Each is returned once and marked DELIVERED, so the client can speak
 * and show it without repeating. Called on app open and periodically while the app is open.
 */
reminderRouter.get("/due", async (req, res) => {
  const due = await dueReminders(req.userId!);
  res.json({ reminders: due.map((r) => ({ id: r.id, text: r.text, dueAt: r.dueAt })) });
});

/** The shop's upcoming reminders (for the screen). */
reminderRouter.get("/upcoming", async (req, res) => {
  const rows = await prisma.reminder.findMany({
    where: { userId: req.userId!, status: "PENDING" },
    orderBy: { dueAt: "asc" },
    take: 10,
  });
  res.json({ reminders: rows.map((r) => ({ id: r.id, text: r.text, dueAt: r.dueAt })) });
});
