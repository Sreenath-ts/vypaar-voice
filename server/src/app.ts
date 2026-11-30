import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { rateLimit, securityHeaders } from "./security.js";
import { config } from "./config.js";
import { checkDatabase, checkPgvector } from "./db.js";
import { authRouter } from "./auth/routes.js";
import { voiceRouter } from "./voice/routes.js";
import { sessionRouter } from "./session/routes.js";
import { reminderRouter } from "./reminders/routes.js";
import { feedbackRouter } from "./feedback/routes.js";

export function createApp() {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1); // one reverse proxy in front (Caddy/nginx), so the client IP is the real one

  app.use(securityHeaders);
  app.use(cors({ origin: config.server.clientOrigin, credentials: true }));
  app.use(express.json({ limit: "1mb" }));
  app.use(cookieParser());
  // Login is the only place a PIN can be guessed: at most 20 attempts per IP per 15 minutes.
  app.use("/api/auth/login", rateLimit(20, 15 * 60_000));

  app.get("/health", async (_req, res) => {
    const database = await checkDatabase();
    const pgvector = database ? await checkPgvector() : false;
    const ok = database && pgvector;

    res.status(ok ? 200 : 503).json({
      status: ok ? "ok" : "degraded",
      service: "vyaparvoice-server",
      checks: { database, pgvector },
      // Only whether a key is set, never the key itself. The app still runs without it; voice does not.
      voice: { sarvamKeyConfigured: config.sarvam.apiKey.length > 0 },
    });
  });

  app.use("/api/auth", authRouter);
  app.use("/api/voice", voiceRouter);
  app.use("/api/session", sessionRouter);
  app.use("/api/reminders", reminderRouter);
  app.use("/api/feedback", feedbackRouter);

  // Production: the built client is served from the same origin, so the cookie and microphone work
  // without CORS. Any other path falls back to the app shell (single-page app).
  if (process.env.NODE_ENV === "production") {
    const clientDist = fileURLToPath(new URL("../../client/dist", import.meta.url));
    app.use(express.static(clientDist, { index: "index.html", maxAge: "1h" }));
    app.get(/^(?!\/api\/|\/health).*/, (_req, res) => {
      res.sendFile(join(clientDist, "index.html"));
    });
  }

  app.use((_req, res) => {
    res.status(404).json({ error: "not_found" });
  });

  return app;
}
