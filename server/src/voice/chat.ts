import { config } from "../config.js";

export type ChatMessage = { role: "system" | "user" | "assistant"; content: string };

/**
 * Calls the Sarvam chat model and returns the reply text.
 * sarvam-105b reasons before answering, so reasoning_effort is "low" and the token budget is generous.
 */
export async function chatCompletion(messages: ChatMessage[], timeoutMs = 30_000): Promise<string> {
  const res = await fetch(config.sarvam.chatUrl, {
    method: "POST",
    headers: {
      "api-subscription-key": config.sarvam.apiKey,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: config.sarvam.llmModel,
      messages,
      temperature: 0,
      max_tokens: 2000,
      reasoning_effort: "low",
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`Sarvam chat responded ${res.status}`);
  const body = (await res.json()) as { choices?: { message?: { content?: string | null } }[] };
  return body.choices?.[0]?.message?.content ?? "";
}
