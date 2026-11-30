import { PrismaClient, Prisma } from "@prisma/client";
import { SEED_PRODUCTS } from "./seed-data.js";
import { DEFAULT_LOW_STOCK, type BaseUnit } from "../src/data/units.js";

// Idempotent: running it again updates the demo shop instead of duplicating products.
const prisma = new PrismaClient();
const SEED_PHONE = process.env.SEED_PHONE ?? "9000000001";

async function main() {
  const user = await prisma.user.upsert({
    where: { phone: SEED_PHONE },
    update: {},
    create: { phone: SEED_PHONE, shopName: "Demo Kirana" },
  });

  for (const p of SEED_PRODUCTS) {
    await prisma.product.upsert({
      where: { userId_name: { userId: user.id, name: p.name } },
      update: { unit: p.unit, pricePaise: p.pricePaise, aliases: p.aliases },
      create: {
        userId: user.id,
        name: p.name,
        unit: p.unit,
        pricePaise: p.pricePaise,
        stock: new Prisma.Decimal(p.stock),
        lowStockThreshold: new Prisma.Decimal(DEFAULT_LOW_STOCK[p.unit as BaseUnit] ?? 3),
        aliases: p.aliases,
      },
    });
  }

  const count = await prisma.product.count({ where: { userId: user.id } });
  console.log(`Seeded shop for ${SEED_PHONE}: ${count} products`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
