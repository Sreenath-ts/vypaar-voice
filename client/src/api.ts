// Thin wrapper around fetch for the Express API. The session lives in an httpOnly cookie,
// so the browser never sees the token.

export type Lang = "hi" | "ml" | "en";

export type PublicUser = {
  id: string;
  phone: string;
  shopName: string | null;
  language: Lang | null;
  needsLanguage: boolean;
};

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly body: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    credentials: "include",
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = res.status === 204 ? {} : ((await res.json().catch(() => ({}))) as Record<string, unknown>);
  if (!res.ok) {
    const code = typeof data.error === "string" ? data.error : "request_failed";
    const message = typeof data.message === "string" ? data.message : "Something went wrong";
    throw new ApiError(res.status, code, message, data);
  }
  return data as T;
}

/** Whether the server has a Sarvam key. Unknown (server down) counts as set, so no false warning shows. */
export async function sarvamKeyConfigured(): Promise<boolean> {
  try {
    const res = await fetch("/health", { credentials: "include" });
    const data = (await res.json().catch(() => ({}))) as { voice?: { sarvamKeyConfigured?: boolean } };
    return data.voice?.sarvamKeyConfigured !== false;
  } catch {
    return true;
  }
}

export const api = {
  me: () => request<{ user: PublicUser }>("GET", "/api/auth/me"),
  login: (phone: string, pin: string) =>
    request<{ user: PublicUser }>("POST", "/api/auth/login", { phone, pin }),
  logout: () => request<object>("POST", "/api/auth/logout"),
  setLanguage: (language: Lang) =>
    request<{ user: PublicUser }>("POST", "/api/auth/language", { language }),
  setupPhrases: () => request<{ language: Lang; phrases: string[] }>("GET", "/api/voice/setup-phrases"),
  speak: (text: string, language: Lang) =>
    request<{ audioBase64: string; mimeType: string }>("POST", "/api/voice/speak", { text, language }),
  transcribe: async (wav: ArrayBuffer, language?: Lang) => {
    const query = language ? `?language=${language}` : "";
    const res = await fetch(`/api/voice/transcribe${query}`, {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "audio/wav" },
      body: wav,
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) throw new ApiError(res.status, String(data.error ?? "stt_failed"), "Could not hear", data);
    return data as { transcript: string; languageCode: string | null; confidence: number; tooNoisy: boolean };
  },
  guesses: (text: string) =>
    request<{ guesses: { label: string; text: string }[] }>("POST", "/api/session/guesses", { text }),
  understand: (text: string, language?: Lang) =>
    request<Understanding>("POST", "/api/voice/understand", { text, language }),
  turn: (text: string, language?: Lang) =>
    request<TurnReply>("POST", "/api/session/turn", { text, language }),
  silence: (language?: Lang) => request<TurnReply>("POST", "/api/session/silence", { language }),
};

export type Card = { title: string; lines: string[] };
export type TurnReply = {
  reply: string;
  sessionOpen: boolean;
  command?: string;
  sessionId?: string;
  card?: Card;
  guesses?: { label: string; text: string }[];
};
export type DueReminder = { id: string; text: string; dueAt: string };

export const reminders = {
  due: () => request<{ reminders: DueReminder[] }>("GET", "/api/reminders/due"),
};

export type Understanding = {
  intent: string;
  items: { name: string; quantity?: number | null; unit?: string | null; price?: number | null }[];
};
