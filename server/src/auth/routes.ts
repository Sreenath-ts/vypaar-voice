import { Router } from "express";
import { z } from "zod";
import type { Language, User } from "@prisma/client";
import { config } from "../config.js";
import { prisma } from "../db.js";
import { hashPin, verifyPin } from "./pin.js";
import { logEvent } from "../log.js";
import {
  clearSessionCookie,
  issueSessionToken,
  requireAuth,
  setSessionCookie,
} from "./session.js";

export const authRouter = Router();

const phoneSchema = z
  .string()
  .transform((s) => s.replace(/\D/g, "").replace(/^91(?=\d{10}$)/, ""))
  .pipe(z.string().regex(/^[6-9]\d{9}$/, "Enter a 10-digit Indian mobile number"));

const pinSchema = z.string().regex(/^\d{4}$/, "PIN must be 4 digits");

const loginSchema = z.object({ phone: phoneSchema, pin: pinSchema });

const languageSchema = z.object({ language: z.enum(["hi", "ml", "en"]) });

/** What the browser is allowed to see about a user. */
export function publicUser(user: Pick<User, "id" | "phone" | "language" | "shopName">) {
  return {
    id: user.id,
    phone: user.phone,
    shopName: user.shopName,
    language: user.language,
    needsLanguage: user.language === null,
  };
}

authRouter.post("/login", async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "invalid_input", message: parsed.error.issues[0]?.message });
    return;
  }
  const { phone, pin } = parsed.data;

  // First login for a phone number creates the shop account with this PIN.
  let user = await prisma.user.findUnique({ where: { phone } });
  if (!user) {
    user = await prisma.user.create({ data: { phone, pinHash: await hashPin(pin) } });
  }

  const now = new Date();
  if (user.lockedUntil && user.lockedUntil > now) {
    const retryAfterSeconds = Math.ceil((user.lockedUntil.getTime() - now.getTime()) / 1000);
    res.status(423).json({ error: "locked", retryAfterSeconds });
    return;
  }

  // A seeded account has no PIN yet; the first login sets it.
  if (!user.pinHash) {
    user = await prisma.user.update({ where: { id: user.id }, data: { pinHash: await hashPin(pin) } });
  }

  const ok = await verifyPin(pin, user.pinHash!);
  logEvent("login", { outcome: ok ? "ok" : "bad_pin" });
  if (!ok) {
    const attempts = user.failedPinAttempts + 1;
    const locking = attempts >= config.auth.maxPinAttempts;
    await prisma.user.update({
      where: { id: user.id },
      data: {
        failedPinAttempts: locking ? 0 : attempts,
        lockedUntil: locking ? new Date(now.getTime() + config.auth.lockMinutes * 60_000) : null,
      },
    });
    if (locking) {
      res.status(423).json({ error: "locked", retryAfterSeconds: config.auth.lockMinutes * 60 });
      return;
    }
    res.status(401).json({
      error: "invalid_credentials",
      attemptsLeft: config.auth.maxPinAttempts - attempts,
    });
    return;
  }

  if (user.failedPinAttempts > 0 || user.lockedUntil) {
    user = await prisma.user.update({
      where: { id: user.id },
      data: { failedPinAttempts: 0, lockedUntil: null },
    });
  }

  setSessionCookie(res, await issueSessionToken(user.id));
  res.json({ user: publicUser(user) });
});

authRouter.post("/logout", (_req, res) => {
  clearSessionCookie(res);
  res.status(204).end();
});

authRouter.get("/me", requireAuth, async (req, res) => {
  const user = await prisma.user.findUnique({ where: { id: req.userId! } });
  if (!user) {
    clearSessionCookie(res);
    res.status(401).json({ error: "not_logged_in" });
    return;
  }
  res.json({ user: publicUser(user) });
});

authRouter.post("/language", requireAuth, async (req, res) => {
  const parsed = languageSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "invalid_input", message: "Choose hi, ml or en" });
    return;
  }
  const user = await prisma.user.update({
    where: { id: req.userId! },
    data: { language: parsed.data.language as Language },
  });
  res.json({ user: publicUser(user) });
});
