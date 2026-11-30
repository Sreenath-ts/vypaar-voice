import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../voice/chat.js", () => ({
  chatCompletion: vi.fn(async () => {
    throw new Error("offline in tests");
  }),
}));

vi.mock("./llm.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./llm.js")>()),
  understandItems: vi.fn(async (text: string) => {
    if (text === "Biscuit 3 at 30") return { intent: "ADD_PRODUCT", items: [{ name: "Biscuit", quantity: 3, unit: null, price: 30 }] };
    if (text === "Biscuit 3 packets at 30") return { intent: "ADD_PRODUCT", items: [{ name: "Biscuit", quantity: 3, unit: "packets", price: 30 }] };
    return null;
  }),
  extractUpdate: vi.fn(async (text: string) => {
    if (text === "Tomato price 35, stock 10 piece") return { name: "Tomato", priceRupees: 35, stock: 10, stockUnit: "piece" };
    return { name: null, priceRupees: null, stock: null, stockUnit: null };
  }),
}));

const { prisma } = await import("../db.js");
const { handleTurn } = await import("./engine.js");

const PHONE = "9111000030";

describe("stock check, units and help", () => {
  let userId = "";

  beforeAll(async () => {
    await prisma.user.deleteMany({ where: { phone: PHONE } });
    const user = await prisma.user.create({ data: { phone: PHONE, language: "en" } });
    userId = user.id;
    await prisma.product.createMany({
      data: [
        { userId, name: "Sunflower Oil", unit: "litre", pricePaise: 15000, stock: 10, lowStockThreshold: 2, aliases: ["oil"] },
        { userId, name: "Dairy Milk", unit: "piece", pricePaise: 2000, stock: 2, lowStockThreshold: 5, aliases: [] },
        { userId, name: "Tomato", unit: "kg", pricePaise: 4000, stock: 15, lowStockThreshold: 2, aliases: [] },
      ],
    });
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { phone: PHONE } });
    await prisma.$disconnect();
  });

  it("asks for the unit before saving a product without one", async () => {
    await handleTurn(userId, "Let's add new product");
    const res = await handleTurn(userId, "Biscuit 3 at 30");
    expect(res.reply).toContain("kg, litre, piece, packet or box");
    expect(res.sessionOpen).toBe(true);
    await handleTurn(userId, "cancel");
  });

  it("reads back a product with its unit and rupees, and says OK to save", async () => {
    await handleTurn(userId, "Let's add new product");
    const res = await handleTurn(userId, "Biscuit 3 packets at 30");
    expect(res.reply).toContain("Biscuit 3 packets at 30 rupees each");
    expect(res.reply).toContain("Say OK to add, or cancel.");
    await handleTurn(userId, "cancel");
  });

  it("refuses a stock amount in the wrong unit", async () => {
    await handleTurn(userId, "Product maattam");
    const res = await handleTurn(userId, "Tomato price 35, stock 10 piece");
    expect(res.reply).toContain("Tomato is kept in kg");
    await handleTurn(userId, "cancel");
  });

  it("opens a stock check with a question, then answers the next one", async () => {
    const opened = await handleTurn(userId, "Show stock");
    expect(opened.sessionOpen).toBe(true);
    expect(opened.card).toBeUndefined();
    const res = await handleTurn(userId, "whole list");
    expect(res.card?.lines.join(" ")).toContain("Sunflower Oil");
    expect(res.card?.lines.join(" ")).toContain("10 litres");
    expect(res.card?.lines.join(" ")).toContain("Rs 150");
    await handleTurn(userId, "done");
  });

  it("lists what is running low, using each unit's threshold", async () => {
    const res = await handleTurn(userId, "What is running low");
    const text = res.card?.lines.join(" ") ?? "";
    expect(text).toContain("Dairy Milk");
    expect(text).not.toContain("Sunflower Oil");
    await handleTurn(userId, "done");
  });

  it("answers the price of an item", async () => {
    const res = await handleTurn(userId, "Show stock, price of oil");
    expect(res.reply).toContain("150");
    expect(res.reply).toContain("10 litres");
    await handleTurn(userId, "done");
  });

  it("explains the commands when asked for help, without touching a session", async () => {
    const res = await handleTurn(userId, "help");
    expect(res.reply).toContain("Show stock");
    expect(res.reply).toContain("cancel");
    expect(res.sessionOpen).toBe(false);
  });

  it("shows every command as a tap card when it does not understand", async () => {
    const res = await handleTurn(userId, "zzz qqq unclear words");
    expect(res.sessionOpen).toBe(false);
    expect(res.guesses).toHaveLength(6);
  });

  it("stays quiet on 'cancel' when no command is open", async () => {
    const res = await handleTurn(userId, "cancel");
    expect(res.reply).toBe("");
    expect(res.guesses).toHaveLength(0);
  });
});
