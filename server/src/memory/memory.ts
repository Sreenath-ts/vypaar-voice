import { config } from "../config.js";
import { prisma } from "../db.js";
import { embed, toVectorLiteral } from "./embed.js";
import { normalize } from "../data/matching.js";

export type SimilarSession = { id: string; summary: string; similarity: number };

export type MemoryContext = {
  similarSessions: SimilarSession[];
  catalogue: { id: string; name: string; aliases: string[]; unit: string; pricePaise: number; stock: string }[];
};

/**
 * Before each reply: the most similar past sessions (pgvector cosine) plus the shop's catalogue.
 * An embedding failure returns an empty session list instead of failing the turn.
 */
export async function retrieveMemory(userId: string, query: string): Promise<MemoryContext> {
  const catalogue = await prisma.product.findMany({
    where: { userId },
    select: { id: true, name: true, aliases: true, unit: true, pricePaise: true, stock: true },
    orderBy: { name: "asc" },
  });

  let similarSessions: SimilarSession[] = [];
  try {
    const vector = toVectorLiteral(await embed(query, "query"));
    const rows = await prisma.$queryRaw<{ id: string; summary: string; similarity: number }[]>`
      SELECT id, summary, 1 - (embedding <=> ${vector}::vector) AS similarity
      FROM "SessionLog"
      WHERE "userId" = ${userId} AND embedding IS NOT NULL
      ORDER BY embedding <=> ${vector}::vector
      LIMIT ${config.embeddings.memoryTopK}
    `;
    similarSessions = rows.map((r) => ({ id: r.id, summary: r.summary, similarity: Number(r.similarity) }));
  } catch (err) {
    console.error("Memory retrieval skipped:", err);
  }

  return {
    similarSessions,
    catalogue: catalogue.map((p) => ({ ...p, stock: p.stock.toString() })),
  };
}

/**
 * Stores a finished session: the summary and its embedding (passage form, as the e5 model expects).
 * The embedding is written with raw SQL because Prisma cannot write pgvector columns.
 */
export async function saveSessionLog(input: {
  userId: string;
  summary: string;
  outcome: "COMPLETED" | "ABORTED";
  startedAt: Date;
  endedAt: Date;
}): Promise<string> {
  const row = await prisma.sessionLog.create({
    data: {
      userId: input.userId,
      summary: input.summary,
      outcome: input.outcome,
      startedAt: input.startedAt,
      endedAt: input.endedAt,
    },
  });
  try {
    const vector = toVectorLiteral(await embed(input.summary, "passage"));
    await prisma.$executeRaw`UPDATE "SessionLog" SET embedding = ${vector}::vector WHERE id = ${row.id}`;
  } catch (err) {
    // The log is still saved without an embedding; it just will not be recalled by similarity.
    console.error("Session embedding failed:", err);
  }
  return row.id;
}

/**
 * Alias learning: once the shopkeeper confirms "velichenna" means Coconut Oil, the alias is saved
 * on the product so the next time it matches directly.
 */
export async function learnAlias(userId: string, productId: string, alias: string): Promise<boolean> {
  const clean = normalize(alias);
  if (!clean) return false;
  const product = await prisma.product.findFirst({ where: { id: productId, userId } });
  if (!product) return false;
  const known = [product.name, ...product.aliases].map(normalize);
  if (known.includes(clean)) return false;
  await prisma.product.update({
    where: { id: productId },
    data: { aliases: { push: clean } },
  });
  return true;
}
