import { afterAll, beforeAll, describe, expect, it } from "vitest";
import supertest from "supertest";

const { hashPin, verifyPin } = await import("./pin.js");
const { createApp } = await import("../app.js");
const { prisma } = await import("../db.js");

// Phones used only by these tests. Cleaned up before and after the run.
const PHONE = "9111000001";
const OTHER_PHONE = "9111000002";

async function cleanup() {
  await prisma.user.deleteMany({ where: { phone: { in: [PHONE, OTHER_PHONE] } } });
}

describe("PIN hashing", () => {
  it("verifies the right PIN and rejects a wrong one", async () => {
    const stored = await hashPin("4821");
    expect(stored.startsWith("scrypt$")).toBe(true);
    expect(await verifyPin("4821", stored)).toBe(true);
    expect(await verifyPin("4822", stored)).toBe(false);
  });

  it("never stores the PIN in plain text", async () => {
    const stored = await hashPin("1234");
    expect(stored).not.toContain("1234");
  });

  it("rejects a malformed stored hash", async () => {
    expect(await verifyPin("1234", "plain-text")).toBe(false);
  });
});

describe("auth API (database)", () => {
  const app = createApp();

  beforeAll(cleanup);
  afterAll(async () => {
    await cleanup();
    await prisma.$disconnect();
  });

  it("first login creates the account and sets a session cookie", async () => {
    const agent = supertest.agent(app);
    const res = await agent.post("/api/auth/login").send({ phone: PHONE, pin: "4821" });
    expect(res.status).toBe(200);
    expect(res.body.user.needsLanguage).toBe(true);
    expect(res.headers["set-cookie"]?.[0]).toMatch(/vv_session=.*HttpOnly/i);

    const me = await agent.get("/api/auth/me");
    expect(me.status).toBe(200);
    expect(me.body.user.phone).toBe(PHONE);
  });

  it("accepts a phone with +91 and spaces as the same account", async () => {
    const res = await supertest(app)
      .post("/api/auth/login")
      .send({ phone: "+91 91110 00001", pin: "4821" });
    expect(res.status).toBe(200);
    expect(res.body.user.phone).toBe(PHONE);
  });

  it("rejects a wrong PIN and counts attempts left", async () => {
    const res = await supertest(app).post("/api/auth/login").send({ phone: PHONE, pin: "0000" });
    expect(res.status).toBe(401);
    expect(res.body).toMatchObject({ error: "invalid_credentials", attemptsLeft: 4 });
  });

  it("locks the account after five wrong PINs, even with the right PIN", async () => {
    const agent = supertest(app);
    for (let i = 0; i < 4; i++) {
      await agent.post("/api/auth/login").send({ phone: PHONE, pin: "0000" });
    }
    const fifth = await agent.post("/api/auth/login").send({ phone: PHONE, pin: "0000" });
    expect(fifth.status).toBe(423);
    expect(fifth.body.error).toBe("locked");

    const right = await agent.post("/api/auth/login").send({ phone: PHONE, pin: "4821" });
    expect(right.status).toBe(423);
  });

  it("unlocks after the lock time passes and resets the counter", async () => {
    await prisma.user.update({
      where: { phone: PHONE },
      data: { lockedUntil: new Date(Date.now() - 1000) },
    });
    const res = await supertest(app).post("/api/auth/login").send({ phone: PHONE, pin: "4821" });
    expect(res.status).toBe(200);
    const user = await prisma.user.findUniqueOrThrow({ where: { phone: PHONE } });
    expect(user.failedPinAttempts).toBe(0);
    expect(user.lockedUntil).toBeNull();
  });

  it("sets the language once and clears needsLanguage", async () => {
    const agent = supertest.agent(app);
    await agent.post("/api/auth/login").send({ phone: PHONE, pin: "4821" });
    const res = await agent.post("/api/auth/language").send({ language: "ml" });
    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ language: "ml", needsLanguage: false });
  });

  it("rejects an unknown language", async () => {
    const agent = supertest.agent(app);
    await agent.post("/api/auth/login").send({ phone: PHONE, pin: "4821" });
    const res = await agent.post("/api/auth/language").send({ language: "fr" });
    expect(res.status).toBe(400);
  });

  it("rejects requests without a session", async () => {
    const res = await supertest(app).get("/api/auth/me");
    expect(res.status).toBe(401);
    const voice = await supertest(app).get("/api/voice/setup-phrases");
    expect(voice.status).toBe(401);
  });

  it("rejects a PIN that is not 4 digits", async () => {
    const res = await supertest(app).post("/api/auth/login").send({ phone: OTHER_PHONE, pin: "12345" });
    expect(res.status).toBe(400);
  });

  it("returns the five setup phrases for the chosen language", async () => {
    const agent = supertest.agent(app);
    await agent.post("/api/auth/login").send({ phone: PHONE, pin: "4821" });
    await agent.post("/api/auth/language").send({ language: "en" });
    const res = await agent.get("/api/voice/setup-phrases");
    expect(res.status).toBe(200);
    expect(res.body.phrases).toEqual([
      "Let's add new product",
      "Let's update a product",
      "New bill, take note",
      "Let's check sales",
      "Remind me",
    ]);
  });

  it("logout clears the session", async () => {
    const agent = supertest.agent(app);
    await agent.post("/api/auth/login").send({ phone: PHONE, pin: "4821" });
    await agent.post("/api/auth/logout");
    const res = await agent.get("/api/auth/me");
    expect(res.status).toBe(401);
  });
});
