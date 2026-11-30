import { prisma } from "../db.js";
import { matchProduct, normalize, similarity, type Matchable, type MatchResult } from "../data/matching.js";
import { addProducts, updateProduct } from "../data/inventory.js";
import { confirmBill } from "../data/billing.js";
import {
  toCountUnits,
  formatINR,
  formatQuantity,
  priceToPaise,
  unitAlias,
  type BaseUnit,
} from "../data/units.js";
import type { Lang } from "../voice/phrases.js";
import { containsWord, ABORT_WORDS, COMPLETE_WORDS, CHANGE_WORDS, SAME_AS_LAST_WORDS, YES_WORDS, matchStartFuzzy, remainderAfterStart, type StartCommand } from "./commands.js";
import { OVERRIDE_WORDS, QUESTION_WORDS, numberWord, parseNumber } from "./numbers.js";
import { correctionOf, nameFromWords, readPack, readSlots, type Slots } from "./slots.js";
import { contextFor, type ConvoTurn } from "./context.js";
import { dueFromWords, taskFromWords } from "./reminderLocal.js";
import { extractUpdate, inventoryIntent, parseReminder, resolveProduct, salesIntent, understandItems } from "./llm.js";
import { say, quantityText, unitWord } from "./flowText.js";
import { msg } from "./messages.js";
import { formatWhen, istStartOfDay } from "./time.js";

// The five command flows, plus the read-only inventory check. Each one plugs into the session engine
// through CommandFlow. Data is written only in commit(), after the shopkeeper says OK.
// Every quantity is stored in the product's base unit; every price is checked and kept in paise.

export type FlowState = Record<string, unknown>;
export type Card = { title: string; lines: string[] };
export type CommitResult = "saved" | "nothing";

export type FlowCtx = {
  userId: string;
  lang: Lang;
  text: string;
  state: FlowState;
  memory: unknown;
  /** The earlier turns of this command (oldest first), so replies can refer back to them. */
  history: ConvoTurn[];
};

export type FlowOutput = {
  reply: string;
  state: FlowState;
  card?: Card;
  /** True when the reply is a read-back that needs an OK (or cancel) next. */
  askingConfirm?: boolean;
};

export interface CommandFlow {
  /** Words that confirm a read-back, in addition to the global yes and complete words. */
  confirmWords: string[];
  /** Reply when the session opens. `ctx.text` holds what came after the start phrase, if anything. */
  start(ctx: FlowCtx): Promise<FlowOutput>;
  /** Reply to one shopkeeper turn inside the session. */
  handle(ctx: FlowCtx): Promise<FlowOutput>;
  /** The read-back to say before saving, or null if nothing is ready to save. */
  readBack(state: FlowState, lang: Lang): string | null;
  /** Writes the data. Returns "nothing" when there was nothing to write. Throws on failure. */
  commit(ctx: { userId: string; state: FlowState }): Promise<CommitResult>;
  /** True for flows that only read data (sales, stock): closing them is not a save. */
  readOnly?: boolean;
  /** The one-line memory of this session, written from the saved data (never from a model's guess). */
  memoryLine(state: FlowState, outcome: "COMPLETED" | "ABORTED"): string | null;
  /** True when a plain "ok" finishes the command (a bill: "ok" after the total reads the bill back, the next "ok" saves). */
  yesFinishes?: boolean;
  /** Extra words said after a successful save (a low stock reminder). Null when there is nothing to add. */
  afterSave?(state: FlowState, lang: Lang): string | null;
}

type Product = {
  id: string;
  name: string;
  aliases: string[];
  /** The unit stock is counted in (piece for a bottle sold by the litre). */
  unit: BaseUnit;
  /** The measure the product is sold by (litre). Equal to unit when there is no pack. */
  measureUnit: BaseUnit;
  /** How much of measureUnit one counted unit holds. */
  packSize: number;
  pricePaise: number;
  stock: number;
  lowStockThreshold: number;
  costPaise: number | null;
  createdAt: Date;
};

async function loadProducts(userId: string): Promise<Product[]> {
  const rows = await prisma.product.findMany({ where: { userId } });
  return rows.map((p) => ({
    ...p,
    unit: (p.countUnit ?? p.unit) as BaseUnit,
    measureUnit: p.unit as BaseUnit,
    packSize: Number(p.packSize),
    stock: Number(p.stock),
    lowStockThreshold: Number(p.lowStockThreshold),
  }));
}

function lookup(query: string, items: Matchable[]): MatchResult {
  return matchProduct(query, items);
}

/**
 * Product lookup for the shop's catalogue: spelling and aliases first. If nothing matches, the model
 * picks from the shop's own product names (accents and other words for the same thing).
 */
async function lookupProduct(query: string, items: Matchable[], context = ""): Promise<MatchResult> {
  const exact = matchProduct(query, items);
  if (exact.kind !== "none") return exact;
  const name = await resolveProduct(query, items.map((i) => i.name), context);
  const item = name ? items.find((i) => i.name === name) : undefined;
  return item ? { kind: "match", productId: item.id, score: 0.9 } : exact;
}

function byId(products: Product[], id: string) {
  return products.find((p) => p.id === id);
}

/** "dairy milk" -> "Dairy Milk": product names are stored in title case. */
export function titleCase(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .map((w) => (w.length ? w[0]!.toUpperCase() + w.slice(1).toLowerCase() : w))
    .join(" ");
}

const REMOVE_WORDS = ["remove", "delete", "hatao", "hata", "ഒഴിവാക്കൂ", "മാറ്റൂ", "हटाओ"];
const LAST_WORDS = ["last", "akhri", "avasaanam", "അവസാന", "आखिरी"];
const LOW_WORDS = ["low", "kam", "kuranja", "കുറഞ്ഞ", "കുറവ്", "कम", "less", "finish", "khatam"];
const TODAY_WORDS = ["today", "aaj", "innu", "ഇന്ന്", "आज"];
const PRICE_WORDS = ["price", "rate", "daam", "vila", "വില", "दाम", "kitne", "kitna", "ethra", "cost", "പീസിന്", "ഒന്നിന്", "per piece"];

function mentionsAny(text: string, words: string[]): boolean {
  return containsWord(text, words) !== null;
}

// ---------------------------------------------------------------------------
// 1. Add product
// ---------------------------------------------------------------------------

type AddItem = {
  name: string;
  unit?: BaseUnit;
  quantity?: number;
  pricePaise?: number;
  totalRupees?: number;
  /** "1 litre" per counted unit, when the shopkeeper said both (1 litre, 5 piece). */
  measure?: { unit: BaseUnit; size: number };
};
type AddState = { items: AddItem[]; ask?: { index: number; field: "unit" | "quantity" | "price" } };
type AddField = "unit" | "quantity" | "price";
type ModelItem = { quantity?: number | null; unit?: string | null; price?: number | null };

function isMissing(item: AddItem, field: AddField): boolean {
  if (field === "unit") return item.unit === undefined;
  if (field === "quantity") return item.quantity === undefined;
  return item.pricePaise === undefined;
}

function askFor(field: AddField, name: string, lang: Lang): string {
  return field === "unit" ? say.askUnit(name, lang) : field === "quantity" ? say.addQuantity(name, lang) : say.addAskPrice(name, lang);
}

/** Sets the item's price per unit. A total waits for its quantity. Returns the reason when refused. */
function applyPrice(item: AddItem, rupees: number, basis: "each" | "total" | undefined): string | undefined {
  if (basis === "total" && item.quantity === undefined) {
    item.totalRupees = rupees;
    return undefined;
  }
  const perUnit = basis === "total" ? rupees / (item.quantity ?? 1) : rupees;
  const priced = priceToPaise(Math.round(perUnit * 100) / 100);
  if (!priced.ok) return priced.reason;
  item.pricePaise = priced.paise;
  return undefined;
}

/**
 * Fills every detail this reply gives, whichever one was asked for. The reply's own words come first;
 * the model's reading only fills what those words left out. Returns the reason when a price is refused.
 */
function applySlots(item: AddItem, slots: Slots, model?: ModelItem): string | undefined {
  const modelAlias = model?.unit ? unitAlias(model.unit) : null;
  const newUnit = slots.unit ?? modelAlias ?? null;
  if (item.unit === undefined && newUnit) {
    item.unit = newUnit.base;
    // A quantity given before the unit ("500", then "grams") is converted now.
    if (slots.quantity === undefined && item.quantity !== undefined && newUnit.factor !== 1) {
      item.quantity = Math.round(item.quantity * newUnit.factor * 1000) / 1000;
    }
  }
  if (item.quantity === undefined) {
    const fromModel = model?.quantity != null ? Math.round(model.quantity * (modelAlias?.factor ?? 1) * 1000) / 1000 : undefined;
    const q = slots.quantity ?? fromModel;
    if (q !== undefined && q > 0) item.quantity = q;
  }
  if (item.pricePaise === undefined && item.totalRupees !== undefined && item.quantity !== undefined) {
    const reason = applyPrice(item, item.totalRupees, "total");
    if (reason) return reason;
  }
  if (item.pricePaise === undefined) {
    const rupees = slots.price ?? model?.price ?? undefined;
    if (rupees !== undefined && rupees !== null) return applyPrice(item, rupees, slots.basis);
  }
  return undefined;
}

/** The missing detail to ask for next, in order: unit, then quantity, then price. */
function missingField(item: AddItem): "unit" | "quantity" | "price" | null {
  if (item.unit === undefined) return "unit";
  if (item.quantity === undefined) return "quantity";
  if (item.pricePaise === undefined) return "price";
  return null;
}

function addItemText(i: AddItem, lang: Lang): string {
  const word = i.measure ? unitWord(i.measure.unit, lang) : "";
  const packNote = i.measure
    ? lang === "ml" ? ` (ഒന്നിന് ${i.measure.size} ${word})` : lang === "hi" ? ` (har ek ${i.measure.size} ${word})` : ` (${i.measure.size} ${word} each)`
    : "";
  return say.addItemLine(i.name, quantityText(i.quantity ?? 0, i.unit ?? "piece", lang) + packNote, formatINR(i.pricePaise ?? 0), lang);
}

const addFlow: CommandFlow = {
  confirmWords: ["add", "ആഡ്", "जोड़ो"],

  async start(ctx) {
    if (ctx.text) return this.handle(ctx);
    return { reply: msg("started", ctx.lang), state: ctx.state };
  },

  async handle(ctx) {
    const prior = ctx.state as Partial<AddState>;
    const s: AddState = { ...prior, items: prior.items ?? [] };
    const products = await loadProducts(ctx.userId);

    // A correction ("ഉരുളക്കിഴങ്ങ് കുരുവിളക്കിഴങ്ങല്ല"): the name Helper got wrong is replaced by the right one.
    const fix = correctionOf(ctx.text);
    if (fix && s.items.length > 0) {
      const wrong = s.items.find((i) => similarity(normalize(i.name), fix.rejected) >= 0.7);
      if (wrong) {
        wrong.name = titleCase(fix.accepted);
        return readyOrAsk(s, ctx.lang);
      }
    }

    // A reply that names a different product ("Onion 2 kg") is new items, not the answer to the question.
    const askedItem = s.ask ? s.items[s.ask.index] : undefined;
    const u0 = askedItem ? await understandItems(ctx.text, ctx.lang, contextFor(ctx.history)) : null;
    const otherItems = (u0?.items ?? []).filter(
      // A name is a product only if it has letters and is not a unit: a bare "50" or "kg" answers Helper's question, it is not a new item.
      (i) => i.name && /\p{L}/u.test(i.name) && !unitAlias(i.name) && askedItem && normalize(i.name) !== normalize(askedItem.name),
    );
    if (s.ask && otherItems.length > 0) s.ask = undefined;

    if (s.ask) {
      const item = s.items[s.ask.index];
      if (!item) {
        s.ask = undefined;
      } else {
        // Every detail in the reply counts ("piece, 3 piece" gives the unit and the quantity).
        const model = u0?.items.find((i) => !i.name || normalize(i.name) === normalize(item.name));
        const reason = applySlots(item, readSlots(ctx.text, s.ask.field), model);
        if (reason) return { reply: say.badPrice(reason, item.name, ctx.lang), state: s };
        // Still missing what was asked: ask again, with the options.
        if (isMissing(item, s.ask.field)) return { reply: askFor(s.ask.field, item.name, ctx.lang), state: s };
        s.ask = undefined;
      }
    } else if (mentionsAny(ctx.text, REMOVE_WORDS) && mentionsAny(ctx.text, LAST_WORDS)) {
      const removed = s.items.pop();
      if (!removed) return { reply: say.nothingToRemove(ctx.lang), state: s };
      return readyOrAsk(s, ctx.lang, say.removed(removed.name, ctx.lang));
    } else {
      const u = u0 ?? (await understandItems(ctx.text, ctx.lang, contextFor(ctx.history)));
      let note: string | undefined;
      for (const it of u?.items ?? []) {
        if (!it.name) continue;
        const alias = it.unit ? unitAlias(it.unit) : null;
        const quantity = it.quantity != null ? (alias ? Math.round(it.quantity * alias.factor * 1000) / 1000 : it.quantity) : undefined;
        const existing = s.items.find((x) => normalize(x.name) === normalize(it.name));
        if (existing) {
          if (quantity !== undefined) existing.quantity = quantity;
          if (alias) existing.unit = alias.base;
          if (it.price != null) {
            const priced = priceToPaise(it.price);
            if (priced.ok) existing.pricePaise = priced.paise;
            else note = say.badPrice(priced.reason, it.name, ctx.lang);
          }
          continue;
        }
        const clash = await lookupProduct(it.name, products, contextFor(ctx.history));
        if (clash.kind === "match") {
          note = say.addExists(it.name, ctx.lang);
          continue;
        }
        const item: AddItem = { name: titleCase(it.name), unit: alias?.base, quantity };
        // With one item in the sentence, the words fill in whatever the model missed (the price basis too).
        const single = (u?.items ?? []).filter((x) => x.name).length === 1;
        const pack = readPack(ctx.text);
        if (pack && single) {
          item.unit = pack.count.unit;
          item.quantity = pack.count.quantity;
          item.measure = pack.measure;
        }
        const reason = applySlots(item, single ? readSlots(ctx.text) : {}, it);
        if (reason) note = say.badPrice(reason, it.name, ctx.lang);
        s.items.push(item);
      }
      // The model gave no product (or failed): read the name and the numbers from the words themselves.
      if ((u?.items ?? []).filter((i) => i.name).length === 0) {
        const local = readSlots(ctx.text);
        const name = nameFromWords(ctx.text);
        // A name said on its own (the first step) is taken too; a yes, done or cancel word never is.
        const isCommandWord = containsWord(ctx.text, [...YES_WORDS, ...COMPLETE_WORDS, ...ABORT_WORDS]) !== null;
        if (name && !isCommandWord && (local.quantity !== undefined || local.price !== undefined || local.unit || s.items.length === 0)) {
          const item: AddItem = { name: titleCase(name) };
          const pack = readPack(ctx.text);
          if (pack) {
            item.unit = pack.count.unit;
            item.quantity = pack.count.quantity;
            item.measure = pack.measure;
          }
          const reason = applySlots(item, local);
          if (reason) note = say.badPrice(reason, item.name, ctx.lang);
          s.items.push(item);
        }
      }
      if (note && s.items.length === 0) return { reply: note, state: s };
      if (note) return readyOrAsk(s, ctx.lang, note);
    }
    return readyOrAsk(s, ctx.lang);
  },

  readBack(state, lang) {
    const s = state as AddState;
    if (!s.items || s.items.length === 0 || s.ask) return null;
    if (s.items.some((i) => missingField(i) !== null)) return null;
    const list = `${say.addCount(s.items.length, lang)}: ${s.items.map((i) => addItemText(i, lang)).join(", ")}`;
    return say.addReadBack(list, lang);
  },

  async commit({ userId, state }) {
    const items = (state as Partial<AddState>).items ?? [];
    if (items.length === 0) return "nothing";
    // Never save a product whose unit, quantity or price is still missing (the shopkeeper said "ok" too early).
    if (items.some((i) => missingField(i) !== null)) throw new Error("Product details incomplete");
    await addProducts(
      userId,
      items.map((i) => ({
        name: i.name,
        // A bottle sold by the litre and counted in pieces is stored as the measure, with the counting unit and pack size.
        unit: i.measure?.unit ?? i.unit!,
        countUnit: i.measure ? i.unit! : undefined,
        packSize: i.measure?.size,
        pricePaise: i.pricePaise!,
        stock: i.quantity!,
      })),
    );
    return "saved";
  },

  memoryLine(state, outcome) {
    const items = ((state as Partial<AddState>).items ?? []).filter((i) => missingField(i) === null);
    if (items.length === 0) return null;
    const list = items.map((i) => `${i.name} ${formatQuantity(i.quantity!, i.unit!)} at Rs ${formatINR(i.pricePaise!)}`).join("; ");
    return outcome === "COMPLETED" ? `Added products: ${list}` : `Cancelled adding: ${list}`;
  },
};

/** Asks for the next gap, or reads back when the list is complete. */
function readyOrAsk(s: AddState, lang: Lang, prefix?: string): FlowOutput {
  if (s.items.length === 0) {
    // Inside the add flow, "not understood" is the wrong answer: Helper asks for the product instead.
    return { reply: prefix ?? say.addWhichProduct(lang), state: s };
  }
  for (let index = 0; index < s.items.length; index++) {
    const field = missingField(s.items[index]!);
    if (!field) continue;
    s.ask = { index, field };
    const name = s.items[index]!.name;
    const question =
      field === "unit" ? say.askUnit(name, lang) : field === "quantity" ? say.addQuantity(name, lang) : say.addAskPrice(name, lang);
    return { reply: [prefix, question].filter(Boolean).join(" "), state: s };
  }
  const readBack = addFlow.readBack(s, lang)!;
  return { reply: [prefix, readBack].filter(Boolean).join(" "), state: s, askingConfirm: true };
}

// ---------------------------------------------------------------------------
// 2. Update product
// ---------------------------------------------------------------------------

type UpdateChange = {
  productId: string;
  name: string;
  unit: BaseUnit;
  oldPricePaise: number;
  newPricePaise?: number;
  oldStock: number;
  newStock?: number;
};
type UpdateState = {
  changes: UpdateChange[];
  ask?: { options: { id: string; name: string }[]; pricePaise: number | null; stock: number | null; stockUnit: string | null };
};

/** The words of an update read-back in each language. Malayalam and Hindi never use English connecting words. */
const UPDATE_WORDS: Record<Lang, { price: (a: string, b: string) => string; stock: (a: string, b: string) => string }> = {
  en: { price: (a, b) => `price ${a} to ${b} rupees`, stock: (a, b) => `stock ${a} to ${b}` },
  hi: { price: (a, b) => `दाम ${a} से ${b} रुपये`, stock: (a, b) => `स्टॉक ${a} से ${b}` },
  ml: { price: (a, b) => `വില ${a}-ൽ നിന്ന് ${b} രൂപ`, stock: (a, b) => `സ്റ്റോക്ക് ${a}-ൽ നിന്ന് ${b}` },
};

function updateText(c: UpdateChange, lang: Lang): string {
  const words = UPDATE_WORDS[lang];
  const parts: string[] = [];
  if (c.newPricePaise !== undefined) parts.push(words.price(formatINR(c.oldPricePaise), formatINR(c.newPricePaise)));
  if (c.newStock !== undefined) parts.push(words.stock(quantityText(c.oldStock, c.unit, lang), quantityText(c.newStock, c.unit, lang)));
  return `${c.name}: ${parts.join(", ")}`;
}

/** Adds the price and/or stock change for one product. The stock unit must match the product's unit. */
function addUpdateChange(
  s: UpdateState,
  products: Product[],
  productId: string,
  pricePaise: number | null,
  stock: number | null,
  stockUnit: string | null,
  lang: Lang,
): FlowOutput {
  const product = byId(products, productId)!;
  let newStock: number | undefined;
  if (stock !== null) {
    if (!stockUnit) return { reply: say.askStockUnit(product.name, product.unit, lang), state: s };
    const converted = toCountUnits(stock, stockUnit, product);
    if (converted === null) return { reply: say.unitMismatch(product.name, product.unit, lang), state: s };
    newStock = converted;
  }
  const existing = s.changes.find((c) => c.productId === productId);
  const change: UpdateChange = existing ?? {
    productId,
    name: product.name,
    unit: product.unit,
    oldPricePaise: product.pricePaise,
    oldStock: product.stock,
  };
  if (pricePaise !== null) change.newPricePaise = pricePaise;
  if (newStock !== undefined) change.newStock = newStock;
  if (!existing) s.changes.push(change);
  return { reply: say.updateReadBack(s.changes.map((c) => updateText(c, lang)).join("; "), lang), state: s, askingConfirm: true };
}

const updateFlow: CommandFlow = {
  confirmWords: [],

  async start(ctx) {
    if (ctx.text) return this.handle(ctx);
    return { reply: msg("started", ctx.lang), state: ctx.state };
  },

  async handle(ctx) {
    const prior = ctx.state as Partial<UpdateState>;
    const s: UpdateState = { ...prior, changes: prior.changes ?? [] };
    const products = await loadProducts(ctx.userId);

    // Answering "Milma milk or Milma curd?": the pick applies the price or stock asked for earlier.
    if (s.ask) {
      const ask = s.ask;
      const pick = lookup(ctx.text, ask.options.map((o) => ({ id: o.id, name: o.name, aliases: [] as string[] })));
      if (pick.kind !== "match") {
        return { reply: say.choose(ask.options[0]!.name, ask.options[1]?.name ?? "", ctx.lang), state: s };
      }
      s.ask = undefined;
      return addUpdateChange(s, products, pick.productId, ask.pricePaise, ask.stock, ask.stockUnit, ctx.lang);
    }

    const fields = await extractUpdate(ctx.text, contextFor(ctx.history));
    if (!fields.name) return { reply: msg("unknown", ctx.lang), state: s };
    if (fields.priceRupees === null && fields.stock === null) return { reply: msg("unknown", ctx.lang), state: s };
    let pricePaise: number | null = null;
    if (fields.priceRupees !== null) {
      const priced = priceToPaise(fields.priceRupees);
      if (!priced.ok) return { reply: priced.reason, state: s };
      pricePaise = priced.paise;
    }
    const hit = await lookupProduct(fields.name, products, contextFor(ctx.history));
    if (hit.kind === "none") return { reply: say.notInStock(ctx.lang), state: s };
    if (hit.kind === "candidates") {
      const options = hit.candidates.map((c) => ({ id: c.productId, name: byId(products, c.productId)!.name }));
      s.ask = { options, pricePaise, stock: fields.stock, stockUnit: fields.stockUnit };
      return { reply: say.choose(options[0]!.name, options[1]?.name ?? "", ctx.lang), state: s };
    }
    return addUpdateChange(s, products, hit.productId, pricePaise, fields.stock, fields.stockUnit, ctx.lang);
  },

  readBack(state, lang) {
    const s = state as UpdateState;
    if (!s.changes || s.changes.length === 0 || s.ask) return null;
    return say.updateReadBack(s.changes.map((c) => updateText(c, lang)).join("; "), lang);
  },

  async commit({ userId, state }) {
    const changes = (state as Partial<UpdateState>).changes ?? [];
    if (changes.length === 0) return "nothing";
    for (const c of changes) {
      await updateProduct(userId, c.productId, {
        pricePaise: c.newPricePaise,
        setStock: c.newStock,
      });
    }
    return "saved";
  },

  memoryLine(state, outcome) {
    const changes = (state as Partial<UpdateState>).changes ?? [];
    if (changes.length === 0) return null;
    const list = changes.map((c) => updateText(c, "en")).join("; ");
    return outcome === "COMPLETED" ? `Updated ${list}` : `Cancelled update: ${list}`;
  },
};

// ---------------------------------------------------------------------------
// 3. Billing
// ---------------------------------------------------------------------------

type BillLine = { productId: string; name: string; unit: BaseUnit; quantity: number; unitPricePaise: number };
type BillAsk =
  | { type: "choose"; quantity: number; options: { id: string; name: string }[] }
  | { type: "lowStock"; productId: string; name: string; unit: BaseUnit; addQty: number; left: number; replace: boolean }
  | { type: "unknown"; name: string };
type BillState = {
  lines: BillLine[];
  ask?: BillAsk;
  overridePaise?: number;
  /** Products that will be low after this sale. Reminded after the bill is saved, never as a question. */
  lowWarnings?: { productId: string; name: string; left: number; unit: BaseUnit }[];
};

function billTotals(s: BillState) {
  const subtotal = s.lines.reduce((sum, l) => sum + Math.round(l.quantity * l.unitPricePaise), 0);
  const total = s.overridePaise ?? subtotal;
  return { subtotal, total, discount: subtotal - total };
}

function billLinesText(lines: BillLine[]): string {
  return lines.map((l) => `${formatQuantity(l.quantity, l.unit)} ${l.name}`).join(", ");
}

const YES = (text: string) => containsWord(text, YES_WORDS) !== null;

/** The amount said beside a product's name ("ബിസ്ക്കറ്റ് 1", "2 biscuit"), or null when there is none. */
function numberNextTo(text: string, name: string): number | null {
  const tokens = normalize(text).split(" ").filter(Boolean);
  const first = normalize(name).split(" ")[0] ?? "";
  const at = tokens.findIndex((t) => t === first || (first.length > 2 && similarity(t, first) >= 0.8));
  if (at < 0) return null;
  const numberOf = (t: string | undefined): number | null => {
    if (!t) return null;
    if (/^\d+(\.\d+)?$/.test(t)) return Number(t);
    return numberWord(t) ?? null;
  };
  return numberOf(tokens[at + 1]) ?? numberOf(tokens[at + 2]) ?? numberOf(tokens[at - 1]);
}

/** Every product whose name, alias or near spelling appears in the sentence. */
function productsNamedIn(text: string, products: Product[]): Product[] {
  const padded = ` ${normalize(text)} `;
  const tokens = normalize(text).split(" ").filter(Boolean);
  return products.filter((p) =>
    [p.name, ...p.aliases].some((name) => {
      const n = normalize(name);
      if (!n) return false;
      if (padded.includes(` ${n} `)) return true;
      const words = n.split(" ").length;
      for (let len = Math.max(1, words - 1); len <= words + 1; len++) {
        for (let i = 0; i + len <= tokens.length; i++) {
          if (similarity(tokens.slice(i, i + len).join(" "), n) >= 0.8) return true;
        }
      }
      return false;
    }),
  );
}

const billingFlow: CommandFlow = {
  yesFinishes: true,
  confirmWords: [],

  async start(ctx) {
    if (ctx.text) return this.handle(ctx);
    return { reply: msg("started", ctx.lang), state: ctx.state };
  },

  async handle(ctx) {
    const prior = ctx.state as Partial<BillState>;
    const s: BillState = { ...prior, lines: prior.lines ?? [] };
    const products = await loadProducts(ctx.userId);

    // Answers to Helper's own questions come first.
    if (s.ask) {
      const ask = s.ask;
      s.ask = undefined;
      if (ask.type === "lowStock") {
        if (YES(ctx.text)) {
          const reply = addLine(s, products, ask.productId, ask.addQty, ctx.lang, { skipLowStockCheck: true, replace: ask.replace });
          if (reply) return { reply, state: s };
          return billingReply(s, ctx.lang);
        }
        // Not a yes: ask again and keep the question open. An unclear answer must not drop the bill's question.
        s.ask = ask;
        return { reply: lowStockPrompt(s, ctx.lang), state: s };
      }
      if (ask.type === "unknown") {
        return { reply: YES(ctx.text) ? say.addFirst(ctx.lang) : billingReply(s, ctx.lang).reply, state: s };
      }
      if (ask.type === "choose") {
        const pick = lookup(ctx.text, ask.options.map((o) => ({ id: o.id, name: o.name, aliases: [] })));
        if (pick.kind === "match") {
          const reply = addLine(s, products, pick.productId, ask.quantity, ctx.lang);
          if (reply) return { reply, state: s };
          if (s.ask) return { reply: lowStockPrompt(s, ctx.lang), state: s };
          return billingReply(s, ctx.lang);
        }
        s.ask = ask;
        return { reply: say.choose(ask.options[0]!.name, ask.options[1]?.name ?? "", ctx.lang), state: s };
      }
    }

    const lower = ctx.text.toLowerCase();

    // "Same as last time": copy the most recent saved bill, at today's prices and with today's stock check.
    if (SAME_AS_LAST_WORDS.some((w) => lower.includes(w))) {
      const last = await prisma.bill.findFirst({
        where: { userId: ctx.userId },
        orderBy: { createdAt: "desc" },
        include: { items: true },
      });
      if (!last || last.items.length === 0) return { reply: say.noLastBill(ctx.lang), state: s };
      for (const item of last.items) {
        const product = byId(products, item.productId);
        if (!product) continue;
        const reply = addLine(s, products, product.id, Number(item.quantity), ctx.lang);
        if (reply) return { reply, state: s };
        if (s.ask) return { reply: lowStockPrompt(s, ctx.lang), state: s };
      }
      return { reply: `${say.sameAsLast(last.items.length, ctx.lang)} ${billingReply(s, ctx.lang).reply}`, state: s, askingConfirm: s.overridePaise !== undefined };
    }

    // "Remove the last one": takes off the most recent line.
    if (mentionsAny(ctx.text, REMOVE_WORDS) && mentionsAny(ctx.text, LAST_WORDS)) {
      const removed = s.lines.pop();
      if (!removed) return { reply: say.nothingToRemove(ctx.lang), state: s };
      return { reply: `${say.removed(removed.name, ctx.lang)} ${billingReply(s, ctx.lang).reply}`, state: s };
    }

    // "3 biscuit ethra?" asks a price; it does not change the bill.
    if (QUESTION_WORDS.some((w) => lower.includes(w))) {
      const u = await understandItems(ctx.text, ctx.lang, contextFor(ctx.history));
      const first = u?.items.find((i) => i.name);
      if (!first) return { reply: msg("unknown", ctx.lang), state: s };
      const hit = await lookupProduct(first.name, products, contextFor(ctx.history));
      if (hit.kind !== "match") return { reply: say.notInStock(ctx.lang), state: s };
      const product = byId(products, hit.productId)!;
      const qty = first.quantity ?? 1;
      return { reply: say.priceAnswer(formatINR(Math.round(qty * product.pricePaise)), ctx.lang), state: s };
    }

    // "Make it 60": the shopkeeper overrides the total, in rupees, and it cannot be above the items.
    if (OVERRIDE_WORDS.some((w) => lower.includes(w))) {
      const n = parseNumber(ctx.text);
      if (n === null) return { reply: say.overTotalRequired(ctx.lang), state: s };
      const priced = priceToPaise(n);
      if (!priced.ok) return { reply: priced.reason, state: s };
      const subtotal = billTotals({ ...s, overridePaise: undefined }).subtotal;
      if (s.lines.length > 0 && priced.paise > subtotal) {
        return { reply: say.overTotal(formatINR(subtotal), ctx.lang), state: s };
      }
      s.overridePaise = priced.paise;
      const t = billTotals(s);
      return { reply: say.billConfirm(formatINR(t.total), formatINR(t.discount), ctx.lang), state: s, askingConfirm: true };
    }

    const replace = mentionsAny(ctx.text, CHANGE_WORDS);
    const u = await understandItems(ctx.text, ctx.lang, contextFor(ctx.history));
    // The model gave no item (it failed, or the sentence is short): read the product and the amount from the words.
    let items = (u?.items ?? []).filter((i) => i.name);
    if (items.length === 0) {
      const named = productNamed(ctx.text, products) ?? productNearby(ctx.text, products);
      if (named) {
        const local = readSlots(ctx.text);
        items = [{ name: named.name, quantity: local.quantity ?? 1, unit: local.unit?.base ?? null, price: null }];
      } else if (readSlots(ctx.text).quantity !== undefined) {
        // An amount with no product we know: say so, rather than go silent.
        return { reply: say.notInStock(ctx.lang), state: s };
      }
    }
    const coveredIds = new Set<string>();
    for (const it of items) {
      if (!it.name) continue;
      const hit = await lookupProduct(it.name, products, contextFor(ctx.history));
      if (hit.kind === "none") {
        s.ask = { type: "unknown", name: it.name };
        return { reply: say.notInStock(ctx.lang), state: s };
      }
      if (hit.kind === "candidates") {
        const options = hit.candidates.map((c) => ({ id: c.productId, name: byId(products, c.productId)!.name }));
        s.ask = { type: "choose", quantity: it.quantity ?? 1, options };
        return { reply: say.choose(options[0]!.name, options[1]?.name ?? "", ctx.lang), state: s };
      }
      const product = byId(products, hit.productId)!;
      coveredIds.add(product.id);
      // The amount must be in the product's own unit. A missing unit means the product's unit.
      let qty = it.quantity ?? 1;
      if (it.unit) {
        const converted = toCountUnits(qty, it.unit, product);
        if (converted === null) return { reply: say.unitMismatch(product.name, product.unit, ctx.lang), state: s };
        qty = converted;
      }
      const reply = addLine(s, products, product.id, qty, ctx.lang, { replace });
      if (reply) return { reply, state: s };
      if (s.ask) return { reply: lowStockPrompt(s, ctx.lang), state: s };
    }
    // Every product named in the sentence goes into the bill. One the bill did not match is billed with the amount
    // said beside its name ("ബിസ്ക്കറ്റ് 1"); with no amount, the shopkeeper is asked for it. Nothing is dropped.
    for (const p of productsNamedIn(ctx.text, products)) {
      if (coveredIds.has(p.id)) continue;
      const n = numberNextTo(ctx.text, p.name);
      if (n === null) return { reply: say.billAskQty(p.name, ctx.lang), state: s };
      const reply = addLine(s, products, p.id, n, ctx.lang);
      if (reply) return { reply, state: s };
      if (s.ask) return { reply: lowStockPrompt(s, ctx.lang), state: s };
      coveredIds.add(p.id);
    }
    return billingReply(s, ctx.lang);
  },

  readBack(state, lang) {
    const s = state as Partial<BillState>;
    if (!s.lines || s.lines.length === 0 || s.ask) return null;
    const t = billTotals(s as BillState);
    return say.billConfirm(formatINR(t.total), formatINR(t.discount), lang);
  },

  afterSave(state, lang) {
    const warnings = (state as Partial<BillState>).lowWarnings ?? [];
    if (warnings.length === 0) return null;
    const finished = { en: "finished", hi: "khatam", ml: "തീർന്നു" }[lang];
    const list = warnings
      .map((w) => (w.left <= 0 ? `${w.name} ${finished}` : `${w.name} ${formatQuantity(w.left, w.unit)}`))
      .join(", ");
    return say.lowAfterSave(list, lang);
  },

  async commit({ userId, state }) {
    const s = state as Partial<BillState>;
    if (!s.lines || s.lines.length === 0) return "nothing";
    const t = billTotals(s as BillState);
    await confirmBill(
      userId,
      s.lines.map((l) => ({ productId: l.productId, quantity: l.quantity })),
      { totalPaise: t.total },
    );
    return "saved";
  },

  memoryLine(state, outcome) {
    const s = state as Partial<BillState>;
    if (!s.lines || s.lines.length === 0) return null;
    const t = billTotals(s as BillState);
    if (outcome === "ABORTED") return `Cancelled bill: ${billLinesText(s.lines)}`;
    const discount = t.discount > 0 ? `, discount Rs ${formatINR(t.discount)}` : "";
    return `Saved bill of Rs ${formatINR(t.total)} (${billLinesText(s.lines)}${discount})`;
  },
};

function lowStockPrompt(s: BillState, lang: Lang): string {
  const ask = s.ask as Extract<BillAsk, { type: "lowStock" }>;
  return say.lowStock(formatQuantity(ask.left, ask.unit), ask.name, lang);
}

/**
 * Adds a line if there is stock. Returns a message when the line cannot be added, or null when it was added
 * (or is waiting for a low-stock answer, in which case s.ask is set).
 * `replace` sets the amount ("change sugar to 2 kilo") instead of adding to it.
 */
function addLine(
  s: BillState,
  products: Product[],
  productId: string,
  quantity: number,
  lang: Lang,
  opts: { skipLowStockCheck?: boolean; replace?: boolean } = {},
): string | null {
  const product = byId(products, productId)!;
  const existing = s.lines.find((l) => l.productId === productId);
  const total = opts.replace ? quantity : (existing?.quantity ?? 0) + quantity;
  const alreadyInBill = opts.replace ? 0 : (existing?.quantity ?? 0);
  if (total > product.stock) {
    return say.cannotBill(
      formatQuantity(Math.max(0, product.stock - alreadyInBill), product.unit),
      product.name,
      formatQuantity(quantity, product.unit),
      lang,
    );
  }
  const line: BillLine = existing ?? {
    productId,
    name: product.name,
    unit: product.unit,
    quantity: 0,
    unitPricePaise: product.pricePaise,
  };
  const left = product.stock - total;
  // Enough stock: the sale goes ahead. A low stock left is reminded after the bill is saved.
  line.quantity = total;
  if (!existing) s.lines.push(line);
  if (left <= product.lowStockThreshold) {
    s.lowWarnings = [
      ...(s.lowWarnings ?? []).filter((w) => w.productId !== productId),
      { productId, name: product.name, left, unit: product.unit },
    ];
  }
  return null;
}

function billingReply(s: BillState, lang: Lang): { reply: string; state: BillState; askingConfirm?: boolean } {
  if (s.lines.length === 0) return { reply: msg("unknown", lang), state: s };
  const t = billTotals(s);
  if (s.overridePaise !== undefined) {
    return { reply: say.billConfirm(formatINR(t.total), formatINR(t.discount), lang), state: s, askingConfirm: true };
  }
  return { reply: say.billTotal(formatINR(t.total), lang), state: s };
}

// ---------------------------------------------------------------------------
// 4. Sales (read-only). "Let's check sales" asks what to check. Then any words: a period (today, yesterday,
// this week, last week, last 7 days, a date range), a product, profit, or the model reads the sentence.
// The check stays open for follow-ups ("and yesterday?", "biscuit?"), which use the last period.
// ---------------------------------------------------------------------------

type SalesKey = "today" | "yesterday" | "this_week" | "last_week" | "two_weeks" | "this_month" | "last_month" | "days" | "custom";
type SalesRange = { key: SalesKey; from: Date; to: Date; days?: number; custom?: string };

const SALES_IST = (5 * 60 + 30) * 60 * 1000;
const SALES_WORDS = ["sale", "sales", "sold", "bill", "bills", "വിൽപ്പന", "സെയിൽസ്", "ബിൽ", "ബില്ല്", "बिक्री", "सेल्स", "बिल", "बिका"];

/** IST midnight of the given IST calendar date, as an instant. */
function istDate(y: number, m: number, d: number): Date {
  return new Date(Date.UTC(y, m, d) - SALES_IST);
}

/** The IST calendar date and weekday (0 = Sunday) of an instant. */
function istParts(now: Date) {
  const s = new Date(now.getTime() + SALES_IST);
  return { y: s.getUTCFullYear(), m: s.getUTCMonth(), d: s.getUTCDate(), dow: s.getUTCDay() };
}

/** The range of a named period, in IST. The week starts on Monday. */
function rangeFor(key: SalesKey, now: Date, days = 7, custom?: { from: Date; to: Date; label: string }): SalesRange {
  const { y, m, d, dow } = istParts(now);
  const sinceMonday = (dow + 6) % 7;
  switch (key) {
    case "today":
      return { key, from: istDate(y, m, d), to: istDate(y, m, d + 1) };
    case "yesterday":
      return { key, from: istDate(y, m, d - 1), to: istDate(y, m, d) };
    case "this_week":
      return { key, from: istDate(y, m, d - sinceMonday), to: istDate(y, m, d - sinceMonday + 7) };
    case "last_week":
      return { key, from: istDate(y, m, d - sinceMonday - 7), to: istDate(y, m, d - sinceMonday) };
    case "two_weeks":
      return { key, from: istDate(y, m, d - 13), to: istDate(y, m, d + 1) };
    case "this_month":
      return { key, from: istDate(y, m, 1), to: istDate(y, m + 1, 1) };
    case "last_month":
      return { key, from: istDate(y, m - 1, 1), to: istDate(y, m, 1) };
    case "days":
      return { key, days, from: istDate(y, m, d - (days - 1)), to: istDate(y, m, d + 1) };
    case "custom":
      return { key, from: custom!.from, to: custom!.to, custom: custom!.label };
  }
}

/** The period just before this one, for the comparison line. */
function previousRange(r: SalesRange, now: Date): SalesRange {
  if (r.key === "this_month") return rangeFor("last_month", now);
  if (r.key === "last_month") {
    const f = new Date(r.from.getTime() + SALES_IST);
    return { key: "custom", from: istDate(f.getUTCFullYear(), f.getUTCMonth() - 1, 1), to: r.from };
  }
  const span = r.to.getTime() - r.from.getTime();
  return { key: r.key, days: r.days, from: new Date(r.from.getTime() - span), to: r.from };
}

/** Reads a period from the words: "yesterday", "this week", "last month", "last 7 days", "1/11 to 10/11". */
function salesRangeFromText(text: string, now: Date): SalesRange | null {
  const lower = text.toLowerCase();
  const { y } = istParts(now);

  // A date range: two day/month dates ("1/11 to 10/11"). Indian order: day first.
  const dates = [...lower.matchAll(/(\d{1,2})[/.\-](\d{1,2})/g)];
  if (dates.length >= 2) {
    const a = dates[0]!;
    const b = dates[1]!;
    const monthA = Number(a[2]);
    const monthB = Number(b[2]);
    if (monthA >= 1 && monthA <= 12 && monthB >= 1 && monthB <= 12) {
      const from = istDate(y, monthA - 1, Number(a[1]));
      const to = istDate(y, monthB - 1, Number(b[1]) + 1);
      if (to > from) {
        return rangeFor("custom", now, 0, { from, to, label: `${a[1]}/${a[2]} - ${b[1]}/${b[2]}` });
      }
    }
  }

  const days = lower.match(/(?:last|past)\s+(\d{1,2})\s*days?|(\d{1,2})\s*(?:days?|ദിവസം|दिन)/);
  if (days) return rangeFor("days", now, Number(days[1] ?? days[2]));
  if (/yesterday|ഇന്നലെ|कल/.test(lower)) return rangeFor("yesterday", now);
  if (/last week|previous week|കഴിഞ്ഞ ആഴ്ച|പോയ ആഴ്ച|पिछले हफ्ते|पिछले सप्ताह/.test(lower)) return rangeFor("last_week", now);
  if (/two weeks|2 weeks|fortnight|രണ്ട് ആഴ്ച|randu aazhcha|do hafte|दो हफ्ते/.test(lower)) return rangeFor("two_weeks", now);
  if (/last month|previous month|കഴിഞ്ഞ മാസം|पिछले महीने/.test(lower)) return rangeFor("last_month", now);
  if (/this month|ഈ മാസം|इस महीने|month|മാസം|महीने/.test(lower)) return rangeFor("this_month", now);
  if (/this week|ഈ ആഴ്ച|इस हफ्ते|इस सप्ताह|week|ആഴ്ച|हफ्ते/.test(lower)) return rangeFor("this_week", now);
  if (/today|ഇന്ന്|ഇന്നത്തെ|आज/.test(lower)) return rangeFor("today", now);
  return null;
}

/** Words of a sales question that are not a product: sales, periods, asking words. */
const SALES_FILLER = new Set([
  "sale", "sales", "sold", "sell", "how", "much", "many", "did", "we", "today", "yesterday", "week", "month",
  "last", "this", "bill", "bills", "show", "tell", "me", "the", "of", "and", "what", "is", "are", "past", "days", "day",
  "ഇന്ന്", "ഇന്നലെ", "ഇന്നത്തെ", "സെയിൽസ്", "എത്ര", "വിറ്റു", "പറയൂ", "നോക്കൂ", "ആഴ്ച", "മാസം", "ഈ", "കഴിഞ്ഞ",
  "വിൽപ്പന", "ബിൽ", "ബില്ല്", "രണ്ട്", "എന്ത്", "ഏറ്റവും", "കൂടുതൽ", "മുഴുവൻ", "ദിവസം",
  "आज", "कल", "की", "का", "सेल्स", "बिका", "बिके", "कितना", "कितनी", "इस", "हफ्ते", "महीने", "दिखाओ", "बिक्री",
  "पिछले", "दो", "सबसे", "ज़्यादा", "मुनाफा", "दिन", "बिल",
]);

/** True when the sentence has a word that is not a sales or period word, a number or a date: a product name. */
function hasUnknownWord(text: string): boolean {
  return normalize(text)
    .split(" ")
    .filter((w) => w.length > 0)
    .filter((w) => !SALES_FILLER.has(w) && !/^\d+$/.test(w) && !/^\d+[/.\-]\d+$/.test(w))
    .some((w) => /\p{L}/u.test(w));
}

/** Whether the words ask for profit (the best seller, as there are no costs yet). */
function profitWanted(text: string): boolean {
  return /profit|munafa|laabh|labh|ലാഭ|മുനാഫ|लाभ|मुनाफ|sabse|सबसे|ettavum|ഏറ്റവും/.test(normalize(text));
}

function saveSalesRange(r: SalesRange) {
  return { key: r.key, from: r.from.toISOString(), to: r.to.toISOString(), days: r.days, custom: r.custom };
}

function restoreSalesRange(v: unknown): SalesRange | null {
  if (!v || typeof v !== "object") return null;
  const o = v as { key?: SalesKey; from?: string; to?: string; days?: number; custom?: string };
  if (!o.key || !o.from || !o.to) return null;
  return { key: o.key, from: new Date(o.from), to: new Date(o.to), days: o.days, custom: o.custom };
}

function salesRangeLabel(r: SalesRange, lang: Lang): string {
  return say.salesLabel(r.key, lang, r.days, r.custom);
}

/** The label of the comparison period: yesterday for today, last week for this week, and so on. */
function compareLabel(r: SalesRange, lang: Lang): string {
  const key = r.key === "today" ? "yesterday" : r.key === "this_week" ? "last_week" : r.key === "this_month" ? "last_month" : null;
  return key ? say.salesLabel(key, lang) : say.salesEarlier(lang);
}

async function billsIn(userId: string, r: SalesRange) {
  return prisma.bill.findMany({
    where: { userId, createdAt: { gte: r.from, lt: r.to } },
    select: { totalPaise: true, items: { select: { productId: true, quantity: true, lineTotalPaise: true } } },
  });
}

type SalesBills = Awaited<ReturnType<typeof billsIn>>;

/** Bill count, total, and per-product quantity and revenue for a set of bills. */
function tallySales(bills: SalesBills) {
  const byProduct = new Map<string, { qty: number; revenue: number }>();
  let total = 0;
  for (const b of bills) {
    total += b.totalPaise;
    for (const it of b.items) {
      const agg = byProduct.get(it.productId) ?? { qty: 0, revenue: 0 };
      agg.qty += Number(it.quantity);
      agg.revenue += it.lineTotalPaise;
      byProduct.set(it.productId, agg);
    }
  }
  return { count: bills.length, total, byProduct };
}

async function productSalesAnswer(userId: string, p: Product, r: SalesRange, state: FlowState, lang: Lang): Promise<FlowOutput> {
  const tally = tallySales(await billsIn(userId, r));
  const agg = tally.byProduct.get(p.id) ?? { qty: 0, revenue: 0 };
  const label = salesRangeLabel(r, lang);
  const qty = quantityText(agg.qty, p.unit, lang);
  const amount = formatINR(agg.revenue);
  return {
    reply: agg.qty > 0 ? say.productSold(p.name, label, qty, amount, lang) : say.productNone(p.name, label, lang),
    state: { ...state, lastSales: saveSalesRange(r), lastSummary: `Checked sales of ${p.name} (${label})` },
    card: { title: label, lines: [say.salesLine(p.name, qty, amount, lang)] },
  };
}

async function totalsSalesAnswer(userId: string, r: SalesRange, state: FlowState, lang: Lang, now: Date): Promise<FlowOutput> {
  const products = await loadProducts(userId);
  const tally = tallySales(await billsIn(userId, r));
  // Today's answer stands on its own; the other periods also compare with the period before.
  const prev = r.key === "today" ? null : tallySales(await billsIn(userId, previousRange(r, now)));
  const label = salesRangeLabel(r, lang);
  // Most sold: the most units sold first; the amount breaks a tie.
  const top = [...tally.byProduct.entries()]
    .sort((a, b) => b[1].qty - a[1].qty || b[1].revenue - a[1].revenue)
    .slice(0, 5);
  const topNames = top
    .slice(0, 3)
    .map(([id]) => products.find((p) => p.id === id)?.name ?? "")
    .filter(Boolean)
    .join(", ");
  const lines = top.map(([id, agg]) => {
    const p = products.find((x) => x.id === id);
    return say.salesLine(p?.name ?? "Item", quantityText(agg.qty, p?.unit ?? "piece", lang), formatINR(agg.revenue), lang);
  });
  const now1 = tally.count === 0 ? say.salesNone(label, lang) : say.salesSummary(label, tally.count, formatINR(tally.total), lang);
  const withTop = topNames ? `${now1} ${say.topSales(topNames, lang)}` : now1;
  const withCompare = prev ? `${withTop} ${say.salesSummary(compareLabel(r, lang), prev.count, formatINR(prev.total), lang)}` : withTop;
  return {
    reply: withCompare,
    state: { ...state, lastSales: saveSalesRange(r), lastSummary: `Checked ${label} sales: ${tally.count} bills, Rs ${formatINR(tally.total)}` },
    card: { title: label, lines: lines.length ? lines : [say.noSalesLine(lang)] },
  };
}

async function profitSalesAnswer(userId: string, r: SalesRange, state: FlowState, lang: Lang): Promise<FlowOutput> {
  const products = await loadProducts(userId);
  const tally = tallySales(await billsIn(userId, r));
  let best: { name: string; profit: number; costKnown: boolean } | null = null;
  for (const [id, agg] of tally.byProduct) {
    const p = products.find((x) => x.id === id);
    if (!p) continue;
    const costKnown = p.costPaise !== null;
    const value = costKnown ? agg.revenue - Math.round((p.costPaise ?? 0) * agg.qty) : agg.revenue;
    if (!best || value > best.profit) best = { name: p.name, profit: value, costKnown };
  }
  if (!best) return { reply: say.profitNone(lang), state: { ...state, lastSales: saveSalesRange(r), lastSummary: "Checked most profitable item: no sales" } };
  // Profit is known only when the cost is entered; otherwise the honest answer is the most sold.
  const amount = formatINR(best.profit);
  return {
    reply: best.costKnown ? say.profitItem(best.name, amount, lang) : say.mostSold(best.name, amount, lang),
    state: { ...state, lastSales: saveSalesRange(r), lastSummary: `Checked ${best.costKnown ? "most profitable" : "most sold"} item: ${best.name}` },
    card: {
      title: best.costKnown ? say.profitTitle(lang) : say.mostSoldTitle(lang),
      lines: [best.costKnown ? say.profitLine(best.name, amount, lang) : say.soldLine(best.name, amount, lang)],
    },
  };
}

const salesFlow: CommandFlow = {
  readOnly: true,
  confirmWords: [],

  // "Let's check sales" asks what to check, as stock does. Words after it in the same sentence are the question.
  async start(ctx) {
    if (remainderAfterStart(ctx.text).trim() === "") return { reply: say.salesAsk(ctx.lang), state: { ...ctx.state } };
    return this.handle(ctx);
  },

  async handle(ctx) {
    const { text, lang } = ctx;
    const state: FlowState = { ...ctx.state };
    const now = new Date();
    // The command word alone ("sales", "സെയിൽസ് നോക്കൂ") asks what to check; it is not a question about yesterday.
    if (!text.trim() || remainderAfterStart(text).trim() === "") return { reply: say.salesAsk(lang), state };

    const products = await loadProducts(ctx.userId);
    let range: SalesRange | null = salesRangeFromText(text, now);
    let named: Product | null = productNamed(text, products) ?? productNearby(text, products);
    let profit = profitWanted(text);
    const salesWord = mentionsLoose(text, SALES_WORDS);

    // Not in words we know: the model reads it, the same way stock does.
    if (!range && !named && !profit && !salesWord) {
      const read = await salesIntent(text, products.map((p) => p.name), contextFor(ctx.history));
      if (read.intent === "none") return { reply: say.salesNotUnderstood(lang), state };
      if (read.intent === "product") named = products.find((p) => p.name === read.product) ?? null;
      if (read.intent === "profit") profit = true;
      if (read.intent === "totals" && read.period) range = rangeFor(read.period as SalesKey, now);
      if (read.intent === "product" && !named) return { reply: say.salesNotUnderstood(lang), state };
    }

    // A period with a word that is not a known product ("biscuit sales today"): the model is asked for the product,
    // and a product that is not in the shop is said so, instead of answering with the total.
    if (!named && range && hasUnknownWord(text)) {
      const read = await salesIntent(text, products.map((p) => p.name), contextFor(ctx.history));
      if (read.intent === "product") {
        named = products.find((p) => p.name === read.product) ?? null;
        if (!named) return { reply: say.salesNoProduct(lang), state };
      }
    }

    // A follow-up with no period ("biscuit?") keeps the last period; the default is today.
    const r = range ?? restoreSalesRange(state.lastSales) ?? rangeFor("today", now);
    if (named) return productSalesAnswer(ctx.userId, named, r, state, lang);
    if (profit) return profitSalesAnswer(ctx.userId, r, state, lang);
    return totalsSalesAnswer(ctx.userId, r, state, lang, now);
  },

  readBack: () => null,
  async commit() {
    return "nothing";
  },
  memoryLine(state) {
    const last = (state as { lastSummary?: unknown }).lastSummary;
    return typeof last === "string" ? last : null;
  },
};

// ---------------------------------------------------------------------------
// 5. Reminder
// ---------------------------------------------------------------------------

type ReminderState = { task?: string; dueAt?: string; ask?: "time" | "task" };

const reminderFlow: CommandFlow = {
  confirmWords: [],

  async start(ctx) {
    if (ctx.text) return this.handle(ctx);
    return { reply: msg("started", ctx.lang), state: ctx.state };
  },

  async handle(ctx) {
    const s = { ...(ctx.state as ReminderState) } as ReminderState;
    const parsed = await parseReminder(ctx.text, new Date().toISOString(), contextFor(ctx.history));
    // The model is asked first. When it gives no answer, the time and the task are read from the words.
    // The task never starts with "to" ("to buy biscuits" is saved as "buy biscuits").
    const rawTask = parsed.task ?? taskFromWords(ctx.text);
    const taskFromModel = rawTask ? rawTask.replace(/^tos+/i, "").trim() || null : null;
    const dueFromModel = parsed.dueAtIso ?? dueFromWords(ctx.text, new Date());
    if (ctx.text && s.ask === "task" && !taskFromModel) s.task = ctx.text;
    if (taskFromModel) s.task = taskFromModel;
    if (dueFromModel) s.dueAt = dueFromModel;
    s.ask = undefined;

    if (!s.task) {
      s.ask = "task";
      return { reply: say.reminderAskTask(ctx.lang), state: s };
    }
    if (!s.dueAt) {
      s.ask = "time";
      return { reply: say.reminderAskTime(ctx.lang), state: s };
    }
    return { reply: this.readBack(s, ctx.lang)!, state: s, askingConfirm: true };
  },

  readBack(state, lang) {
    const s = state as ReminderState;
    if (!s.task || !s.dueAt || s.ask) return null;
    const when = formatWhen(new Date(s.dueAt), new Date(), lang);
    return say.reminderReadBack(when, s.task, lang);
  },

  async commit({ userId, state }) {
    const s = state as ReminderState;
    if (!s.task || !s.dueAt) throw new Error("Reminder incomplete");
    // The same reminder said twice is saved once.
    const dueAt = new Date(s.dueAt);
    const same = await prisma.reminder.findFirst({
      where: { userId, text: s.task, dueAt: { gte: new Date(dueAt.getTime() - 60_000), lte: new Date(dueAt.getTime() + 60_000) } },
    });
    if (!same) await prisma.reminder.create({ data: { userId, text: s.task, dueAt } });
    return "saved";
  },

  memoryLine(state, outcome) {
    const s = state as ReminderState;
    if (!s.task || !s.dueAt) return null;
    const when = formatWhen(new Date(s.dueAt), new Date(), "en");
    return outcome === "COMPLETED" ? `Reminder set: ${s.task}, ${when}` : `Cancelled reminder: ${s.task}`;
  },
};

// ---------------------------------------------------------------------------
// 6. Inventory check: a conversation. "Stock nokkam" only opens it; the question comes next. Each
// question is understood from its words first, then by the model for sentences the words do not cover.
// It stays open until the shopkeeper says done or cancel, or starts another command.
// ---------------------------------------------------------------------------

/** Words that ask for the whole list. "stock" alone does not: it only opens the check. */
const WHOLE_WORDS = [
  "all", "whole", "full", "everything", "list", "sab", "saare", "sabhi", "pura", "poora", "ellam", "muzhuvan",
  "എല്ലാം", "മുഴുവൻ", "മൂവൺ", "മുവൻ", "ഗോവൻ", "ലിസ്റ്റ്", "ലിസ്റ്റിൽ", "സബ്", "सब", "पूरी", "पूरा", "सारा",
];
/** Words that ask only for the product names. */
const NAMES_WORDS = ["names", "name", "perukal", "peru", "perukalu", "naam", "നാമം", "പേരുകൾ", "പേര്", "പേരു", "नाम", "ethokke", "ethellam", "ഏതൊക്കെ", "ഏതെല്ലാം", "कौन"];
/** Words that ask again about the last answer: "which one is it?", "what is it?" */
const REPEAT_WORDS = ["ethanu", "ethaanu", "ethaanath", "ethanath", "ഏതാണ്", "ഏതാണത്", "ഏതാണ്", "എന്താണ്", "എന്താണത്", "enthanu", "enthu", "ഏത്", "kya", "what", "which", "kaun", "कौन सा"];

/** "5 pieces (5 litres)" for a bottle counted in pieces; just "5 kg" when there is no pack. */
function stockText(p: Product, lang: Lang): string {
  const count = quantityText(p.stock, p.unit, lang);
  if (p.measureUnit === p.unit) return count;
  const total = Math.round(p.stock * p.packSize * 1000) / 1000;
  return `${count} (${total} ${unitWord(p.measureUnit, lang)})`;
}

function stockLine(p: Product, lang: Lang): string {
  return say.invProductLine(p.name, stockText(p, lang), formatINR(p.pricePaise), lang);
}

/** The product whose name or alias appears as whole words in what was said (the longest name wins). */
function productNamed(text: string, products: Product[]): Product | null {
  const padded = ` ${normalize(text)} `;
  let best: { product: Product; length: number } | null = null;
  for (const p of products) {
    for (const name of [p.name, ...p.aliases]) {
      const n = normalize(name);
      if (n && padded.includes(` ${n} `) && (!best || n.length > best.length)) best = { product: p, length: n.length };
    }
  }
  return best?.product ?? null;
}

/**
 * Words the recogniser may spell differently. Malayalam and Hindi words are matched inside the sentence,
 * so a spelling that joins a word to a sign ("മുഴുവൻ", "ലിസ്റ്റ്") still counts. English words must match whole.
 */
function mentionsLoose(text: string, words: string[]): boolean {
  const sentence = normalize(text);
  return words.some((w) => {
    const n = normalize(w);
    if (!n) return false;
    return /^[\x00-\x7F]+$/.test(n) ? containsWord(text, [w]) !== null : sentence.includes(n);
  });
}

/** A product named with a near spelling ("സൺഫ്ലവർ ഓയിൽ" for the saved "സ്ലൺഫ്ലവർ ഓയിൽ"). Only close matches count. */
function productNearby(text: string, products: Product[]): Product | null {
  const tokens = normalize(text).split(" ").filter(Boolean);
  let best: { product: Product; score: number } | null = null;
  for (const p of products) {
    for (const name of [p.name, ...p.aliases]) {
      const n = normalize(name);
      const words = n.split(" ").length;
      for (let len = Math.max(1, words - 1); len <= words + 1; len++) {
        for (let i = 0; i + len <= tokens.length; i++) {
          const score = similarity(tokens.slice(i, i + len).join(" "), n);
          if (score >= 0.8 && (!best || score > best.score)) best = { product: p, score };
        }
      }
    }
  }
  return best?.product ?? null;
}

/** Words that ask for the price of one unit: "how much for one piece", "per piece", "ഒരു പീസിന്". */
const PER_UNIT_PRICE_WORDS = ["for one", "one piece", "per piece", "each", "per unit", "ek ka", "ഒരു പീസിന്", "പീസിന്", "ഒന്നിന്", "ഓരോന്നിന്"];

/** True when the question is about the price (any price word, or the price of one unit). */
function asksPriceQuestion(text: string): boolean {
  return mentionsLoose(text, [...PRICE_WORDS, ...PER_UNIT_PRICE_WORDS]);
}

function answerProduct(p: Product, asksPrice: boolean, state: FlowState, lang: Lang): FlowOutput {
  const stock = stockText(p, lang);
  const price = formatINR(p.pricePaise);
  return {
    reply: asksPrice ? say.invPriceReply(p.name, price, stock, lang) : say.invStockReply(p.name, stock, lang),
    state: { ...state, lastProductId: p.id, lastSummary: `Checked ${asksPrice ? "price" : "stock"} of ${p.name}` },
    card: { title: p.name, lines: [stockLine(p, lang)] },
  };
}

function wholeList(products: Product[], state: FlowState, lang: Lang): FlowOutput {
  return {
    reply: say.invAllReply(products.length, products.map((p) => p.name).join(", "), lang),
    state: { ...state, lastSummary: `Checked full stock list: ${products.length} products` },
    card: { title: say.invAllTitle(lang), lines: products.map((p) => stockLine(p, lang)) },
  };
}

function namesOnly(products: Product[], state: FlowState, lang: Lang): FlowOutput {
  const names = products.map((p) => p.name).join(", ");
  return {
    reply: say.invNames(products.length, names, lang),
    state: { ...state, lastSummary: `Checked product names: ${products.length} products` },
  };
}

function lowStock(products: Product[], state: FlowState, lang: Lang): FlowOutput {
  const low = products.filter((p) => p.stock < p.lowStockThreshold);
  return {
    reply: say.invLowReply(low.length, low.map((p) => p.name).join(", "), lang),
    state: { ...state, lastSummary: `Checked low stock: ${low.length} products` },
    card: { title: say.invLowTitle(lang), lines: low.map((p) => stockLine(p, lang)) },
  };
}

function addedToday(products: Product[], state: FlowState, lang: Lang): FlowOutput {
  const start = istStartOfDay(new Date());
  const added = products.filter((p) => p.createdAt >= start);
  return {
    reply: say.invTodayReply(added.length, added.map((p) => p.name).join(", "), lang),
    state: { ...state, lastSummary: `Checked products added today: ${added.length}` },
    card: { title: say.invTodayTitle(lang), lines: added.map((p) => stockLine(p, lang)) },
  };
}

const inventoryFlow: CommandFlow = {
  readOnly: true,
  confirmWords: [],

  // The start phrase only opens the check ("Stock nokkam"): the question comes next. Words after it are the first question.
  async start(ctx) {
    const products = await loadProducts(ctx.userId);
    const asksSomething =
      mentionsLoose(ctx.text, [...LOW_WORDS, ...TODAY_WORDS, ...WHOLE_WORDS, ...PRICE_WORDS, ...NAMES_WORDS]) ||
      productNamed(ctx.text, products) !== null ||
      productNearby(ctx.text, products) !== null;
    if (!asksSomething) return { reply: say.invAsk(ctx.lang), state: { ...ctx.state } };
    return this.handle(ctx);
  },

  async handle(ctx) {
    const { text, lang } = ctx;
    const state: FlowState = { ...ctx.state };
    if (!text.trim()) return { reply: say.invAsk(lang), state };

    const products = await loadProducts(ctx.userId);
    if (products.length === 0) {
      // An empty shop answers stock questions with "none yet". Other words get the question again.
      const asksStock = mentionsLoose(text, [...LOW_WORDS, ...TODAY_WORDS, ...WHOLE_WORDS, ...PRICE_WORDS, ...NAMES_WORDS]);
      if (!asksStock) return { reply: say.invAsk(lang), state };
      return { reply: say.invAllReply(0, "", lang), state: { ...state, lastSummary: "Checked stock: none yet" } };
    }

    // 1. A product named in the question: its stock, or its price when price is asked.
    const named = productNamed(text, products) ?? productNearby(text, products);
    if (named) return answerProduct(named, asksPriceQuestion(text), state, lang);

    // 1b. No product named: a question about the price or amount refers to the product of the last answer.
    const last = typeof state.lastProductId === "string" ? byId(products, state.lastProductId) : undefined;
    const asksAboutIt = (asksPriceQuestion(text) || mentionsLoose(text, QUESTION_WORDS));
    const asksOther = mentionsLoose(text, [...LOW_WORDS, ...TODAY_WORDS, ...WHOLE_WORDS, ...NAMES_WORDS]);
    if (last && asksAboutIt && !asksOther) return answerProduct(last, asksPriceQuestion(text), state, lang);

    // 2. Word lists for the common questions.
    if (mentionsLoose(text, LOW_WORDS)) return lowStock(products, state, lang);
    if (mentionsLoose(text, TODAY_WORDS)) return addedToday(products, state, lang);
    if (mentionsLoose(text, NAMES_WORDS)) return namesOnly(products, state, lang);
    if (mentionsLoose(text, WHOLE_WORDS)) return wholeList(products, state, lang);

    // 3. "Which one is it?" after an answer: say the answer again.
    if (typeof state.lastReply === "string" && mentionsLoose(text, REPEAT_WORDS)) {
      return { reply: state.lastReply, state };
    }

    // 4. A name the exact match misses ("oil" for two oils, a near spelling): offer the choices.
    const hit = matchProduct(text, products);
    if (hit.kind === "match") return answerProduct(byId(products, hit.productId)!, asksPriceQuestion(text), state, lang);
    if (hit.kind === "candidates") {
      const options = hit.candidates.map((c) => byId(products, c.productId)!.name);
      return { reply: say.choose(options[0]!, options[1] ?? "", lang), state };
    }

    // 5. Any other wording: the model reads the question and fetches the answer from the shop's own data.
    const read = await inventoryIntent(text, products.map((p) => p.name), contextFor(ctx.history));
    const byName = read.product ? products.find((p) => p.name === read.product) : undefined;
    if (byName && (read.intent === "product_stock" || read.intent === "product_price")) {
      return answerProduct(byName, read.intent === "product_price", state, lang);
    }
    if (read.intent === "whole_list") return wholeList(products, state, lang);
    if (read.intent === "names") return namesOnly(products, state, lang);
    if (read.intent === "low_stock") return lowStock(products, state, lang);
    if (read.intent === "added_today") return addedToday(products, state, lang);

    // Only the start phrase again ("stock nokkam" inside the check): ask what to check, do not say it was not understood.
    if (matchStartFuzzy(text)?.command === "INVENTORY") return { reply: say.invAsk(lang), state };
    // A stock question about a name that is not in the list ("CFL bulb stock ഉണ്ടോ?").
    if (mentionsLoose(text, [...QUESTION_WORDS, "ഉണ്ടോ", "സ്റ്റോക്കിലുണ്ടോ", "stock", "സ്റ്റോക്ക്", "है?", "hai"])) {
      return { reply: say.invNotInList(lang), state };
    }
    return { reply: say.invNotUnderstood(lang), state };
  },

  readBack: () => null,
  async commit() {
    return "nothing";
  },
  memoryLine(state) {
    const last = (state as { lastSummary?: unknown }).lastSummary;
    return typeof last === "string" ? last : null;
  },
};

// ---------------------------------------------------------------------------

export const FLOWS: Record<StartCommand, CommandFlow> = {
  ADD_PRODUCT: addFlow,
  UPDATE_PRODUCT: updateFlow,
  BILLING: billingFlow,
  SALES_REPORT: salesFlow,
  REMINDER: reminderFlow,
  INVENTORY: inventoryFlow,
};
