import type { Lang } from "../voice/phrases.js";

// Shop time is India Standard Time (UTC+05:30) with no daylight saving.
const IST_MS = (5 * 60 + 30) * 60 * 1000;

/** The IST calendar day (as y, m, d) of an instant. */
function istParts(date: Date) {
  const shifted = new Date(date.getTime() + IST_MS);
  return { y: shifted.getUTCFullYear(), m: shifted.getUTCMonth(), d: shifted.getUTCDate() };
}

/** The instant at 00:00 IST on the IST day containing `date`. */
export function istStartOfDay(date: Date): Date {
  const { y, m, d } = istParts(date);
  return new Date(Date.UTC(y, m, d) - IST_MS);
}

/** Start of the IST month containing `date`. */
export function istStartOfMonth(date: Date): Date {
  const { y, m } = istParts(date);
  return new Date(Date.UTC(y, m, 1) - IST_MS);
}

/** "Tomorrow 10 AM", "Today 4:30 PM", or "3 Dec 10 AM", in the shop's language. */
export function formatWhen(due: Date, now: Date, lang: Lang): string {
  const dueDay = istStartOfDay(due).getTime();
  const today = istStartOfDay(now).getTime();
  const diffDays = Math.round((dueDay - today) / (24 * 3600 * 1000));
  const dayWord =
    diffDays === 0
      ? { en: "Today", hi: "Aaj", ml: "Innu" }[lang]
      : diffDays === 1
        ? { en: "Tomorrow", hi: "Kal", ml: "Naale" }[lang]
        : null;

  const shifted = new Date(due.getTime() + IST_MS);
  const hours24 = shifted.getUTCHours();
  const minutes = shifted.getUTCMinutes();
  const suffix = hours24 >= 12 ? "PM" : "AM";
  const hour12 = hours24 % 12 === 0 ? 12 : hours24 % 12;
  const clock = minutes === 0 ? `${hour12} ${suffix}` : `${hour12}:${String(minutes).padStart(2, "0")} ${suffix}`;

  if (dayWord) return `${dayWord} ${clock}`;
  const month = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][
    shifted.getUTCMonth()
  ];
  return `${shifted.getUTCDate()} ${month} ${clock}`;
}
