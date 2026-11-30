// Reads a reminder's time and task from the words, for when the language model gives no answer.
// The model is still asked first; this is the fallback. Times are India Standard Time (UTC+05:30).

const IST_MS = (5 * 60 + 30) * 60 * 1000;

const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  fifteen: 15, twenty: 20, thirty: 30, half: 0.5,
};

/** Words that say when, or ask for a reminder, and so are not part of the task. */
const DROP = new Set([
  "remind", "reminder", "me", "to", "at", "in", "tomorrow", "today", "tonight", "am", "pm", "a.m.", "p.m.",
  "hour", "hours", "hr", "hrs", "minute", "minutes", "min", "mins", "o'clock", "by", "on", "please",
  "നാളെ", "ഇന്ന്", "മണിക്ക്", "മണിക്ക്", "മണി", "ഓർമ്മിപ്പിക്കൂ", "ഓർമ്മിപ്പിക്കാമോ", "ഓർമ്മിപ്പിക്കണം", "രാവിലെ",
  "ഉച്ചയ്ക്ക്", "വൈകുന്നേരം", "രാത്രി", "മണിക്കൂറിനുള്ളിൽ", "മിനിറ്റിനുള്ളിൽ",
  "kal", "aaj", "subah", "shaam", "raat", "baje", "याद", "दिलाना", "कल", "आज", "बजे",
]);

/** The IST date and time as an instant. */
function istInstant(year: number, month: number, day: number, hour: number, minute: number): Date {
  return new Date(Date.UTC(year, month, day, hour, minute) - IST_MS);
}

/**
 * The due time from the words: "in 2 hours", "tomorrow at 10 am", "today 4:30 pm", "നാളെ 10 മണിക്ക്".
 * Null when no time can be read (Helper then asks for it).
 */
export function dueFromWords(text: string, now: Date): string | null {
  const lower = text.toLowerCase();

  // "in 2 hours" / "in 30 minutes"
  const rel = lower.match(/\bin\s+(\d+(?:\.\d+)?|one|two|three|four|five|six|ten|fifteen|twenty|thirty|half)\s*(hours?|hrs?|minutes?|mins?)\b/);
  if (rel) {
    const raw = rel[1]!;
    const amount = /^\d/.test(raw) ? Number(raw) : (NUMBER_WORDS[raw] ?? NaN);
    const unitMs = /^h/.test(rel[2]!) ? 3600_000 : 60_000;
    if (!Number.isNaN(amount)) return new Date(now.getTime() + amount * unitMs).toISOString();
  }

  // The day: tomorrow, today; otherwise today, moved to tomorrow if the time has already passed.
  const ist = new Date(now.getTime() + IST_MS);
  const y = ist.getUTCFullYear();
  const m = ist.getUTCMonth();
  const d = ist.getUTCDate();
  const isTomorrow = /\btomorrow\b|നാളെ|\bkal\b|कल/.test(lower);
  const isToday = /\btoday\b|\btonight\b|ഇന്ന്|\baaj\b|आज/.test(lower);

  // The time: "10 am", "4:30 pm", "10 മണിക്ക്", "10 baje", "at 10"
  const at = lower.match(/(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?|പി\.?\s?എ|എ\.?\s?എ)?/);
  const withMarker = at && (at[3] || /മണി|baje|o'clock|\bat\b/.test(lower));
  if (!at || !withMarker) {
    // A day with no time cannot be set: null asks for the time.
    return null;
  }
  let hour = Number(at[1]);
  const minute = at[2] ? Number(at[2]) : 0;
  // Malayalam am and pm: എ.എം and പി.എം (also written without the dots or spaces).
  const marker = (at[3] ?? "").replace(/[.\s]/g, "");
  // Malayalam pm is പി.എം, and its inflected form പി.എമ്മിന് is read by its first letters.
  const suffix = marker.startsWith("പി") ? "pm" : marker.startsWith("എ") ? "am" : marker.replace(/\./g, "");
  if (hour > 23 || minute > 59) return null;
  if (suffix === "pm" && hour < 12) hour += 12;
  if (suffix === "am" && hour === 12) hour = 0;
  // Words for the time of day: evening, night (pm); morning (am).
  if (!suffix) {
    if (/വൈകുന്നേരം|രാത്രി|ഉച്ചയ്ക്ക്|shaam|raat|ശാം/.test(lower) && hour < 12) hour += 12;
    else if (/രാവിലെ/.test(lower) && hour === 12) hour = 0;
    else if (hour >= 1 && hour <= 6) hour += 12; // "at 5" with no word: the afternoon, as a shopkeeper means it
  }

  const dayOffset = isTomorrow ? 1 : 0;
  let when = istInstant(y, m, d + dayOffset, hour, minute);
  if (!isTomorrow && !isToday && when.getTime() <= now.getTime()) {
    when = istInstant(y, m, d + 1, hour, minute); // the time has passed today, so tomorrow
  }
  return when.toISOString();
}

/** The task from the words: what is left after the time and the command words. Null when nothing is left. */
export function taskFromWords(text: string): string | null {
  const words = text
    .split(/\s+/)
    .map((w) => w.replace(/^[.,!?।]+|[.,!?।]+$/g, ""))
    .filter((w) => w.length > 0)
    .filter((w) => !DROP.has(w.toLowerCase()))
    .filter((w) => !/^\d+(:\d+)?(\.\d+)?$/.test(w))
    .filter((w) => !(w.toLowerCase() in NUMBER_WORDS));
  const task = words.join(" ").trim();
  return task.length > 0 ? task : null;
}
