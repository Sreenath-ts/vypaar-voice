import { config } from "../config.js";
import { normalize, similarity } from "../data/matching.js";
import { chatCompletion } from "../voice/chat.js";
import type { Lang } from "../voice/phrases.js";

export const START_COMMANDS = ["ADD_PRODUCT", "UPDATE_PRODUCT", "BILLING", "SALES_REPORT", "REMINDER", "INVENTORY"] as const;
export type StartCommand = (typeof START_COMMANDS)[number];

/** Start phrases from the spec (English, Hindi transliteration, Malayalam transliteration). */
// Roman forms from the spec, then the native-script forms the speech recogniser writes when a language
// hint is sent (found in the Hindi microphone test: "नया बिल लिखो" was heard but not recognised).
export const START_PHRASES: Record<StartCommand, string[]> = {
  ADD_PRODUCT: ["Let's add new product", "Naya product jodo", "Puthiya product cherkkam", "नया प्रोडक्ट जोड़ो", "പുതിയ പ്രോഡക്റ്റ് ചേർക്കൂ"],
  UPDATE_PRODUCT: ["Let's update a product", "Product update karo", "Product maattam", "प्रोडक्ट अपडेट करो", "പ്രോഡക്റ്റ് മാറ്റൂ"],
  BILLING: [
    "New bill, take note", "Naya bill likho", "Puthiya bill edukku", "नया बिल लिखो", "പുതിയ ബിൽ എഴുതൂ",
    "പുതിയ ബിൽ എടുക്കൂ", "പുതിയ ബില്ല് എടുക്കൂ", "പുതിയ ബിൽ", "ബിൽ എടുക്കൂ", "puthiya bill",
  ],
  SALES_REPORT: ["Let's check sales", "Sales dikhao", "Sales nokkam", "सेल्स दिखाओ", "സെയിൽസ് നോക്കൂ"],
  REMINDER: ["Remind me", "Yaad dilana", "Ormippikku", "याद दिलाना", "ഓർമ്മിപ്പിക്കൂ"],
  INVENTORY: [
    "Show stock", "What is in stock", "Stock dikhao", "Stock kitna hai", "Stock nokkam", "Stock enthokke", "स्टॉक दिखाओ", "സ്റ്റോക്ക് നോക്കൂ",
    "What is running low", "Low stock", "Stock kam hai", "Kuranja stock", "कम स्टॉक",
    "Products added today", "Aaj kya joda", "Innu enthu cherthu",
    "Price of", "Daam kya hai", "Vila ethra",
  ],
};

// The speech recogniser writes English and Hindi words in Malayalam or Devanagari script when a
// language hint is sent (e.g. "done" came back as "ഡൺ"). Each list therefore includes the spellings
// seen in live tests, not just the spec's Roman forms. Add spellings as they are heard in the field.

/** Words that save and close the current session (after a read-back). */
export const COMPLETE_WORDS = [
  "done", "dun", "save", "ho gaya", "sheri", "kazhinju",
  "ഡൺ", "ഡൻ", "സേവ്", "ശെരി", "ഷെരി", "ഷെരീ", "ഷെരീഫ്", "കഴിഞ്ഞു", "കഴിഞ്ഞ്", "തീർന്നു",
  "हो गया", "सेव",
];
/** Words that cancel and close the current session without saving. */
export const ABORT_WORDS = [
  "cancel", "rehne do", "venda",
  "കാൻസൽ", "ക്യാൻസൽ", "വേണ്ട", "रहने दो", "कैंसल",
];
/** Short agreement, used for read-backs and "Are we done?". */
// "ok" is the confirmation word the app asks for. It counts only when Helper has just asked a question.
export const YES_WORDS = ["ok", "okay", "yes", "haan", "ha", "ji", "aama", "athe", "യെസ്", "ഹാ", "ജി", "हाँ", "ഓക്കേ", "ഓക്കെ", "ഓകെ", "ഒകെ", "അതെ", "അതേ", "ഉവ്വ്", "തുടരണം", "തുടരൂ", "തുടരട്ടെ", "വേണം"];

/** Asks for the list of commands and how to use them. */
export const HELP_WORDS = ["help", "madad", "sahayam", "സഹായം", "मदद", "how to use"];

/** Words that mean "replace the amount" (change sugar to 2 kilo), rather than add to it. */
export const CHANGE_WORDS = ["change", "badlo", "maattu", "maattuka", "മാറ്റൂ", "बदलो", "badal"];

/** Words that mean "the same as last time". */
export const SAME_AS_LAST_WORDS = ["same as last", "same as before", "last time", "pichli bar", "pichle jaisa", "kazhinja thavana", "pazhaya pole", "പഴയ പോലെ", "കഴിഞ്ഞ തവണ", "पिछली बार"];

export type StartMatch = { command: StartCommand; score: number; via: "exact" | "fuzzy" | "llm" };

/** True when `words` appears in `text` as whole words (so "done" matches "ok done", not "doneness"). */
export function containsWord(text: string, words: string[]): string | null {
  const padded = ` ${normalize(text)} `;
  for (const w of words) {
    if (padded.includes(` ${normalize(w)} `)) return w;
  }
  return null;
}

/**
 * Fuzzy start-command match. Compares each phrase with every run of words in the utterance,
 * so "let's add new product sugar 1 kg" still finds "Let's add new product".
 */
export function matchStartFuzzy(text: string, minScore = config.session.startFuzzyMin): StartMatch | null {
  const tokens = normalize(text).split(" ").filter(Boolean);
  if (tokens.length === 0) return null;
  // "പുതിയ" then any spelling of "ബിൽ" (ബില്ല്, ബില്ലഡ്കു, ബിൽ...): the recogniser writes it many ways.
  if (tokens.some((t, i) => t === "പുതിയ" && isBillWord(tokens[i + 1]))) return { command: "BILLING", score: 0.9, via: "fuzzy" };
  let best: StartMatch | null = null;

  for (const command of START_COMMANDS) {
    for (const phrase of START_PHRASES[command]) {
      const p = normalize(phrase);
      const pWords = p.split(" ").length;
      for (let n = Math.max(1, pWords - 1); n <= pWords + 2; n++) {
        for (let i = 0; i + n <= tokens.length; i++) {
          const window = tokens.slice(i, i + n).join(" ");
          const score = window === p ? 1 : similarity(window, p);
          if (score >= minScore && (!best || score > best.score)) {
            best = { command, score, via: score === 1 ? "exact" : "fuzzy" };
          }
        }
      }
    }
  }
  return best;
}

/**
 * The words in a start utterance that are not the start phrase itself. "Remind me to add oil stock"
 * leaves "to add oil stock"; "Let's add new product" leaves "". Works on the matched window of words.
 */
/** A word that is the Malayalam "bill" however it is spelled. */
function isBillWord(word: string | undefined): boolean {
  return !!word && (word.startsWith("ബില്") || word.startsWith("ബിൽ"));
}

export function remainderAfterStart(text: string): string {
  const tokens = normalize(text).split(" ").filter(Boolean);
  const match = matchStartFuzzy(text);
  if (!match) return tokens.join(" ");
  // The Malayalam bill rule: the start words are the "പുതിയ" and the bill word, anything after them is the rest.
  if (match.via === "fuzzy" && match.command === "BILLING" && match.score === 0.9) {
    const at = tokens.findIndex((t, i) => t === "പുതിയ" && isBillWord(tokens[i + 1]));
    if (at >= 0) {
      // The verb after the bill word ("എടുക്കൂ" take, "എഴുതൂ" write) is part of the start phrase, not the bill.
      let rest = tokens.slice(at + 2);
      if (rest[0] && /^(എടു|എഴു)/.test(rest[0])) rest = rest.slice(1);
      return [...tokens.slice(0, at), ...rest].join(" ");
    }
  }
  let best: { start: number; end: number; score: number } | null = null;
  for (const phrase of START_PHRASES[match.command]) {
    const p = normalize(phrase);
    const pWords = p.split(" ").length;
    for (let n = Math.max(1, pWords - 1); n <= pWords + 2; n++) {
      for (let i = 0; i + n <= tokens.length; i++) {
        const score = similarity(tokens.slice(i, i + n).join(" "), p);
        if (score >= match.score - 1e-9 && (!best || score > best.score)) best = { start: i, end: i + n, score };
      }
    }
  }
  if (!best) return tokens.join(" ");
  return [...tokens.slice(0, best.start), ...tokens.slice(best.end)].join(" ");
}

/**
 * The start phrases closest to what was heard, one per command, best first. Used for tap-card guesses
 * after repeated misheard speech. With no text, the first phrase of each command.
 */
export function bestStartGuesses(text: string, count: number): { label: string; text: string }[] {
  const q = normalize(text);
  const scored: { label: string; text: string; score: number; command: StartCommand }[] = [];
  for (const command of START_COMMANDS) {
    for (const phrase of START_PHRASES[command]) {
      const score = q ? similarity(q, normalize(phrase)) : 0;
      scored.push({ label: phrase, text: phrase, score, command });
    }
  }
  const seen = new Set<StartCommand>();
  const picked: { label: string; text: string }[] = [];
  for (const s of scored.sort((a, b) => b.score - a.score)) {
    if (seen.has(s.command)) continue;
    seen.add(s.command);
    picked.push({ label: s.label, text: s.text });
    if (picked.length === count) break;
  }
  return picked;
}

/** The command cards shown when Helper does not understand: every command, in the shopkeeper's language. */
const CARDS: Record<StartCommand, { label: Record<Lang, string>; say: Record<Lang, string> }> = {
  ADD_PRODUCT: {
    label: { en: "Add product", hi: "Naya product", ml: "പുതിയ പ്രോഡക്റ്റ്" },
    say: { en: "Let's add new product", hi: "नया प्रोडक्ट जोड़ो", ml: "പുതിയ പ്രോഡക്റ്റ് ചേർക്കൂ" },
  },
  UPDATE_PRODUCT: {
    label: { en: "Change product", hi: "Product badlo", ml: "പ്രോഡക്റ്റ് മാറ്റൂ" },
    say: { en: "Let's update a product", hi: "प्रोडक्ट अपडेट करो", ml: "പ്രോഡക്റ്റ് മാറ്റൂ" },
  },
  BILLING: {
    label: { en: "New bill", hi: "Naya bill", ml: "പുതിയ ബിൽ" },
    say: { en: "New bill, take note", hi: "नया बिल लिखो", ml: "പുതിയ ബിൽ എടുക്കൂ" },
  },
  SALES_REPORT: {
    label: { en: "Sales", hi: "Sales", ml: "സെയിൽസ്" },
    say: { en: "Let's check sales", hi: "सेल्स दिखाओ", ml: "സെയിൽസ് നോക്കൂ" },
  },
  REMINDER: {
    label: { en: "Reminder", hi: "Yaad dilana", ml: "ഓർമ്മിപ്പിക്കൂ" },
    say: { en: "Remind me", hi: "याद दिलाना", ml: "ഓർമ്മിപ്പിക്കൂ" },
  },
  INVENTORY: {
    label: { en: "Check stock", hi: "Stock dekhna", ml: "സ്റ്റോക്ക് നോക്കൂ" },
    say: { en: "Show stock", hi: "स्टॉक दिखाओ", ml: "സ്റ്റോക്ക് നോക്കൂ" },
  },
};

/** Every command as a tap card, in the language given. Always all six, so the shopkeeper can always pick one. */
export function commandCards(lang: Lang): { label: string; text: string }[] {
  return START_COMMANDS.map((c) => ({ label: CARDS[c].label[lang], text: CARDS[c].say[lang] }));
}

/** Fallback for start commands the fuzzy match misses. Returns null when the model says it is not a command. */
export async function matchStartWithModel(text: string): Promise<StartMatch | null> {
  if (!config.session.llmStartFallback) return null;
  try {
    const reply = await chatCompletion(
      [
        {
          role: "system",
          content:
            `Classify a shopkeeper's sentence (Hindi, Malayalam, English or a mix) into one command: ` +
            `ADD_PRODUCT (add a new product), UPDATE_PRODUCT (change price or stock), BILLING (make a bill or sale), ` +
            `SALES_REPORT (check sales), REMINDER (remind me later), or NONE. ` +
            `Reply with one JSON object only: {"command": "..."}.`,
        },
        { role: "user", content: text },
      ],
      // The model reasons before it answers; 10 s was too short for a reliable answer.
      30_000,
    );
    const start = reply.indexOf("{");
    const end = reply.lastIndexOf("}");
    if (start === -1 || end <= start) return null;
    const parsed = JSON.parse(reply.slice(start, end + 1)) as { command?: string };
    const command = START_COMMANDS.find((c) => c === parsed.command);
    return command ? { command, score: 0.5, via: "llm" } : null;
  } catch {
    // A model failure must not open or block a session; the shopkeeper can say the command again.
    return null;
  }
}

/** Full start detection: fuzzy first, then the model. */
export async function detectStartCommand(text: string): Promise<StartMatch | null> {
  return matchStartFuzzy(text) ?? (await matchStartWithModel(text));
}
