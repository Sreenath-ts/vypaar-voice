import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// Sarvam chat is offline in tests: the model calls fail, which exercises the fallbacks.
vi.mock("../voice/chat.js", () => ({
  chatCompletion: vi.fn(async () => {
    throw new Error("offline in tests");
  }),
}));

// Flow helpers that call the model are stubbed: these tests cover the engine, not the flows.
vi.mock("./llm.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./llm.js")>()),
  understandItems: vi.fn(async () => null),
  extractUpdate: vi.fn(async () => ({ name: null, pricePaise: null, stock: null })),
  parseReminder: vi.fn(async () => ({ task: null, dueAtIso: null })),
}));

const { matchStartFuzzy, containsWord, START_PHRASES, START_COMMANDS, COMPLETE_WORDS, ABORT_WORDS } = await import("./commands.js");
const { normalize } = await import("../data/matching.js");
const { prisma } = await import("../db.js");
const { handleTurn, handleSilence, flushMemory } = await import("./engine.js");
const { retrieveMemory, learnAlias } = await import("../memory/memory.js");

const PHONE = "9111000010";
const EMBED_TIMEOUT = 300_000; // the first run downloads the embedding model

describe("start command matching (pure)", () => {
  it.each(START_COMMANDS.flatMap((c) => START_PHRASES[c].map((p) => [p, c] as const)))(
    "recognises %s as %s",
    (phrase, command) => {
      expect(matchStartFuzzy(phrase)?.command).toBe(command);
    },
  );

  it("finds a start phrase inside a longer sentence", () => {
    expect(matchStartFuzzy("let's add new product sugar one kilo")?.command).toBe("ADD_PRODUCT");
  });

  it("tolerates a small spelling mistake", () => {
    expect(matchStartFuzzy("Naya bil likho")?.command).toBe("BILLING");
  });

  it("does not match an item sentence", () => {
    expect(matchStartFuzzy("sugar oru kilo, biscuit moonu packet")).toBeNull();
  });
});

describe("complete, abort and yes words", () => {
  it("finds whole words only", () => {
    expect(containsWord("ok done", ["done"])).toBe("done");
    expect(containsWord("doneness", ["done"])).toBeNull();
  });

  it("finds the Malayalam and Hindi words", () => {
    expect(containsWord("ho gaya", ["ho gaya"])).toBe("ho gaya");
    expect(containsWord("venda", ["cancel", "venda"])).toBe("venda");
  });

  it("finds the spellings the recogniser produces in Malayalam script", () => {
    // Live test: "done" came back as ഡൺ and "sheri" as ഷെരീഫ്.
    expect(containsWord("ഡൺ.", COMPLETE_WORDS)).toBe("ഡൺ");
    expect(containsWord("ഷെരീഫ്", COMPLETE_WORDS)).toBe("ഷെരീഫ്");
    expect(containsWord("ക്യാൻസൽ ചെയ്യൂ", ABORT_WORDS)).toBe("ക്യാൻസൽ");
  });

  it("keeps Malayalam vowel signs when normalising", () => {
    expect(normalize("ഷെരി")).toBe("ഷെരി");
  });
});

describe("session engine (database)", () => {
  let userId = "";

  beforeAll(async () => {
    await prisma.user.deleteMany({ where: { phone: PHONE } });
    const user = await prisma.user.create({ data: { phone: PHONE, language: "en" } });
    userId = user.id;
    await prisma.product.create({
      data: { userId, name: "Coconut Oil", unit: "litre", pricePaise: 18000, stock: 6, aliases: [] },
    });
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { phone: PHONE } });
    await prisma.$disconnect();
  });

  it("opens a session on a start command", async () => {
    const res = await handleTurn(userId, "Let's add new product");
    expect(res.sessionOpen).toBe(true);
    expect(res.command).toBe("ADD_PRODUCT");
    expect(res.reply).toBe("Okay. Tell me the details.");
  });

  it("refuses a second start command and asks to finish first", async () => {
    const res = await handleTurn(userId, "New bill, take note");
    expect(res.reply).toBe("Shall I finish this one first?");
    expect(res.command).toBe("ADD_PRODUCT");
    expect(await prisma.voiceSession.count({ where: { userId, status: "ACTIVE" } })).toBe(1);
  });

  it("keeps the session open on a yes that answers nothing", async () => {
    await handleTurn(userId, "ha");
    expect(await prisma.voiceSession.count({ where: { userId, status: "ACTIVE" } })).toBe(1);
  });

  it("aborts on a cancel word and saves a memory without saving data", async () => {
    const res = await handleTurn(userId, "cancel");
    expect(res.sessionOpen).toBe(false);
    expect(res.reply).toBe("Cancelled.");
    await flushMemory(); // memory is written in the background
    const log = await prisma.sessionLog.findFirst({ where: { userId }, orderBy: { endedAt: "desc" } });
    expect(log?.outcome).toBe("ABORTED");
  });

  it("completes on a done word and lets the next session start", async () => {
    const start = await handleTurn(userId, "Naya bill likho");
    expect(start.sessionOpen).toBe(true);
    const res = await handleTurn(userId, "done");
    // Nothing was entered in this bill, so nothing is saved, and Helper says so.
    expect(res.reply).toBe("Nothing to save.");
    expect(res.sessionOpen).toBe(false);
    expect(await prisma.voiceSession.count({ where: { userId, status: "ACTIVE" } })).toBe(0);
  });

  it("asks 'Are we done?' after silence, and a second silence ends the session", async () => {
    // An add session stays open until it is finished, so silence has something to ask about.
    await handleTurn(userId, "Naya product jodo");
    const first = await handleSilence(userId);
    expect(first.reply).toBe("Are we done?");
    expect(first.sessionOpen).toBe(true);
    const second = await handleSilence(userId);
    expect(second.sessionOpen).toBe(false);
  });

  it("recalls an earlier session by similarity", async () => {
    const memory = await retrieveMemory(userId, "What did I sell last time?");
    expect(memory.similarSessions.length).toBeGreaterThan(0);
    expect(memory.catalogue.map((p) => p.name)).toContain("Coconut Oil");
  }, EMBED_TIMEOUT);

  it("learns a new alias once and does not duplicate it", async () => {
    const product = await prisma.product.findFirstOrThrow({ where: { userId, name: "Coconut Oil" } });
    expect(await learnAlias(userId, product.id, "Velichenna")).toBe(true);
    expect(await learnAlias(userId, product.id, "velichenna")).toBe(false);
    const after = await prisma.product.findUniqueOrThrow({ where: { id: product.id } });
    expect(after.aliases).toEqual(["velichenna"]);
  });
});
