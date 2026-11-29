import { prisma } from "../db.js";

/**
 * Marks due reminders as delivered and returns them. The update is conditional on the status still being
 * PENDING, so two open tabs cannot both deliver the same reminder.
 */
export async function dueReminders(userId: string, now = new Date()) {
  const candidates = await prisma.reminder.findMany({
    where: { userId, status: "PENDING", dueAt: { lte: now } },
    orderBy: { dueAt: "asc" },
  });
  const delivered = [];
  for (const r of candidates) {
    const result = await prisma.reminder.updateMany({
      where: { id: r.id, status: "PENDING" },
      data: { status: "DELIVERED", deliveredAt: now },
    });
    if (result.count === 1) delivered.push(r);
  }
  return delivered;
}
