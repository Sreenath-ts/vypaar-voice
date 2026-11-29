import { prisma } from "../db.js";
import { matchProduct, normalize, type Matchable, type MatchResult } from "../data/matching.js";
import { addProducts, updateProduct } from "../data/inventory.js";
import { confirmBill } from "../data/billing.js";
import type { Lang } from "../voice/phrases.js";
import type { MemoryContext } from "../memory/memory.js";
import { containsWord, YES_WORDS, type StartCommand } from "./commands.js";
import { OVERRIDE_WORDS, QUESTION_WORDS, parseNumber } from "./numbers.js";
import { extractUpdate, numberFromReply, parseReminder, resolveProduct, understandItems } from "./llm.js";
import { say, rupees } from "./flowText.js";
import { msg } from "./messages.js";
import { formatWhen, istStartOfDay, istStartOfMonth } from "./time.js";

// The five command flows. Each one plugs into the session engine through CommandFlow.
// Data is written only in commit(), which the engine calls after the shopkeeper confirms.

export type FlowState = Record<string, unknown>;
export type Card = { title: string; lines: string[] };

export type FlowCtx = {
  userId: string;
  lang: Lang;
  text: string;
  state: FlowState;
  memory: MemoryContext | null;
};

export type FlowOutput = {
  reply: string;
  state: FlowState;
  card?: Card;
  /** True when the reply is a read-back that needs a confirm word next. */
  askingConfirm?: boolean;
};

export interface CommandFlow {
  /** Words that confirm a read-back, in addition to the global complete and yes words. */
  confirmWords: string[];
  /** Reply when the session opens. `ctx.text` holds what came after the start phrase, if anything. */
  start(ctx: FlowCtx): Promise<FlowOutput>;
  /** Reply to one shopkeeper turn inside the session. */
  handle(ctx: FlowCtx): Promise<FlowOutput>;
  /** The read-back to say before saving, or null if nothing is ready to save. */
  readBack(state: FlowState, lang: Lang): string | null;
  /** Writes the data. Throws on failure; the session then stays open and says "not saved". */
  commit(ctx: { userId: string; state: FlowState }): Promise<void>;
}

type Product = { id: string; name: string; aliases: string[]; unit: string; pricePaise: number; stock: number; lowStockThreshold: number; costPaise: number | null };

async function loadProducts(userId: string): Promise<Product[]> {
  const rows = await prisma.product.findMany({ where: { userId } });
  return rows.map((p) => ({ ...p, stock: Number(p.stock), lowStockThreshold: Number(p.lowStockThreshold) }));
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

const UNITS = ["kg", "kilo", "gram", "g", "litre", "liter", "packet", "piece", "box", "pack"];
const UNIT_MAP: Record<string, string> = { kilo: "kg", kilogram: "kg", liter: "litre", pack: "packet", gram: "g" };
function unitFrom(text: string): string | undefined {
  for (const token of normalize(text).split(" ")) {
    if (UNITS.includes(token)) return UNIT_MAP[token] ?? token;
  }
  return undefined;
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

// ---------------------------------------------------------------------------
// 1. Add product
// ---------------------------------------------------------------------------

type AddItem = { name: string; unit?: string; quantity?: number; pricePaise?: number };
type AddState = { items: AddItem[]; ask?: { index: number; field: "price" | "unit" } };

function addItemText(i: AddItem): string {
  const qty = i.quantity ?? 1;
  const price = rupees(i.pricePaise ?? 0);
  if (qty === 1) return `${i.name} ${price}`;
  const unit = i.unit === "piece" ? "pieces" : i.unit ?? "";
  return `${i.name} ${qty} ${unit} at ${price}`.trim();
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
      if (!item) s.ask = undefined;
      else if (s.ask.field === "price") {
        const n = await numberFromReply(ctx.text);
        if (n === null) return { reply: say.addAskPrice(item.name, ctx.lang), state: s };
        item.pricePaise = Math.round(n * 100);
        s.ask = undefined;
      } else {
        const unit = unitFrom(ctx.text);
        if (!unit) return { reply: say.addAskUnit(item.name, ctx.lang), state: s };
        item.unit = unit;
        s.ask = undefined;
      }
    } else if (REMOVE_WORDS.some((w) => ctx.text.toLowerCase().includes(w)) && LAST_WORDS.some((w) => ctx.text.toLowerCase().includes(w))) {
      const removed = s.items.pop();
      if (!removed) return { reply: say.nothingToRemove(ctx.lang), state: s };
      return readyOrAsk(s, ctx.lang, say.removed(removed.name, ctx.lang));
    } else {
      const u = u0 ?? (await understandItems(ctx.text, ctx.lang));
      let note: string | undefined;
      for (const it of u?.items ?? []) {
        if (!it.name) continue;
        const existing = s.items.find((x) => normalize(x.name) === normalize(it.name));
        if (existing) {
          if (it.quantity != null) existing.quantity = it.quantity;
          if (it.unit) existing.unit = it.unit;
          if (it.price != null) existing.pricePaise = Math.round(it.price * 100);
          continue;
        }
        const clash = await lookupProduct(it.name, products);
        if (clash.kind === "match") {
          note = say.addExists(it.name, ctx.lang);
          continue;
        }
        s.items.push({
          name: titleCase(it.name),
          unit: it.unit ?? undefined,
          quantity: it.quantity ?? undefined,
          pricePaise: it.price != null ? Math.round(it.price * 100) : undefined,
        });
      }
      if (note && s.items.length === 0) return { reply: note, state: s };
      if (note) return readyOrAsk(s, ctx.lang, note);
    }
    return readyOrAsk(s, ctx.lang);
  },

  readBack(state, lang) {
    const s = state as AddState;
    if (!s.items || s.items.length === 0 || s.ask) return null;
    if (s.items.some((i) => i.pricePaise === undefined)) return null;
    const list = `${s.items.length} products: ${s.items.map(addItemText).join(", ")}`;
    return say.addReadBack(list, lang);
  },

  async commit({ userId, state }) {
    const items = (state as Partial<AddState>).items ?? [];
    // Never save a product whose price is still missing (the shopkeeper said "done" too early).
    if (items.some((i) => i.pricePaise === undefined)) throw new Error("Price missing");
    if (items.length === 0) return;
    await addProducts(
      userId,
      items.map((i) => ({
        name: i.name,
        unit: i.unit ?? "piece",
        pricePaise: i.pricePaise ?? 0,
        stock: i.quantity ?? 0,
      })),
    );
  },
};

/** Asks for the next gap, or reads back when the list is complete. */
function readyOrAsk(s: AddState, lang: Lang, prefix?: string): FlowOutput {
  if (s.items.length === 0) {
    return { reply: prefix ?? msg("unknown", lang), state: s };
  }
  const gap = s.items.findIndex((i) => i.pricePaise === undefined);
  if (gap >= 0) {
    s.ask = { index: gap, field: "price" };
    return { reply: [prefix, say.addAskPrice(s.items[gap]!.name, lang)].filter(Boolean).join(" "), state: s };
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
  unit: string;
  oldPricePaise: number;
  newPricePaise?: number;
  oldStock: number;
  newStock?: number;
};
type UpdateState = {
  changes: UpdateChange[];
  ask?: { options: { id: string; name: string }[]; pricePaise: number | null; stock: number | null };
};

function addUpdateChange(
  s: UpdateState,
  products: Product[],
  productId: string,
  pricePaise: number | null,
  stock: number | null,
  lang: Lang,
): FlowOutput {
  const product = byId(products, productId)!;
  const existing = s.changes.find((c) => c.productId === productId);
  const change: UpdateChange = existing ?? {
    productId,
    name: product.name,
    unit: product.unit,
    oldPricePaise: product.pricePaise,
    oldStock: product.stock,
  };
  if (pricePaise !== null) change.newPricePaise = pricePaise;
  if (stock !== null) change.newStock = stock;
  if (!existing) s.changes.push(change);
  return { reply: say.updateReadBack(s.changes.map(updateText).join("; "), lang), state: s, askingConfirm: true };
}

function updateText(c: UpdateChange): string {
  const parts: string[] = [];
  if (c.newPricePaise !== undefined) parts.push(`price ${rupees(c.oldPricePaise)} to ${rupees(c.newPricePaise)}`);
  if (c.newStock !== undefined) parts.push(`stock ${c.oldStock} to ${c.newStock} ${c.unit}`);
  return `${c.name}: ${parts.join(", ")}`;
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
      return addUpdateChange(s, products, pick.productId, ask.pricePaise, ask.stock, ctx.lang);
    }

    const fields = await extractUpdate(ctx.text);
    if (!fields.name) return { reply: msg("unknown", ctx.lang), state: s };
    if (fields.pricePaise === null && fields.stock === null) return { reply: msg("unknown", ctx.lang), state: s };
    const hit = await lookupProduct(fields.name, products);
    if (hit.kind === "none") return { reply: say.notInStock(ctx.lang), state: s };
    if (hit.kind === "candidates") {
      const options = hit.candidates.map((c) => ({ id: c.productId, name: byId(products, c.productId)!.name }));
      s.ask = { options, pricePaise: fields.pricePaise, stock: fields.stock };
      return { reply: say.choose(options[0]!.name, options[1]?.name ?? "", ctx.lang), state: s };
    }
    return addUpdateChange(s, products, hit.productId, fields.pricePaise, fields.stock, ctx.lang);
  },

  readBack(state, lang) {
    const s = state as UpdateState;
    if (!s.changes || s.changes.length === 0 || s.ask) return null;
    return say.updateReadBack(s.changes.map(updateText).join("; "), lang);
  },

  async commit({ userId, state }) {
    const changes = (state as Partial<UpdateState>).changes ?? [];
    for (const c of changes) {
      await updateProduct(userId, c.productId, {
        pricePaise: c.newPricePaise,
        setStock: c.newStock,
      });
    }
  },
};

// ---------------------------------------------------------------------------
// 3. Billing
// ---------------------------------------------------------------------------

type BillLine = { productId: string; name: string; unit: string; quantity: number; unitPricePaise: number };
type BillAsk =
  | { type: "choose"; quantity: number; options: { id: string; name: string }[] }
  | { type: "lowStock"; productId: string; name: string; addQty: number; left: number }
  | { type: "unknown"; name: string };
type BillState = { lines: BillLine[]; ask?: BillAsk; overridePaise?: number };

function billTotals(s: BillState) {
  const subtotal = s.lines.reduce((sum, l) => sum + Math.round(l.quantity * l.unitPricePaise), 0);
  const total = s.overridePaise ?? subtotal;
  return { subtotal, total, discount: subtotal - total };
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
          const reply = addLine(s, products, ask.productId, ask.addQty, ctx.lang, true);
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

    // "3 biscuit ethra?" asks a price; it does not change the bill.
    if (QUESTION_WORDS.some((w) => lower.includes(w))) {
      const u = await understandItems(ctx.text, ctx.lang);
      const first = u?.items.find((i) => i.name);
      if (!first) return { reply: msg("unknown", ctx.lang), state: s };
      const hit = await lookupProduct(first.name, products);
      if (hit.kind !== "match") return { reply: say.notInStock(ctx.lang), state: s };
      const product = byId(products, hit.productId)!;
      const qty = first.quantity ?? 1;
      return { reply: say.priceAnswer(rupees(Math.round(qty * product.pricePaise)), ctx.lang), state: s };
    }

    // "Make it 160": the shopkeeper overrides the total.
    if (OVERRIDE_WORDS.some((w) => lower.includes(w)) && parseNumber(ctx.text) !== null) {
      const wanted = Math.round(parseNumber(ctx.text)! * 100);
      const subtotal = billTotals({ ...s, overridePaise: undefined }).subtotal;
      // A total cannot exceed the items; the shopkeeper says a lower total instead.
      if (s.lines.length > 0 && wanted > subtotal) {
        return { reply: say.overTotal(rupees(subtotal), ctx.lang), state: s };
      }
      s.overridePaise = wanted;
      const t = billTotals(s);
      return { reply: say.billConfirm(rupees(t.total), rupees(t.discount), ctx.lang), state: s, askingConfirm: true };
    }

    const u = await understandItems(ctx.text, ctx.lang);
    for (const it of u?.items ?? []) {
      if (!it.name) continue;
      const hit = await lookupProduct(it.name, products);
      const qty = it.quantity ?? 1;
      if (hit.kind === "none") {
        s.ask = { type: "unknown", name: it.name };
        return { reply: say.notInStock(ctx.lang), state: s };
      }
      if (hit.kind === "candidates") {
        const options = hit.candidates.map((c) => ({ id: c.productId, name: byId(products, c.productId)!.name }));
        s.ask = { type: "choose", quantity: qty, options };
        return { reply: say.choose(options[0]!.name, options[1]?.name ?? "", ctx.lang), state: s };
      }
      const reply = addLine(s, products, hit.productId, qty, ctx.lang);
      if (reply) return { reply, state: s };
      if (s.ask) return { reply: lowStockPrompt(s, ctx.lang), state: s };
    }
    return billingReply(s, ctx.lang);
  },

  readBack(state, lang) {
    const s = state as Partial<BillState>;
    if (!s.lines || s.lines.length === 0 || s.ask) return null;
    const t = billTotals(s as BillState);
    return say.billConfirm(rupees(t.total), rupees(t.discount), lang);
  },

  async commit({ userId, state }) {
    const s = state as Partial<BillState>;
    if (!s.lines || s.lines.length === 0) return; // nothing was started, so nothing to save
    const t = billTotals(s as BillState);
    await confirmBill(
      userId,
      s.lines.map((l) => ({ productId: l.productId, quantity: l.quantity })),
      { totalPaise: t.total },
    );
  },
};

function lowStockPrompt(s: BillState, lang: Lang): string {
  const ask = s.ask as Extract<BillAsk, { type: "lowStock" }>;
  return say.lowStock(String(ask.left), ask.name, lang);
}

/**
 * Adds a line if there is stock. Returns a message when the line cannot be added, or null when it was added
 * (or is waiting for a low-stock answer, in which case s.ask is set).
 */
function addLine(
  s: BillState,
  products: Product[],
  productId: string,
  quantity: number,
  lang: Lang,
  skipLowStockCheck = false,
): string | null {
  const product = byId(products, productId)!;
  const existing = s.lines.find((l) => l.productId === productId);
  const total = (existing?.quantity ?? 0) + quantity;
  if (total > product.stock) {
    return say.cannotBill(String(product.stock - (existing?.quantity ?? 0)), product.name, String(quantity), lang);
  }
  const line: BillLine = existing ?? {
    productId,
    name: product.name,
    unit: product.unit,
    quantity: 0,
    unitPricePaise: product.pricePaise,
  };
  const left = product.stock - total;
  if (!skipLowStockCheck && left <= product.lowStockThreshold) {
    // Not added yet: the shopkeeper answers "continue" first.
    s.ask = { type: "lowStock", productId, name: product.name, addQty: quantity, left };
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
    return { reply: say.billConfirm(rupees(t.total), rupees(t.discount), lang), state: s, askingConfirm: true };
  }
  return { reply: say.billTotal(rupees(t.total), lang), state: s };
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
  confirmWords: [],

  async start(ctx) {
    if (ctx.text) return this.handle(ctx);
    return { reply: msg("started", ctx.lang), state: ctx.state };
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
      if (!best) return { reply: say.profitNone(ctx.lang), state: ctx.state };
      const card = { title: "Most profitable", lines: [best.costKnown ? `${best.name}: ${rupees(best.profit)} profit` : `${best.name}: ${rupees(best.profit)} sales (cost not entered)`] };
      return { reply: say.profitItem(best.name, rupees(best.profit), ctx.lang), state: ctx.state, card };
    }

    const total = bills.reduce((sum, b) => sum + b.totalPaise, 0);
    const top = [...byProduct.entries()]
      .sort((a, b) => b[1].revenue - a[1].revenue)
      .slice(0, 5)
      .map(([id, agg]) => `${byId(products, id)?.name ?? "Item"}: ${agg.qty} sold, ${rupees(agg.revenue)} rupees`);
    const reply = bills.length === 0 ? say.salesNone(label, ctx.lang) : say.salesSummary(label, bills.length, rupees(total), ctx.lang);
    return { reply, state: ctx.state, card: { title: label, lines: top.length ? top : ["No sales"] } };
  },

  readBack: () => null,
  commit: async () => undefined,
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
  },
};

// ---------------------------------------------------------------------------

export const FLOWS: Record<StartCommand, CommandFlow> = {
  ADD_PRODUCT: addFlow,
  UPDATE_PRODUCT: updateFlow,
  BILLING: billingFlow,
  SALES_REPORT: salesFlow,
  REMINDER: reminderFlow,
};
