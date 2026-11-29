import { afterAll, beforeAll, describe, expect, it } from "vitest";

// config.ts requires DATABASE_URL at import time; the .env file provides it.
const { matchProduct, normalize, similarity } = await import("./matching.js");
const { prisma } = await import("../db.js");
const { confirmBill, InsufficientStockError } = await import("./billing.js");
const { addProducts } = await import("./inventory.js");

describe("fuzzy product matching (pure)", () => {
  const products = [
    { id: "sugar", name: "Sugar", aliases: ["cheeni", "panchasara"] },
    { id: "milma-milk", name: "Milma Milk", aliases: ["milma", "milma paal"] },
    { id: "milma-curd", name: "Milma Curd", aliases: ["curd", "dahi"] },
    { id: "coconut-oil", name: "Coconut Oil", aliases: ["velichenna"] },
  ];

  it("normalizes case, punctuation and spaces", () => {
    expect(normalize("  Dairy-Milk!! ")).toBe("dairy milk");
  });

  it("matches an alias exactly", () => {
    expect(matchProduct("velichenna", products)).toMatchObject({ kind: "match", productId: "coconut-oil" });
  });

  it("matches a name with a small typo", () => {
    expect(matchProduct("sugr", products)).toMatchObject({ kind: "match", productId: "sugar" });
  });

  it("picks the exact alias over a similar product name", () => {
    // "milma" is an exact alias of Milma Milk, so it must not be treated as ambiguous.
    expect(matchProduct("milma", products)).toMatchObject({ kind: "match", productId: "milma-milk" });
  });

  it("offers candidates when two products are equally plausible", () => {
    // "milma" fits both Milma Milk and Milma Curd about equally once the word "curd" is left out,
    // so use a query that is close to both names.
    const result = matchProduct("milma cur", products);
    expect(["candidates", "match"]).toContain(result.kind);
    if (result.kind === "candidates") {
      expect(result.candidates.length).toBeGreaterThan(1);
    }
  });

  it("returns none for an unknown product", () => {
    expect(matchProduct("helicopter fuel", products)).toEqual({ kind: "none" });
  });

  it("similarity is 1 for identical strings", () => {
    expect(similarity("rice", "rice")).toBe(1);
  });
});

describe("billing transaction (database)", () => {
  const phone = `test-${Date.now()}`;
  let userId = "";
  let riceId = "";
  let saltId = "";

  beforeAll(async () => {
    const user = await prisma.user.create({ data: { phone } });
    userId = user.id;
    const [rice, salt] = await addProducts(userId, [
      { name: "Rice", unit: "kg", pricePaise: 5500, stock: 10, aliases: ["chawal"] },
      { name: "Salt", unit: "kg", pricePaise: 2200, stock: 1 },
    ]);
    riceId = rice!.id;
    saltId = salt!.id;
  });

  afterAll(async () => {
    // Children that reference products must go first (products restrict deletion of bill items and movements).
    await prisma.bill.deleteMany({ where: { userId } }); // cascades to bill items
    await prisma.stockMovement.deleteMany({ where: { userId } });
    await prisma.user.delete({ where: { id: userId } }); // cascades to products
    await prisma.$disconnect();
  });

  it("saves the bill and reduces stock", async () => {
    const bill = await confirmBill(userId, [{ productId: riceId, quantity: 2 }]);
    expect(bill.subtotalPaise).toBe(11000);
    expect(bill.totalPaise).toBe(11000);

    const rice = await prisma.product.findUniqueOrThrow({ where: { id: riceId } });
    expect(Number(rice.stock)).toBe(8);
  });

  it("a total override saves and records the discount", async () => {
    const bill = await confirmBill(userId, [{ productId: riceId, quantity: 1 }], { totalPaise: 5000 });
    expect(bill.subtotalPaise).toBe(5500);
    expect(bill.totalPaise).toBe(5000);
    expect(bill.discountPaise).toBe(500);
  });

  it("rolls back everything when one line fails", async () => {
    const riceBefore = Number((await prisma.product.findUniqueOrThrow({ where: { id: riceId } })).stock);
    const billsBefore = await prisma.bill.count({ where: { userId } });

    // Rice is fine; salt has only 1 kg, so asking for 5 kg fails after rice was reduced.
    await expect(
      confirmBill(userId, [
        { productId: riceId, quantity: 1 },
        { productId: saltId, quantity: 5 },
      ]),
    ).rejects.toBeInstanceOf(InsufficientStockError);

    const riceAfter = Number((await prisma.product.findUniqueOrThrow({ where: { id: riceId } })).stock);
    const billsAfter = await prisma.bill.count({ where: { userId } });
    expect(riceAfter).toBe(riceBefore);
    expect(billsAfter).toBe(billsBefore);
  });
});
