import { Prisma } from "@prisma/client";
import { prisma } from "../db.js";
import { DEFAULT_LOW_STOCK, type BaseUnit } from "./units.js";

export type NewProduct = {
  name: string;
  unit: string;
  pricePaise: number;
  costPaise?: number;
  stock?: number;
  aliases?: string[];
};

/** Adds products for a shop. Opening stock is recorded as an ADJUSTMENT movement. */
export async function addProducts(userId: string, items: NewProduct[]) {
  return prisma.$transaction(async (tx) => {
    const created = [];
    for (const item of items) {
      const product = await tx.product.create({
        data: {
          userId,
          name: item.name,
          unit: item.unit,
          pricePaise: item.pricePaise,
          costPaise: item.costPaise ?? null,
          stock: new Prisma.Decimal(item.stock ?? 0),
          // Low-stock warning by unit: below 5 pieces, 2 kg, or 2 litres.
          lowStockThreshold: new Prisma.Decimal(DEFAULT_LOW_STOCK[item.unit as BaseUnit] ?? 3),
          aliases: item.aliases ?? [],
        },
      });
      if ((item.stock ?? 0) !== 0) {
        await tx.stockMovement.create({
          data: {
            userId,
            productId: product.id,
            change: new Prisma.Decimal(item.stock ?? 0),
            reason: "ADJUSTMENT",
          },
        });
      }
      created.push(product);
    }
    return created;
  });
}

/** Sets a new price and/or stock. Stock changes are recorded as movements. */
export async function updateProduct(
  userId: string,
  productId: string,
  changes: { pricePaise?: number; setStock?: number },
) {
  return prisma.$transaction(async (tx) => {
    const product = await tx.product.findFirst({ where: { id: productId, userId } });
    if (!product) throw new Error("Product not found");

    const updated = await tx.product.update({
      where: { id: productId },
      data: {
        ...(changes.pricePaise !== undefined ? { pricePaise: changes.pricePaise } : {}),
        ...(changes.setStock !== undefined ? { stock: new Prisma.Decimal(changes.setStock) } : {}),
      },
    });

    if (changes.setStock !== undefined) {
      const change = changes.setStock - Number(product.stock);
      if (change !== 0) {
        await tx.stockMovement.create({
          data: {
            userId,
            productId,
            change: new Prisma.Decimal(change),
            reason: "ADJUSTMENT",
          },
        });
      }
    }
    return updated;
  });
}
