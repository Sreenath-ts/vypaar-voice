import { describe, expect, it, vi } from "vitest";

// The config module reads env at import time; provide a test DATABASE_URL.
process.env.DATABASE_URL ??= "postgresql://test:test@localhost:5432/test";

vi.mock("./db.js", () => ({
  checkDatabase: vi.fn(async () => true),
  checkPgvector: vi.fn(async () => true),
  prisma: { $disconnect: vi.fn() },
}));

const { createApp } = await import("./app.js");
const request = (await import("supertest")).default;

describe("GET /health", () => {
  it("returns ok when database and pgvector are available", async () => {
    const res = await request(createApp()).get("/health");
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      status: "ok",
      checks: { database: true, pgvector: true },
    });
  });

  it("returns 404 JSON for unknown routes", async () => {
    const res = await request(createApp()).get("/nope");
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "not_found" });
  });
});
