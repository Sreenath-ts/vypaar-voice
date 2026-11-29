import { Prisma } from "@prisma/client";
import { prisma } from "../db.js";

export class InsufficientStockError extends Error {
  constructor(
    public readonly productId: string,
    public readonly available: number,
    public readonly requested: number,
  ) {
    super(`Only ${available} left for product ${productId}, requested ${requested}`);
    this.name = "InsufficientStockError";
  }
}

export class BillValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BillValidationError";
  }
}

export type BillLine = { productId: string; quantity: number };

export type ConfirmedBill = {
  billId: string;
  subtotalPaise: number;
  discountPaise: number;
  totalPaise: number;
};

/**
 * Saves a sale and reduces stock in ONE database transaction.
 * If any step fails, nothing is written: no bill, no stock change.
 *
 * `totalPaise` is optional. When the shopkeeper overrides the total ("make it 160"),
 * the difference from the subtotal is recorded as the discount.
 */
export async function confirmBill(
  userId: string,
  lines: BillLine[],
  options: { totalPaise?: number } = {},
): Promise<ConfirmedBill> {
  if (lines.length === 0) throw new BillValidationError("A bill needs at least one item");

  return prisma.$transaction(async (tx) => {
    const productIds = [...new Set(lines.map((l) => l.productId))];
    const products = await tx.product.findMany({
      where: { userId, id: { in: productIds } },
    });
    const byId = new Map(products.map((p) => [p.id, p]));

    // Price every line from the catalogue (never trust a client-sent price).
    const priced = lines.map((line) => {
      const product = byId.get(line.productId);
      if (!product) throw new BillValidationError(`Unknown product ${line.productId}`);
      if (!(line.quantity > 0)) throw new BillValidationError("Quantity must be positive");
      const lineTotalPaise = Math.round(line.quantity * product.pricePaise);
      return { line, product, lineTotalPaise };
    });

    const subtotalPaise = priced.reduce((sum, p) => sum + p.lineTotalPaise, 0);
    const totalPaise = options.totalPaise ?? subtotalPaise;
    if (!Number.isInteger(totalPaise) || totalPaise < 0) {
      throw new BillValidationError("Total must be a whole number of paise, zero or more");
    }
    if (totalPaise > subtotalPaise) {
      throw new BillValidationError("Total cannot be more than the subtotal");
    }
    const discountPaise = subtotalPaise - totalPaise;

    // Reduce stock atomically per product. The WHERE clause refuses to go below zero,
    // so a race between two sales cannot oversell.
    for (const { line, product } of priced) {
      const result = await tx.product.updateMany({
        where: { id: product.id, userId, stock: { gte: line.quantity } },
        data: { stock: { decrement: line.quantity } },
      });
      if (result.count === 0) {
        throw new InsufficientStockError(
          product.id,
          Number(product.stock),
          line.quantity,
        );
      }
    }

    const bill = await tx.bill.create({
      data: {
        userId,
        subtotalPaise,
        discountPaise,
        totalPaise,
        items: {
          create: priced.map(({ line, product, lineTotalPaise }) => ({
            productId: product.id,
            quantity: new Prisma.Decimal(line.quantity),
            unitPricePaise: product.pricePaise,
            lineTotalPaise,
          })),
        },
      },
    });

    await tx.stockMovement.createMany({
      data: priced.map(({ line, product }) => ({
        userId,
        productId: product.id,
        change: new Prisma.Decimal(-line.quantity),
        reason: "SALE" as const,
        billId: bill.id,
      })),
    });

    return { billId: bill.id, subtotalPaise, discountPaise, totalPaise };
  });
}
