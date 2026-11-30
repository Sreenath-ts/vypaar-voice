import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// The model-backed helpers return fixed answers for the spec's example sentences.
// Number words ("Nalpathu") are still parsed for real.
vi.mock("../voice/chat.js", () => ({
  chatCompletion: vi.fn(async () => {
    throw new Error("offline in tests");
  }),
}));

vi.mock("./llm.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./llm.js")>()),
  understandItems: vi.fn(async (text: string) => {
    if (text.startsWith("Tomato 1 kg 40")) {
      return {
        intent: "ADD_PRODUCT",
        items: [
          { name: "Tomato", quantity: 1, unit: "kg", price: 40 },
          { name: "sugar", quantity: 1, unit: "kilo", price: null },
          { name: "Dairy Milk", quantity: 10, unit: "piece", price: 20 },
        ],
      };
    }
    if (text.startsWith("biscuit 3 , 50")) {
      return { intent: "ADD_PRODUCT", items: [{ name: "Biscuit", quantity: 3, unit: null, price: 50 }] };
    }
    if (text.startsWith("biscuit price is 50")) {
      return { intent: "ADD_PRODUCT", items: [{ name: "Biscuit", quantity: null, unit: null, price: 50 }] };
    }
    if (text.startsWith("biscuit 3 piece, 50")) {
      return { intent: "ADD_PRODUCT", items: [{ name: "Biscuit", quantity: 3, unit: "piece", price: 50 }] };
    }
    if (text.startsWith("biscuit 3, 40")) {
      return { intent: "ADD_PRODUCT", items: [{ name: "Biscuit", quantity: 3, unit: null, price: 40 }] };
    }
    if (text.startsWith("Onion 2 kg")) {
      return { intent: "ADD_PRODUCT", items: [{ name: "Onion", quantity: 2, unit: "kg", price: null }] };
    }
    if (text.startsWith("Sugar 1 kg, biscuit")) {
      return {
        intent: "BILLING",
        items: [
          { name: "Sugar", quantity: 1, unit: "kg", price: null },
          { name: "biscuit", quantity: 3, unit: "packet", price: null },
          { name: "Milma", quantity: 2, unit: "packet", price: null },
          { name: "Dairy Milk", quantity: 2, unit: "piece", price: null },
        ],
      };
    }
    if (text.startsWith("3 biscuit ethra")) {
      return { intent: "BILLING", items: [{ name: "biscuit", quantity: 3, unit: "packet", price: null }] };
    }
    return null;
  }),
  extractUpdate: vi.fn(async (text: string) => {
    if (text.includes("Tomato price 35")) return { name: "Tomato", priceRupees: 35, stock: 10, stockUnit: "kg" };
    return { name: null, priceRupees: null, stock: null, stockUnit: null };
  }),
  parseReminder: vi.fn(async (text: string) => {
    const tomorrow = text.includes("tomorrow")
      ? (() => {
          const ist = new Date(Date.now() + 24 * 3600e3 + (5 * 60 + 30) * 60e3);
          return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate(), 10, 0) - (5 * 60 + 30) * 60e3).toISOString();
        })()
      : null;
    return {
      task: text.includes("oil stock") ? "add oil stock" : null,
      dueAtIso: tomorrow,
    };
  }),
}));

const { prisma } = await import("../db.js");
const { handleTurn, flushMemory } = await import("./engine.js");
const { dueReminders } = await import("../reminders/due.js");

const PHONE_NEW = "9111000020"; // empty shop: add product
const PHONE_SHOP = "9111000021"; // stocked shop: update, billing, sales, reminder

async function cleanup() {
  const users = await prisma.user.findMany({ where: { phone: { in: [PHONE_NEW, PHONE_SHOP, "9111000022"] } }, select: { id: true } });
  const ids = users.map((u) => u.id);
  // Bills, bill items and stock movements reference products, so they go first.
  await prisma.bill.deleteMany({ where: { userId: { in: ids } } });
  await prisma.stockMovement.deleteMany({ where: { userId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
}

async function seedShop(userId: string) {
  const rows = [
    { name: "Sugar", unit: "kg", pricePaise: 4000, stock: 20, aliases: ["cheeni"] },
    { name: "Tomato", unit: "kg", pricePaise: 4000, stock: 15, aliases: [] },
    { name: "Biscuit", unit: "packet", pricePaise: 1000, stock: 30, aliases: ["biskut"] },
    { name: "Milma Milk", unit: "packet", pricePaise: 2800, stock: 12, aliases: ["milma"] },
    { name: "Milma Curd", unit: "packet", pricePaise: 2500, stock: 8, aliases: ["curd"] },
    { name: "Dairy Milk", unit: "piece", pricePaise: 2000, stock: 2, aliases: ["chocolate"] },
  ];
  for (const r of rows) {
    await prisma.product.create({ data: { userId, ...r, stock: r.stock } });
  }
}

let newUser = "";
let shop = "";

beforeAll(async () => {
  await cleanup();
  newUser = (await prisma.user.create({ data: { phone: PHONE_NEW, language: "en" } })).id;
  shop = (await prisma.user.create({ data: { phone: PHONE_SHOP, language: "en" } })).id;
  await seedShop(shop);
});

afterAll(async () => {
  await flushMemory();
  await cleanup();
  await prisma.$disconnect();
});

describe("1. add product", () => {
  it("asks each missing price, reads back, and saves on 'add'", async () => {
    const start = await handleTurn(newUser, "Let's add new product");
    expect(start.reply).toBe("Okay. Tell me the details.");

    const gaps = await handleTurn(newUser, "Tomato 1 kg 40 rupees, sugar 1 kilo, Dairy Milk 10 piece 20 each.");
    expect(gaps.reply).toContain("Sugar price?");

    const readBack = await handleTurn(newUser, "Nalpathu");
    expect(readBack.reply).toContain("3 products:");
    expect(readBack.reply).toContain("Dairy Milk 10 pieces at 20");
    expect(readBack.reply).toContain("Say OK to add, or cancel.");

    const saved = await handleTurn(newUser, "Add");
    expect(saved.reply).toBe("Done. Saved.");
    expect(saved.sessionOpen).toBe(false);

    const products = await prisma.product.findMany({ where: { userId: newUser }, orderBy: { name: "asc" } });
    expect(products.map((p) => [p.name, p.pricePaise])).toEqual([
      ["Dairy Milk", 2000],
      ["Sugar", 4000],
      ["Tomato", 4000],
    ]);
    // A product named in the middle of a price question is treated as a new item (see the next test).
    expect(Number(products.find((p) => p.name === "Dairy Milk")!.stock)).toBe(10);
  });

  it("does not save a product whose price is still missing when the shopkeeper says done", async () => {
    await handleTurn(newUser, "Let's add new product");
    const gap = await handleTurn(newUser, "Onion 2 kg");
    expect(gap.reply).toContain("Onion price?");

    const early = await handleTurn(newUser, "done");
    expect(early.reply).toBe("Sorry, not saved.");
    expect(early.sessionOpen).toBe(true);
    expect(await prisma.product.count({ where: { userId: newUser, name: "Onion" } })).toBe(0);

    const cancelled = await handleTurn(newUser, "cancel");
    expect(cancelled.sessionOpen).toBe(false);
  });
});

describe("2. update product", () => {
  it("reads back the price and stock change and saves on done", async () => {
    await handleTurn(shop, "Let's update a product");
    const readBack = await handleTurn(shop, "Tomato price 35, stock 10 kilo.");
    expect(readBack.reply).toBe("Tomato: price 40 to 35 rupees, stock 15 kg to 10 kg. Say OK to save, or cancel.");

    const saved = await handleTurn(shop, "done");
    expect(saved.reply).toBe("Done. Saved.");
    const tomato = await prisma.product.findFirstOrThrow({ where: { userId: shop, name: "Tomato" } });
    expect(tomato.pricePaise).toBe(3500);
    expect(Number(tomato.stock)).toBe(10);
  });
});

describe("3. billing", () => {
  it("builds the bill, answers a price question, overrides the total, and saves in one go", async () => {
    const start = await handleTurn(shop, "New bill, take note");
    expect(start.reply).toBe("Okay. Tell me the details.");

    // Dairy Milk has 2 left: the sale goes ahead without a question. The low stock is reminded at the end.
    const items = await handleTurn(shop, "Sugar 1 kg, biscuit 3 packet, Milma 2 packet, Dairy Milk 2 piece.");
    expect(items.reply).toBe("Total 166 rupees.");

    const question = await handleTurn(shop, "3 biscuit ethra?");
    expect(question.reply).toBe("30 rupees.");

    const override = await handleTurn(shop, "Make it 160.");
    expect(override.reply).toBe("Bill 160 rupees, discount 6. Say OK to save, or cancel.");

    // Saved, and the low stock is reminded after the save.
    const saved = await handleTurn(shop, "done");
    expect(saved.reply).toBe("Done. Saved. Stock is low now: Dairy Milk finished. Please reorder.");

    const bill = await prisma.bill.findFirstOrThrow({ where: { userId: shop }, orderBy: { createdAt: "desc" } });
    expect(bill.subtotalPaise).toBe(16600);
    expect(bill.totalPaise).toBe(16000);
    expect(bill.discountPaise).toBe(600);
    const dairy = await prisma.product.findFirstOrThrow({ where: { userId: shop, name: "Dairy Milk" } });
    expect(Number(dairy.stock)).toBe(0);
  });
});

describe("1b. add product: every detail in every reply", () => {
  const PHONE_ADD = "9111000022";
  let addUser = "";

  beforeAll(async () => {
    await prisma.user.deleteMany({ where: { phone: PHONE_ADD } });
    addUser = (await prisma.user.create({ data: { phone: PHONE_ADD, language: "en" } })).id;
  });

  it("example 1: details in the first sentence, unit asked, and the answer 'piece' finishes it", async () => {
    await handleTurn(addUser, "Let's add new product");
    const gap = await handleTurn(addUser, "biscuit 3 , 50 rs each");
    expect(gap.reply).toContain("Biscuit: in kg, litre, piece, packet or box?");
    const readBack = await handleTurn(addUser, "piece");
    expect(readBack.reply).toContain("Biscuit 3 pieces at 50 rupees each");
  });

  it("example 2: everything in the first sentence reads back at once", async () => {
    await handleTurn(addUser, "cancel");
    await handleTurn(addUser, "Let's add new product");
    const readBack = await handleTurn(addUser, "biscuit 3 piece, 50 rs each");
    expect(readBack.reply).toContain("Biscuit 3 pieces at 50 rupees each");
  });

  it("example 3: price first, then '3 piece' gives the quantity and the unit together", async () => {
    await handleTurn(addUser, "cancel");
    await handleTurn(addUser, "Let's add new product");
    const gap = await handleTurn(addUser, "biscuit price is 50");
    expect(gap.reply).toContain("Biscuit: in kg, litre, piece, packet or box?");
    const readBack = await handleTurn(addUser, "3 piece");
    expect(readBack.reply).toContain("Biscuit 3 pieces at 50 rupees each");
  });

  it("'for one' sets the price per piece and never asks 'how many' for it", async () => {
    await handleTurn(addUser, "cancel");
    await handleTurn(addUser, "Let's add new product");
    await handleTurn(addUser, "biscuit 3, 40 RS for one");
    const readBack = await handleTurn(addUser, "piece, 3 piece");
    expect(readBack.reply).toContain("Biscuit 3 pieces at 40 rupees each");
  });
});

describe("4. sales report", () => {
  it("answers today's sales at once with a card, and the check stays open for the next question", async () => {
    const asked = await handleTurn(shop, "Let's check sales");
    expect(asked.reply).toContain("What do you want to check?");
    expect(asked.sessionOpen).toBe(true);
    const today = await handleTurn(shop, "today's sales");
    expect(today.reply).toContain("160 rupees");
    expect(today.card?.lines.length).toBeGreaterThan(0);
    expect(today.sessionOpen).toBe(true);
  });

  it("answers the most profitable item in one sentence", async () => {
    const profit = await handleTurn(shop, "Let's check sales, most profit");
    expect(profit.reply).toContain("Milma Milk");
    expect(profit.sessionOpen).toBe(true);
  });
});

describe("5. reminder", () => {
  it("asks for the time, reads back, saves, and delivers once when due", async () => {
    const start = await handleTurn(shop, "Remind me to add oil stock.");
    expect(start.reply).toBe("Which day and time?");

    const readBack = await handleTurn(shop, "tomorrow 10 am");
    expect(readBack.reply).toContain("10 AM, add oil stock. Say OK to save, or cancel.");

    const saved = await handleTurn(shop, "done");
    expect(saved.reply).toBe("Done. Saved.");

    const reminder = await prisma.reminder.findFirstOrThrow({ where: { userId: shop, text: "add oil stock" } });
    expect(reminder.status).toBe("PENDING");

    const later = new Date(reminder.dueAt.getTime() + 60_000);
    const first = await dueReminders(shop, later);
    expect(first.map((r) => r.text)).toEqual(["add oil stock"]);
    const second = await dueReminders(shop, later);
    expect(second).toHaveLength(0);
  });
});
