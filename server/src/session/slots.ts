import { normalize } from "../data/matching.js";
import { unitAlias } from "../data/units.js";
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
