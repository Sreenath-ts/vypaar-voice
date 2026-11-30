import { chatCompletion } from "../voice/chat.js";
import { understand, type Understanding } from "../voice/understand.js";
import { parseNumber } from "./numbers.js";
import { withContext } from "./context.js";

// Model-backed helpers for the command flows. Each returns null or a safe default when the model
// fails, so a flow can ask the shopkeeper again rather than invent data.

export type UpdateFields = { name: string | null; priceRupees: number | null; stock: number | null; stockUnit: string | null };
export type ReminderFields = { task: string | null; dueAtIso: string | null };

/** Items, quantities, units and prices in a shopkeeper's sentence (billing, add product). */
export async function understandItems(text: string, language?: "hi" | "ml" | "en", context = ""): Promise<Understanding | null> {
  try {
    return await understand(text, language, context);
  } catch (err) {
    console.error("Understanding failed in flow:", err);
    return null;
  }
}

function parseJsonObject(reply: string): unknown {
  const start = reply.indexOf("{");
  const end = reply.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try {
    return JSON.parse(reply.slice(start, end + 1));
  } catch {
    return null;
  }
}

/** "Tomato price 35, stock 10 kilo": which product, the new price (rupees) and the new stock. */
export async function extractUpdate(text: string, context = ""): Promise<UpdateFields> {
  const empty: UpdateFields = { name: null, priceRupees: null, stock: null, stockUnit: null };
  try {
    const reply = await chatCompletion([
      {
        role: "system",
        content:
          "From a shopkeeper's sentence (Hindi, Malayalam, English or a mix), return ONLY one JSON object: " +
          '{"name": product name in English or null, "price_rupees": new selling price per unit as a number or null, ' +
          '"stock": new stock quantity as a number or null, "stock_unit": the unit said with the stock (kg, g, litre, ml, piece, packet, box) or null}. ' +
          '"price" means price in rupees; "stock" means stock quantity. ' +
          "Do not explain.",
      },
      { role: "user", content: withContext(text, context) },
    ]);
    const obj = parseJsonObject(reply) as { name?: unknown; price_rupees?: unknown; stock?: unknown; stock_unit?: unknown } | null;
    if (!obj) return empty;
    // Price stays in rupees here; the flow validates it and converts it to paise.
    const price = typeof obj.price_rupees === "number" ? obj.price_rupees : null;
    const stock = typeof obj.stock === "number" ? obj.stock : null;
    return {
      name: typeof obj.name === "string" && obj.name.trim() ? obj.name.trim() : null,
      priceRupees: price,
      stock,
      stockUnit: typeof obj.stock_unit === "string" && obj.stock_unit.trim() ? obj.stock_unit.trim() : null,
    };
  } catch {
    return empty;
  }
}

/** "Remind me to add oil stock. Tomorrow 10 am": the task and the due time as an ISO string. */
export async function parseReminder(text: string, nowIso: string, context = ""): Promise<ReminderFields> {
  const empty: ReminderFields = { task: null, dueAtIso: null };
  try {
    const reply = await chatCompletion([
      {
        role: "system",
        content:
          `Current time is ${nowIso} (India, UTC+05:30). From the shopkeeper's sentence return ONLY one JSON object: ` +
          '{"task": short task in the words the shopkeeper used, or null, "due_at": ISO 8601 date-time with +05:30, or null if no day or time is given}. ' +
          "Do not explain.",
      },
      { role: "user", content: withContext(text, context) },
    ]);
    const obj = parseJsonObject(reply) as { task?: unknown; due_at?: unknown } | null;
    if (!obj) return empty;
    const due = typeof obj.due_at === "string" && !Number.isNaN(Date.parse(obj.due_at)) ? obj.due_at : null;
    return {
      task: typeof obj.task === "string" && obj.task.trim() ? obj.task.trim() : null,
      dueAtIso: due,
    };
  } catch {
    return empty;
  }
}

/** A number in a short reply ("Nalpathu", "forty", "40 rupees"). Words first, then the model. */
export async function numberFromReply(text: string, context = ""): Promise<number | null> {
  const local = parseNumber(text);
  if (local !== null) return local;
  try {
    const reply = await chatCompletion([
      { role: "system", content: 'Return ONLY a JSON object {"number": N} with the number in the reply, or {"number": null}.' },
      { role: "user", content: withContext(text, context) },
    ], 10_000);
    const obj = parseJsonObject(reply) as { number?: unknown } | null;
    return typeof obj?.number === "number" ? obj.number : null;
  } catch {
    return null;
  }
}

/**
 * Accent and spelling fallback: which product from the shop's list does the shopkeeper mean?
 * The model may only answer with one of the names it is given, so it cannot invent a product.
 * Returns null when it is unsure or when the model fails.
 */
export async function resolveProduct(query: string, names: string[], context = ""): Promise<string | null> {
  if (names.length === 0) return null;
  try {
    const reply = await chatCompletion(
      [
        {
          role: "system",
          content:
            "A shopkeeper named a product in Hindi, Malayalam, English or a mix, possibly transliterated or misspelt. " +
            `The shop sells exactly these products: ${JSON.stringify(names)}. ` +
            'Return ONLY one JSON object: {"product": the exact name from that list the shopkeeper means, or null if none fits}. ' +
            "Never return a name that is not in the list.",
        },
        { role: "user", content: withContext(query, context) },
      ],
      15_000,
    );
    const obj = parseJsonObject(reply) as { product?: unknown } | null;
    return typeof obj?.product === "string" && names.includes(obj.product) ? obj.product : null;
  } catch {
    return null;
  }
}

export const INVENTORY_INTENTS = ["whole_list", "names", "low_stock", "added_today", "product_stock", "product_price", "none"] as const;
export type InventoryIntent = (typeof INVENTORY_INTENTS)[number];

/**
 * Reads a stock question in any words the shopkeeper uses. Used only when the word lists do not
 * recognise the sentence. The product must be one of the shop's own names, so it cannot be invented.
 * Returns "none" when unsure or when the model fails (the shopkeeper is then asked again).
 */
export async function inventoryIntent(query: string, names: string[], context = ""): Promise<{ intent: InventoryIntent; product: string | null }> {
  if (names.length === 0) return { intent: "none", product: null };
  try {
    const reply = await chatCompletion(
      [
        {
          role: "system",
          content:
            "A shopkeeper asks about the stock in their shop, in Hindi, Malayalam, English or a mix. " +
            `The shop sells exactly these products: ${JSON.stringify(names)}. ` +
            'Return ONLY one JSON object: {"intent": one of "whole_list" (all the stock), "names" (only the product names), ' +
            '"low_stock" (what is running low), "added_today" (what was added today), "product_stock" (how much of one product), ' +
            '"product_price" (the price of one product), "none" (not a stock question); "product": the exact name from the list ' +
            "that the question is about, or null}. Never return a product name that is not in the list.",
        },
        { role: "user", content: withContext(query, context) },
      ],
      8_000,
    );
    const obj = parseJsonObject(reply) as { intent?: unknown; product?: unknown } | null;
    const intent = (INVENTORY_INTENTS as readonly string[]).includes(String(obj?.intent))
      ? (obj?.intent as InventoryIntent)
      : "none";
    const product = typeof obj?.product === "string" && names.includes(obj.product) ? obj.product : null;
    return { intent, product };
  } catch {
    return { intent: "none", product: null };
  }
}

export type SalesIntent = { intent: "totals" | "product" | "profit" | "none"; period: string | null; product: string | null };

/**
 * Reads a sales question in any words. The period must be one of the known periods and the product one of the
 * shop's own names, so the model cannot invent either. Returns "none" when unsure or when the model fails.
 */
export async function salesIntent(query: string, names: string[], context = ""): Promise<SalesIntent> {
  const none: SalesIntent = { intent: "none", period: null, product: null };
  try {
    const reply = await chatCompletion(
      [
        {
          role: "system",
          content:
            "A shopkeeper asks about the sales in their shop, in Hindi, Malayalam, English or a mix. " +
            `The shop sells exactly these products: ${JSON.stringify(names)}. ` +
            'Return ONLY one JSON object: {"intent": "totals" (sales of a period), "product" (sales of one product), ' +
            '"profit" (the best seller), or "none" (not a sales question); "period": one of "today", "yesterday", ' +
            '"this_week", "last_week", "two_weeks", "this_month", "last_month" or null; "product": the exact name from ' +
            'the list the question is about, or null}. Never return a product name that is not in the list.',
        },
        { role: "user", content: withContext(query, context) },
      ],
      8_000,
    );
    const obj = parseJsonObject(reply) as { intent?: unknown; period?: unknown; product?: unknown } | null;
    const intent = obj?.intent === "totals" || obj?.intent === "product" || obj?.intent === "profit" ? obj.intent : "none";
    const periods = ["today", "yesterday", "this_week", "last_week", "two_weeks", "this_month", "last_month"];
    const period = typeof obj?.period === "string" && periods.includes(obj.period) ? obj.period : null;
    const product = typeof obj?.product === "string" && names.includes(obj.product) ? obj.product : null;
    return { intent, period, product };
  } catch {
    return none;
  }
}
