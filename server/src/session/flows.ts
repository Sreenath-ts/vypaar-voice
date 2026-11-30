import { prisma } from "../db.js";
import { matchProduct, normalize, type Matchable, type MatchResult } from "../data/matching.js";
import { addProducts, updateProduct } from "../data/inventory.js";
import { confirmBill } from "../data/billing.js";
import {
  convertToBase,
  formatINR,
  formatQuantity,
  priceToPaise,
  unitAlias,
  type BaseUnit,
} from "../data/units.js";
import type { Lang } from "../voice/phrases.js";
import { containsWord, CHANGE_WORDS, SAME_AS_LAST_WORDS, YES_WORDS, type StartCommand } from "./commands.js";
import { OVERRIDE_WORDS, QUESTION_WORDS, parseNumber } from "./numbers.js";
import { readSlots, type Slots } from "./slots.js";
import { extractUpdate, inventoryIntent, parseReminder, resolveProduct, understandItems } from "./llm.js";
import { say, quantityText } from "./flowText.js";
import { msg } from "./messages.js";
import { formatWhen, istStartOfDay, istStartOfMonth } from "./time.js";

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
}

type Product = {
  id: string;
  name: string;
  aliases: string[];
  unit: BaseUnit;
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
    unit: p.unit as BaseUnit,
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
async function lookupProduct(query: string, items: Matchable[]): Promise<MatchResult> {
  const exact = matchProduct(query, items);
  if (exact.kind !== "none") return exact;
  const name = await resolveProduct(query, items.map((i) => i.name));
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
const PRICE_WORDS = ["price", "rate", "daam", "vila", "വില", "दाम", "kitne", "kitna", "ethra", "cost"];

function mentionsAny(text: string, words: string[]): boolean {
  return containsWord(text, words) !== null;
}

// ---------------------------------------------------------------------------
// 1. Add product
// ---------------------------------------------------------------------------

type AddItem = { name: string; unit?: BaseUnit; quantity?: number; pricePaise?: number; totalRupees?: number };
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
  return say.addItemLine(i.name, quantityText(i.quantity ?? 0, i.unit ?? "piece", lang), formatINR(i.pricePaise ?? 0), lang);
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

    // A reply that names a different product ("Onion 2 kg") is new items, not the answer to the question.
    const askedItem = s.ask ? s.items[s.ask.index] : undefined;
    const u0 = askedItem ? await understandItems(ctx.text, ctx.lang) : null;
    const otherItems = (u0?.items ?? []).filter(
      (i) => i.name && askedItem && normalize(i.name) !== normalize(askedItem.name),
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
      const u = u0 ?? (await understandItems(ctx.text, ctx.lang));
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
        const clash = await lookupProduct(it.name, products);
        if (clash.kind === "match") {
          note = say.addExists(it.name, ctx.lang);
          continue;
        }
        const item: AddItem = { name: titleCase(it.name), unit: alias?.base, quantity };
        // With one item in the sentence, the words fill in whatever the model missed (the price basis too).
        const single = (u?.items ?? []).filter((x) => x.name).length === 1;
        const reason = applySlots(item, single ? readSlots(ctx.text) : {}, it);
        if (reason) note = say.badPrice(reason, it.name, ctx.lang);
        s.items.push(item);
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
        unit: i.unit!,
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

function updateText(c: UpdateChange): string {
  const parts: string[] = [];
  if (c.newPricePaise !== undefined) parts.push(`price ${formatINR(c.oldPricePaise)} to ${formatINR(c.newPricePaise)} rupees`);
  if (c.newStock !== undefined) parts.push(`stock ${formatQuantity(c.oldStock, c.unit)} to ${formatQuantity(c.newStock, c.unit)}`);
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
    const converted = convertToBase(stock, stockUnit, product.unit);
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
  return { reply: say.updateReadBack(s.changes.map(updateText).join("; "), lang), state: s, askingConfirm: true };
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

    const fields = await extractUpdate(ctx.text);
    if (!fields.name) return { reply: msg("unknown", ctx.lang), state: s };
    if (fields.priceRupees === null && fields.stock === null) return { reply: msg("unknown", ctx.lang), state: s };
    let pricePaise: number | null = null;
    if (fields.priceRupees !== null) {
      const priced = priceToPaise(fields.priceRupees);
      if (!priced.ok) return { reply: priced.reason, state: s };
      pricePaise = priced.paise;
    }
    const hit = await lookupProduct(fields.name, products);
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
    return say.updateReadBack(s.changes.map(updateText).join("; "), lang);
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
    const list = changes.map(updateText).join("; ");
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
type BillState = { lines: BillLine[]; ask?: BillAsk; overridePaise?: number };

function billTotals(s: BillState) {
  const subtotal = s.lines.reduce((sum, l) => sum + Math.round(l.quantity * l.unitPricePaise), 0);
  const total = s.overridePaise ?? subtotal;
  return { subtotal, total, discount: subtotal - total };
}

function billLinesText(lines: BillLine[]): string {
  return lines.map((l) => `${formatQuantity(l.quantity, l.unit)} ${l.name}`).join(", ");
}

const YES = (text: string) => containsWord(text, YES_WORDS) !== null;

const billingFlow: CommandFlow = {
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
        }
        return billingReply(s, ctx.lang);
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
      const u = await understandItems(ctx.text, ctx.lang);
      const first = u?.items.find((i) => i.name);
      if (!first) return { reply: msg("unknown", ctx.lang), state: s };
      const hit = await lookupProduct(first.name, products);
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
    const u = await understandItems(ctx.text, ctx.lang);
    for (const it of u?.items ?? []) {
      if (!it.name) continue;
      const hit = await lookupProduct(it.name, products);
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
      // The amount must be in the product's own unit. A missing unit means the product's unit.
      let qty = it.quantity ?? 1;
      if (it.unit) {
        const converted = convertToBase(qty, it.unit, product.unit);
        if (converted === null) return { reply: say.unitMismatch(product.name, product.unit, ctx.lang), state: s };
        qty = converted;
      }
      const reply = addLine(s, products, product.id, qty, ctx.lang, { replace });
      if (reply) return { reply, state: s };
      if (s.ask) return { reply: lowStockPrompt(s, ctx.lang), state: s };
    }
    return billingReply(s, ctx.lang);
  },

  readBack(state, lang) {
    const s = state as Partial<BillState>;
    if (!s.lines || s.lines.length === 0 || s.ask) return null;
    const t = billTotals(s as BillState);
    return say.billConfirm(formatINR(t.total), formatINR(t.discount), lang);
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
  if (!opts.skipLowStockCheck && left <= product.lowStockThreshold) {
    // Not added yet: the shopkeeper says OK to continue first.
    s.ask = { type: "lowStock", productId, name: product.name, unit: product.unit, addQty: quantity, left, replace: !!opts.replace };
    return null;
  }
  line.quantity = total;
  if (!existing) s.lines.push(line);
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
// 4. Sales report (read-only)
// ---------------------------------------------------------------------------

type SalesPeriod = "today" | "two_weeks" | "month";

function salesRequest(text: string): { period: SalesPeriod; profit: boolean } {
  const t = normalize(text);
  const profit = /profit|munafa|laabh|labh|ലാഭ|മുനാഫ|लाभ|मुनाफ़|sabse|ettavum/.test(t);
  let period: SalesPeriod = "today";
  if (/two week|2 week|do hafte|randu aazhcha|aazhcha|ആഴ്ച|हफ्ते/.test(t)) period = "two_weeks";
  else if (/month|mahine|maasam|മാസ|महीने/.test(t)) period = "month";
  return { period, profit };
}

const salesFlow: CommandFlow = {
  readOnly: true,
  confirmWords: [],

  // "Let's check sales" answers today's sales at once; words after it ("most profit") narrow the answer.
  async start(ctx) {
    return this.handle({ ...ctx, text: ctx.text || "today" });
  },

  async handle(ctx) {
    const { period, profit } = salesRequest(ctx.text);
    const now = new Date();
    const since =
      period === "today" ? istStartOfDay(now) : period === "month" ? istStartOfMonth(now) : new Date(now.getTime() - 14 * 24 * 3600 * 1000);
    const label = say.salesLabel(period, ctx.lang);
    const bills = await prisma.bill.findMany({
      where: { userId: ctx.userId, createdAt: { gte: since } },
      select: { totalPaise: true, items: { select: { productId: true, quantity: true, lineTotalPaise: true } } },
    });
    const products = await loadProducts(ctx.userId);
    const byProduct = new Map<string, { qty: number; revenue: number }>();
    for (const b of bills) {
      for (const it of b.items) {
        const agg = byProduct.get(it.productId) ?? { qty: 0, revenue: 0 };
        agg.qty += Number(it.quantity);
        agg.revenue += it.lineTotalPaise;
        byProduct.set(it.productId, agg);
      }
    }

    if (profit) {
      let best: { name: string; profit: number; costKnown: boolean } | null = null;
      for (const [id, agg] of byProduct) {
        const p = byId(products, id);
        if (!p) continue;
        const costKnown = p.costPaise !== null;
        const value = costKnown ? agg.revenue - Math.round((p.costPaise ?? 0) * agg.qty) : agg.revenue;
        if (!best || value > best.profit) best = { name: p.name, profit: value, costKnown };
      }
      if (!best) return { reply: say.profitNone(ctx.lang), state: { ...ctx.state, lastSummary: "Checked most profitable item: no sales" } };
      const line = best.costKnown
        ? `${best.name}: Rs ${formatINR(best.profit)} profit`
        : `${best.name}: Rs ${formatINR(best.profit)} sales (cost not entered)`;
      return {
        reply: say.profitItem(best.name, formatINR(best.profit), ctx.lang),
        state: { ...ctx.state, lastSummary: `Checked most profitable item: ${best.name}` },
        card: { title: "Most profitable", lines: [line] },
      };
    }

    const total = bills.reduce((sum, b) => sum + b.totalPaise, 0);
    const top = [...byProduct.entries()]
      .sort((a, b) => b[1].revenue - a[1].revenue)
      .slice(0, 5)
      .map(([id, agg]) => {
        const p = byId(products, id);
        return `${p?.name ?? "Item"}: ${formatQuantity(agg.qty, p?.unit ?? "piece")} sold, Rs ${formatINR(agg.revenue)}`;
      });
    const reply = bills.length === 0 ? say.salesNone(label, ctx.lang) : say.salesSummary(label, bills.length, formatINR(total), ctx.lang);
    const lastSummary = bills.length === 0 ? `Checked ${period} sales: none` : `Checked ${period} sales: ${bills.length} bills, Rs ${formatINR(total)}`;
    return { reply, state: { ...ctx.state, lastSummary }, card: { title: label, lines: top.length ? top : ["No sales"] } };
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
    const parsed = await parseReminder(ctx.text, new Date().toISOString());
    if (ctx.text && s.ask === "task" && !parsed.task) s.task = ctx.text;
    if (parsed.task) s.task = parsed.task;
    if (parsed.dueAtIso) s.dueAt = parsed.dueAtIso;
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
    await prisma.reminder.create({
      data: { userId, text: s.task, dueAt: new Date(s.dueAt) },
    });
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
  "എല്ലാം", "മുഴുവൻ", "ലിസ്റ്റ്", "सब", "पूरी", "पूरा", "सारा",
];
/** Words that ask only for the product names. */
const NAMES_WORDS = ["names", "name", "perukal", "peru", "perukalu", "naam", "നാമം", "പേരുകൾ", "പേര്", "പേരു", "नाम", "ethokke", "ethellam", "ഏതൊക്കെ", "ഏതെല്ലാം", "कौन"];
/** Words that ask again about the last answer: "which one is it?", "what is it?" */
const REPEAT_WORDS = ["ethanu", "ethaanu", "ethaanath", "ethanath", "ഏതാണ്", "ഏതാണത്", "ഏതാണ്", "എന്താണ്", "എന്താണത്", "enthanu", "enthu", "ഏത്", "kya", "what", "which", "kaun", "कौन सा"];

function stockLine(p: Product, lang: Lang): string {
  return say.invProductLine(p.name, quantityText(p.stock, p.unit, lang), formatINR(p.pricePaise), lang);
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

function answerProduct(p: Product, asksPrice: boolean, state: FlowState, lang: Lang): FlowOutput {
  const stock = quantityText(p.stock, p.unit, lang);
  const price = formatINR(p.pricePaise);
  return {
    reply: asksPrice ? say.invPriceReply(p.name, price, stock, lang) : say.invStockReply(p.name, stock, lang),
    state: { ...state, lastSummary: `Checked ${asksPrice ? "price" : "stock"} of ${p.name}` },
    card: { title: p.name, lines: [stockLine(p, lang)] },
  };
}

function wholeList(products: Product[], state: FlowState, lang: Lang): FlowOutput {
  return {
    reply: say.invAllReply(products.length, lang),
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
    reply: say.invLowReply(low.length, lang),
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

  // The start phrase opens the check. Words after it in the same sentence are the first question.
  async start(ctx) {
    return this.handle(ctx);
  },

  async handle(ctx) {
    const { text, lang } = ctx;
    const state: FlowState = { ...ctx.state };
    if (!text.trim()) return { reply: say.invAsk(lang), state };

    const products = await loadProducts(ctx.userId);
    if (products.length === 0) {
      // An empty shop answers stock questions with "none yet". Other words get the question again.
      const asksStock = mentionsAny(text, [...LOW_WORDS, ...TODAY_WORDS, ...WHOLE_WORDS, ...PRICE_WORDS, ...NAMES_WORDS]);
      if (!asksStock) return { reply: say.invAsk(lang), state };
      return { reply: say.invAllReply(0, lang), state: { ...state, lastSummary: "Checked stock: none yet" } };
    }

    // 1. A product named in the question: its stock, or its price when price is asked.
    const named = productNamed(text, products);
    if (named) return answerProduct(named, mentionsAny(text, PRICE_WORDS), state, lang);

    // 2. Word lists for the common questions.
    if (mentionsAny(text, LOW_WORDS)) return lowStock(products, state, lang);
    if (mentionsAny(text, TODAY_WORDS)) return addedToday(products, state, lang);
    if (mentionsAny(text, NAMES_WORDS)) return namesOnly(products, state, lang);
    if (mentionsAny(text, WHOLE_WORDS)) return wholeList(products, state, lang);

    // 3. "Which one is it?" after an answer: say the answer again.
    if (typeof state.lastReply === "string" && mentionsAny(text, REPEAT_WORDS)) {
      return { reply: state.lastReply, state };
    }

    // 4. A name the exact match misses ("oil" for two oils, a near spelling): offer the choices.
    const hit = matchProduct(text, products);
    if (hit.kind === "match") return answerProduct(byId(products, hit.productId)!, mentionsAny(text, PRICE_WORDS), state, lang);
    if (hit.kind === "candidates") {
      const options = hit.candidates.map((c) => byId(products, c.productId)!.name);
      return { reply: say.choose(options[0]!, options[1] ?? "", lang), state };
    }

    // 5. Any other wording: the model reads the question and fetches the answer from the shop's own data.
    const read = await inventoryIntent(text, products.map((p) => p.name));
    const byName = read.product ? products.find((p) => p.name === read.product) : undefined;
    if (byName && (read.intent === "product_stock" || read.intent === "product_price")) {
      return answerProduct(byName, read.intent === "product_price", state, lang);
    }
    if (read.intent === "whole_list") return wholeList(products, state, lang);
    if (read.intent === "names") return namesOnly(products, state, lang);
    if (read.intent === "low_stock") return lowStock(products, state, lang);
    if (read.intent === "added_today") return addedToday(products, state, lang);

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
