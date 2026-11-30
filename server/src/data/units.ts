// Metric units and Indian rupee rules. Every quantity is stored in one base unit per product, so stock
// and bills always add up. Anything that cannot be converted safely is refused and the shopkeeper is asked again.

export type BaseUnit = "kg" | "litre" | "piece" | "packet" | "box";

export const BASE_UNITS: readonly BaseUnit[] = ["kg", "litre", "piece", "packet", "box"];

/** Low-stock warning level in base units: below 5 pieces, below 2 kg, below 2 litres. */
export const DEFAULT_LOW_STOCK: Record<BaseUnit, number> = { kg: 2, litre: 2, piece: 5, packet: 5, box: 5 };

type Alias = { base: BaseUnit; factor: number };

// Spoken and typed unit words in English, Hindi and Malayalam (Roman and native script).
const ALIASES: Record<string, Alias> = {
  kg: { base: "kg", factor: 1 }, kgs: { base: "kg", factor: 1 }, kilo: { base: "kg", factor: 1 },
  kilos: { base: "kg", factor: 1 }, kilogram: { base: "kg", factor: 1 }, kilograms: { base: "kg", factor: 1 },
  किलो: { base: "kg", factor: 1 }, किलोग्राम: { base: "kg", factor: 1 }, കിലോ: { base: "kg", factor: 1 }, കെജി: { base: "kg", factor: 1 }, "കെ.ജി": { base: "kg", factor: 1 }, കിലോഗ്രാം: { base: "kg", factor: 1 },
  g: { base: "kg", factor: 0.001 }, gm: { base: "kg", factor: 0.001 }, gram: { base: "kg", factor: 0.001 },
  grams: { base: "kg", factor: 0.001 }, ग्राम: { base: "kg", factor: 0.001 }, ഗ്രാം: { base: "kg", factor: 0.001 },
  litre: { base: "litre", factor: 1 }, liter: { base: "litre", factor: 1 }, litres: { base: "litre", factor: 1 },
  liters: { base: "litre", factor: 1 }, l: { base: "litre", factor: 1 }, ltr: { base: "litre", factor: 1 },
  ltrs: { base: "litre", factor: 1 }, लीटर: { base: "litre", factor: 1 }, ലിറ്റർ: { base: "litre", factor: 1 }, ലീറ്റർ: { base: "litre", factor: 1 }, ലിറ്റ്ർ: { base: "litre", factor: 1 },
  ml: { base: "litre", factor: 0.001 }, millilitre: { base: "litre", factor: 0.001 },
  milliliter: { base: "litre", factor: 0.001 }, मिली: { base: "litre", factor: 0.001 }, മില്ലി: { base: "litre", factor: 0.001 },
  piece: { base: "piece", factor: 1 }, pieces: { base: "piece", factor: 1 }, pc: { base: "piece", factor: 1 },
  pcs: { base: "piece", factor: 1 }, nos: { base: "piece", factor: 1 }, पीस: { base: "piece", factor: 1 },
  पीसेस: { base: "piece", factor: 1 }, പീസ്: { base: "piece", factor: 1 }, പീസുകൾ: { base: "piece", factor: 1 }, എണ്ണം: { base: "piece", factor: 1 },
  packet: { base: "packet", factor: 1 }, packets: { base: "packet", factor: 1 }, pack: { base: "packet", factor: 1 },
  packs: { base: "packet", factor: 1 }, pkt: { base: "packet", factor: 1 }, पैकेट: { base: "packet", factor: 1 },
  पैक: { base: "packet", factor: 1 }, പാക്കറ്റ്: { base: "packet", factor: 1 }, പാക്കറ്റുകൾ: { base: "packet", factor: 1 }, പായ്ക്കറ്റ്: { base: "packet", factor: 1 }, പാക്ക്: { base: "packet", factor: 1 },
  box: { base: "box", factor: 1 }, boxes: { base: "box", factor: 1 }, बॉक्स: { base: "box", factor: 1 },
  डिब्बा: { base: "box", factor: 1 }, ബോക്സ്: { base: "box", factor: 1 }, ബോക്സുകൾ: { base: "box", factor: 1 }, പെട്ടി: { base: "box", factor: 1 },
};

/** The base unit and conversion for a unit word, or null when the word is not a known unit. */
export function unitAlias(word: string): Alias | null {
  return ALIASES[word.trim().toLowerCase()] ?? ALIASES[word.trim()] ?? null;
}

/** Converts a quantity in the given unit to the product's base unit. Null if the units do not match. */
export function convertToBase(value: number, unitWord: string, productBase: BaseUnit): number | null {
  const alias = unitAlias(unitWord);
  if (!alias || alias.base !== productBase) return null;
  return Math.round(value * alias.factor * 1000) / 1000;
}

/**
 * A product's stock is counted in its counting unit (piece, packet, box, or the measure itself). A quantity
 * said in the measure (1 litre) or in the counting unit (5 piece) is converted to counting units: a
 * 1 litre bottle (packSize 1) said as "2 litre" is 2 pieces. Null when the unit does not fit the product.
 */
export function toCountUnits(
  value: number,
  unitWord: string,
  p: { unit: BaseUnit; measureUnit: BaseUnit; packSize: number },
): number | null {
  const alias = unitAlias(unitWord);
  if (!alias) return null;
  if (alias.base === p.unit) return Math.round(value * alias.factor * 1000) / 1000;
  if (alias.base === p.measureUnit && p.measureUnit !== p.unit && p.packSize > 0) {
    return Math.round((value * alias.factor * 1000) / p.packSize) / 1000;
  }
  return null;
}

/** "2 kg", "1 piece", "3 pieces", "1 packet". Keeps at most three decimals. */
export function formatQuantity(value: number, unit: BaseUnit): string {
  const n = Math.round(value * 1000) / 1000;
  if (unit === "kg") return `${n} kg`;
  const singular: Record<Exclude<BaseUnit, "kg">, [string, string]> = {
    litre: ["litre", "litres"],
    piece: ["piece", "pieces"],
    packet: ["packet", "packets"],
    box: ["box", "boxes"],
  };
  const [one, many] = singular[unit];
  return `${n} ${n === 1 ? one : many}`;
}

/** Indian digit grouping: 1,66,000 and 12,34,567. */
export function groupIndian(whole: number): string {
  const s = Math.trunc(Math.abs(whole)).toString();
  if (s.length <= 3) return (whole < 0 ? "-" : "") + s;
  const last3 = s.slice(-3);
  const rest = s.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  return (whole < 0 ? "-" : "") + rest + "," + last3;
}

/** Paise to a rupee string with Indian grouping: 16600 -> "166", 1660000 -> "16,600", 12550 -> "125.50". */
export function formatINR(paise: number): string {
  const rupees = paise / 100;
  const whole = Math.trunc(rupees);
  const fraction = Math.round(Math.abs(paise % 100));
  return fraction === 0 ? groupIndian(whole) : `${groupIndian(whole)}.${String(fraction).padStart(2, "0")}`;
}

export const MAX_RUPEES_PER_UNIT = 100_000;

/**
 * A price typed by the shopkeeper, in rupees per base unit. Must be a positive amount with at most two
 * decimals and below one lakh per unit. Returns paise, or a reason it was refused.
 */
export function priceToPaise(rupees: number): { ok: true; paise: number } | { ok: false; reason: string } {
  if (!Number.isFinite(rupees) || rupees <= 0) return { ok: false, reason: "The price must be more than zero." };
  if (rupees > MAX_RUPEES_PER_UNIT) return { ok: false, reason: "That price is too high. Please check it." };
  const paise = Math.round(rupees * 100);
  if (Math.abs(paise - rupees * 100) > 1e-6) return { ok: false, reason: "Use at most two decimal places for rupees." };
  return { ok: true, paise };
}
