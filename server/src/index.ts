import { createApp } from "./app.js";
import { config } from "./config.js";
import { prisma } from "./db.js";

const app = createApp();

const server = app.listen(config.server.port, () => {
  console.log(`VyaparVoice server listening on http://localhost:${config.server.port}`);
});

async function shutdown(signal: string) {
  console.log(`${signal} received, shutting down`);
  server.close();
  await prisma.$disconnect();
  process.exit(0);
}

// Express 4 does not catch errors from async route handlers. Log them instead of crashing the process,
// so one failed database call does not take the whole shop offline.
process.on("unhandledRejection", (reason) => {
  console.error("Unhandled async error (server kept running):", reason instanceof Error ? reason.name : "unknown");
});

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
