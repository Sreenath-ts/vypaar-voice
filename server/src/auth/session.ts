import { SignJWT, jwtVerify } from "jose";
import type { Request, Response, NextFunction } from "express";
import { config } from "../config.js";

const key = new TextEncoder().encode(config.auth.jwtSecret);

/** Issues a signed session token for a user. */
export async function issueSessionToken(userId: string): Promise<string> {
  return new SignJWT({})
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime(`${config.auth.sessionHours}h`)
    .sign(key);
}

/** Returns the user id if the token is valid and unexpired, otherwise null. */
export async function verifySessionToken(token: string): Promise<string | null> {
  try {
    const { payload } = await jwtVerify(token, key, { algorithms: ["HS256"] });
    return typeof payload.sub === "string" ? payload.sub : null;
  } catch {
    return null;
  }
}

export function setSessionCookie(res: Response, token: string) {
  res.cookie(config.auth.cookieName, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: config.auth.sessionHours * 60 * 60 * 1000,
    path: "/",
  });
}

export function clearSessionCookie(res: Response) {
  res.clearCookie(config.auth.cookieName, { path: "/" });
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      userId?: string;
    }
  }
}

/** Rejects requests without a valid session cookie. Sets req.userId otherwise. */
export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const token = req.cookies?.[config.auth.cookieName] as string | undefined;
  const userId = token ? await verifySessionToken(token) : null;
  if (!userId) {
    res.status(401).json({ error: "not_logged_in" });
    return;
  }
  req.userId = userId;
  next();
}
