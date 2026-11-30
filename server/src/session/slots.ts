import { normalize } from "../data/matching.js";
import { unitAlias, type BaseUnit } from "../data/units.js";
import { numberWord } from "./numbers.js";

// Reads every detail a shopkeeper gives in one sentence: quantity, unit, price and price basis.
// This runs before the model, so the common phrasings work without a model call and without
// depending on which question Helper asked last. Quantities come back in the base unit.

/** Words that say the price is for one unit ("50 each", "40 for one", "onninu"). */
const PER_UNIT = ["each", "per", "for one", "ek ka", "har ek", "onninu", "ഒന്നിന്"];
/** Words that say the price is for the whole amount ("total 150", "mothham 150"). */
const WHOLE = ["total", "in all", "mothham", "kul", "saare", "മൊത്തം"];
/** Words that mark a number as money ("50 rs", "rs 50", "40 rupees"). */
const CURRENCY = ["rs", "rupees", "rupee", "rupaye", "rupaya", "rupa", "രൂപ", "रुपये", "रुपए", "रुपया"];
/** Words that mark the number after them as a price ("price is 50", "vila 50"). */
const PRICE = ["price", "rate", "daam", "vila", "cost", "വില", "दाम"];

export type Slots = {
  /** Quantity in the base unit (grams and millilitres already converted). */
  quantity?: number;
  unit?: { base: "kg" | "litre" | "piece" | "packet" | "box"; factor: number };
  /** Price in rupees, as said (not yet checked or converted to paise). */
  price?: number;
  basis?: "each" | "total";
};

function hasPhrase(tokens: string[], phrases: string[]): boolean {
  const joined = ` ${tokens.join(" ")} `;
  return phrases.some((p) => joined.includes(` ${normalize(p)} `));
}

function numericValue(token: string): number | null {
  if (/^\d+(\.\d+)?$/.test(token)) return Number(token);
  const word = numberWord(token);
  return word === undefined ? null : word;
}

/** True when one of the words sits within two tokens before position i. */
function nearBefore(tokens: string[], i: number, words: string[]): boolean {
  return tokens.slice(Math.max(0, i - 2), i).some((t) => words.includes(t));
}

export type Pack = {
  count: { quantity: number; unit: BaseUnit };
  measure: { unit: BaseUnit; size: number };
};

/**
 * "1 litre, 5 piece": a product sold by the measure (litre) and counted in pieces. Null unless the sentence has
 * one count (piece, packet, box) and one measure (kg, litre) with their numbers.
 */
export function readPack(text: string): Pack | null {
  const tokens = normalize(text).split(" ").filter(Boolean);
  const pairs: { value: number; alias: { base: BaseUnit; factor: number } }[] = [];
  tokens.forEach((token, i) => {
    const value = numericValue(token);
    const alias = unitAlias(tokens[i + 1] ?? "");
    if (value !== null && alias) pairs.push({ value, alias });
  });
  const count = pairs.find((p) => p.alias.base === "piece" || p.alias.base === "packet" || p.alias.base === "box");
  const measure = pairs.find((p) => p.alias.base === "kg" || p.alias.base === "litre");
  if (!count || !measure) return null;
  return {
    count: { quantity: count.value, unit: count.alias.base },
    measure: { unit: measure.alias.base, size: Math.round(measure.value * measure.alias.factor * 1000) / 1000 },
  };
}

/**
 * A correction in a product name: "ഉരുളക്കിഴങ്ങ് കുരുവിളക്കിഴങ്ങല്ല" (potato, not kuruvila). The word with the negation
 * is the wrong name; the other name is the right one. Null when the sentence is not a correction.
 */
export function correctionOf(text: string): { rejected: string; accepted: string } | null {
  const ATTACHED = ["ല്ല"]; // Malayalam negation fused to the word: കുരുവിളക്കിഴങ്ങല്ല
  const STANDALONE = ["അല്ല", "nahi", "नहीं"]; // negation as a word after the wrong name
  const words = text.replace(/[.,!?।]/g, " ").split(/\s+/).filter(Boolean);
  const accepted: string[] = [];
  let rejected: string | null = null;
  for (const w of words) {
    const suffix = ATTACHED.find((n) => w.endsWith(n) && w.length > n.length);
    if (suffix) {
      rejected = normalize(w.slice(0, -suffix.length));
      continue;
    }
    if (STANDALONE.includes(w)) {
      const prev = accepted.pop();
      if (prev) rejected = normalize(prev);
      continue;
    }
    // Numbers and units are not part of a name.
    if (numericValue(w) === null && !unitAlias(w)) accepted.push(w);
  }
  if (!rejected || accepted.length === 0) return null;
  return { rejected, accepted: accepted.join(" ") };
}

/** Words that are never part of a product name: numbers, units, prices and the words around them. */
const NOT_A_NAME = [...CURRENCY, ...PRICE, ...PER_UNIT, ...WHOLE, "for", "one", "each", "per", "at", "rs", "product", "add", "new", "naya", "jodo", "joda", "puthiya", "cherkkam", "cherkkuka", "ചേർക്കൂ", "ചേർക്കാം", "പുതിയ", "പ്രോഡക്റ്റ്", "ഉണ്ട്"];

/**
 * The product name in a sentence, read from the words when the model gives none: whatever is left after
 * the numbers, units, prices and command words. "സൺഫ്ലവർ ഓയിൽ 1 ലിറ്റർ 5 പീസ്" gives "സൺഫ്ലവർ ഓയിൽ".
 */
export function nameFromWords(text: string): string {
  return normalize(text)
    .split(" ")
    .filter((t) => t && numericValue(t) === null && !unitAlias(t) && !NOT_A_NAME.includes(t))
    .join(" ");
}

/**
 * Reads the reply. `asked` is the detail Helper just asked for: a bare number answers it ("Nalpathu"
 * to "price?" is the price, not a quantity).
 */
export function readSlots(text: string, asked?: "unit" | "quantity" | "price"): Slots {
  const tokens = normalize(text).split(" ").filter(Boolean);
  const out: Slots = {};
  if (hasPhrase(tokens, PER_UNIT)) out.basis = "each";
  else if (hasPhrase(tokens, WHOLE)) out.basis = "total";

  const firstUnit = tokens.map((t) => unitAlias(t)).find((u) => u) ?? undefined;
  const priceNumbers: number[] = [];
  const quantityNumbers: { value: number; index: number }[] = [];
  const unknown: { value: number; index: number }[] = [];

  tokens.forEach((token, i) => {
    const value = numericValue(token);
    if (value === null) return;
    const prev = tokens[i - 1] ?? "";
    const next = tokens[i + 1] ?? "";
    // "for one" and "ek ka" say the price basis; the number is not a quantity.
    if (prev === "for" || next === "ka") return;
    if (CURRENCY.includes(prev) || CURRENCY.includes(next) || nearBefore(tokens, i, PRICE)) {
      priceNumbers.push(value);
    } else if (unitAlias(next)) {
      quantityNumbers.push({ value, index: i });
    } else {
      unknown.push({ value, index: i });
    }
  });

  // Numbers with no marker: the first fills the quantity, the next fills the price.
  let quantity = quantityNumbers[0];
  const rest = [...unknown];
  if (!quantity && rest.length && asked !== "price") quantity = rest.shift();
  if (quantity) {
    const alias = unitAlias(tokens[quantity.index + 1] ?? "") ?? unitAlias(tokens[quantity.index - 1] ?? "");
    if (alias) {
      out.unit = alias;
      out.quantity = Math.round(quantity.value * alias.factor * 1000) / 1000;
    } else {
      out.quantity = quantity.value;
    }
  }
  if (firstUnit && !out.unit) out.unit = firstUnit;
  if (priceNumbers.length) out.price = priceNumbers[0];
  else if (rest.length) out.price = rest[0]!.value;
  return out;
}
