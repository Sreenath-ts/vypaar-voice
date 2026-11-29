import { z } from "zod";
import { config } from "../config.js";

// Intents Phase 3 can return. Start commands and flows are handled in Phases 4 and 5.
export const INTENTS = [
  "ADD_PRODUCT",
  "UPDATE_PRODUCT",
  "BILLING",
  "SALES_REPORT",
  "REMINDER",
  "YES",
  "NO",
  "DONE",
  "ABORT",
  "UNKNOWN",
] as const;

export const ItemSchema = z.object({
  name: z.string(),
  quantity: z.number().nullable().optional(),
  unit: z.string().nullable().optional(),
  price: z.number().nullable().optional(),
});

export const UnderstandingSchema = z.object({
  intent: z.enum(INTENTS),
  items: z.array(ItemSchema).default([]),
});

export type Understanding = z.infer<typeof UnderstandingSchema>;

const SYSTEM_PROMPT = `You understand speech from an Indian shopkeeper. The speech may mix Hindi, Malayalam and English, and words may be transliterated.
Return ONLY one JSON object (not an array), no explanation, in this shape:
{"intent": one of ${INTENTS.join(", ")}, "items": [{"name": string, "quantity": number|null, "unit": string|null, "price": number|null}]}
Use intent ADD_PRODUCT for new products, UPDATE_PRODUCT for price or stock changes, BILLING for a sale, SALES_REPORT for sales questions, REMINDER for reminders, YES/NO/DONE/ABORT for short replies (done, save, ok, cancel, rehne do, venda, ...), UNKNOWN otherwise.
Items are only for ADD_PRODUCT, UPDATE_PRODUCT and BILLING. Keep product names in English where you can.`;

/** Pulls the first JSON object out of model text, tolerating code fences. */
export function extractJson(text: string): unknown {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end <= start) throw new Error("No JSON object in model reply");
  return JSON.parse(text.slice(start, end + 1));
}

/** Sends the utterance to the understanding model and validates the structured result. */
export async function understand(utterance: string, languageHint?: string): Promise<Understanding> {
  const res = await fetch(config.sarvam.chatUrl, {
    method: "POST",
    headers: {
      "api-subscription-key": config.sarvam.apiKey,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: config.sarvam.llmModel,
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        {
          role: "user",
          content: languageHint ? `[language: ${languageHint}] ${utterance}` : utterance,
        },
      ],
      temperature: 0,
      max_tokens: 2000,
      reasoning_effort: "low",
    }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`Sarvam chat responded ${res.status}`);

  const body = (await res.json()) as { choices?: { message?: { content?: string | null } }[] };
  const content = body.choices?.[0]?.message?.content ?? "";
  return UnderstandingSchema.parse(extractJson(content));
}
