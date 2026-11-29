import { chatCompletion } from "../voice/chat.js";
import { understand, type Understanding } from "../voice/understand.js";
import { parseNumber } from "./numbers.js";

// Model-backed helpers for the command flows. Each returns null or a safe default when the model
// fails, so a flow can ask the shopkeeper again rather than invent data.

export type UpdateFields = { name: string | null; pricePaise: number | null; stock: number | null };
export type ReminderFields = { task: string | null; dueAtIso: string | null };

/** Items, quantities, units and prices in a shopkeeper's sentence (billing, add product). */
export async function understandItems(text: string, language?: "hi" | "ml" | "en"): Promise<Understanding | null> {
  try {
    return await understand(text, language);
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
export async function extractUpdate(text: string): Promise<UpdateFields> {
  const empty: UpdateFields = { name: null, pricePaise: null, stock: null };
  try {
    const reply = await chatCompletion([
      {
        role: "system",
        content:
          "From a shopkeeper's sentence (Hindi, Malayalam, English or a mix), return ONLY one JSON object: " +
          '{"name": product name in English or null, "price_rupees": new selling price per unit as a number or null, ' +
          '"stock": new stock quantity as a number or null}. "price" means price; "stock" means stock quantity. ' +
          "Do not explain.",
      },
      { role: "user", content: text },
    ]);
    const obj = parseJsonObject(reply) as { name?: unknown; price_rupees?: unknown; stock?: unknown } | null;
    if (!obj) return empty;
    const price = typeof obj.price_rupees === "number" ? Math.round(obj.price_rupees * 100) : null;
    const stock = typeof obj.stock === "number" ? obj.stock : null;
    return {
      name: typeof obj.name === "string" && obj.name.trim() ? obj.name.trim() : null,
      pricePaise: price,
      stock,
    };
  } catch {
    return empty;
  }
}

/** "Remind me to add oil stock. Tomorrow 10 am": the task and the due time as an ISO string. */
export async function parseReminder(text: string, nowIso: string): Promise<ReminderFields> {
  const empty: ReminderFields = { task: null, dueAtIso: null };
  try {
    const reply = await chatCompletion([
      {
        role: "system",
        content:
          `Current time is ${nowIso} (India, UTC+05:30). From the shopkeeper's sentence return ONLY one JSON object: ` +
          '{"task": short task in English or null, "due_at": ISO 8601 date-time with +05:30, or null if no day or time is given}. ' +
          "Do not explain.",
      },
      { role: "user", content: text },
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
export async function numberFromReply(text: string): Promise<number | null> {
  const local = parseNumber(text);
  if (local !== null) return local;
  try {
    const reply = await chatCompletion([
      { role: "system", content: 'Return ONLY a JSON object {"number": N} with the number in the reply, or {"number": null}.' },
      { role: "user", content: text },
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
export async function resolveProduct(query: string, names: string[]): Promise<string | null> {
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
        { role: "user", content: query },
      ],
      15_000,
    );
    const obj = parseJsonObject(reply) as { product?: unknown } | null;
    return typeof obj?.product === "string" && names.includes(obj.product) ? obj.product : null;
  } catch {
    return null;
  }
}
