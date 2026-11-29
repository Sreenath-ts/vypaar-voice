import { config } from "../config.js";

export type Matchable = { id: string; name: string; aliases: string[] };

export type MatchResult =
  | { kind: "match"; productId: string; score: number }
  | { kind: "candidates"; candidates: { productId: string; score: number }[] }
  | { kind: "none" };

/**
 * Lower-cases, strips punctuation and collapses spaces so "Dairy-Milk " matches "dairy milk".
 * Unicode marks (\p{M}) are kept: Malayalam and Hindi vowel signs are marks, and removing them
 * would corrupt the words.
 */
export function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFKC")
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Classic Levenshtein edit distance. */
export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;

  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const curr = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min((curr[j - 1] ?? 0) + 1, (prev[j] ?? 0) + 1, (prev[j - 1] ?? 0) + cost);
    }
    prev = curr;
  }
  return prev[b.length] ?? 0;
}

/** 1 means identical, 0 means nothing alike. */
export function similarity(a: string, b: string): number {
  const max = Math.max(a.length, b.length);
  if (max === 0) return 1;
  return 1 - levenshtein(a, b) / max;
}

/** Score a query against one product: best of its name and all aliases. */
function scoreProduct(query: string, product: Matchable): number {
  const names = [product.name, ...product.aliases].map(normalize).filter(Boolean);
  let best = 0;
  for (const name of names) {
    if (name === query) return 1;
    // Containment covers "3 biscuit" style leftovers and partial names.
    if (name.length >= 3 && query.length >= 3 && (query.includes(name) || name.includes(query))) {
      best = Math.max(best, 0.9);
    }
    best = Math.max(best, similarity(query, name));
  }
  return best;
}

/**
 * Finds the product a spoken or typed name refers to.
 * - "match": one product clearly wins (score >= productMatch).
 * - "candidates": several plausible products; Helper asks "Milma milk or Milma curd?".
 * - "none": nothing close; Helper asks "Not in stock list. Add it first?".
 */
export function matchProduct(query: string, products: Matchable[]): MatchResult {
  const q = normalize(query);
  if (!q) return { kind: "none" };

  const scored = products
    .map((p) => ({ productId: p.id, score: scoreProduct(q, p) }))
    .sort((a, b) => b.score - a.score);

  const best = scored[0];
  if (!best || best.score < config.thresholds.productCandidate) return { kind: "none" };
  if (best.score >= config.thresholds.productMatch) {
    return { kind: "match", productId: best.productId, score: best.score };
  }
  const candidates = scored.filter((s) => s.score >= config.thresholds.productCandidate).slice(0, 3);
  return { kind: "candidates", candidates };
}
