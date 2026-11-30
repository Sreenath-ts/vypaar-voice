import { normalize } from "../data/matching.js";

// Number words for spoken quantities and prices. Covers English, Hindi and Malayalam, in Roman
// and native script, since the recogniser writes them either way. Add forms as they are heard.
const WORDS: Record<string, number> = {
  // English
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, twenty: 20, thirty: 30, forty: 40, fifty: 50, hundred: 100,
  // Hindi (Roman)
  ek: 1, do: 2, teen: 3, char: 4, chaar: 4, paanch: 5, panch: 5, chhe: 6, saat: 7, aath: 8, nau: 9,
  das: 10, bees: 20, tees: 30, chalis: 40, pachas: 50, sau: 100,
  // Malayalam (Roman)
  onnu: 1, randu: 2, moonu: 3, naalu: 4, anju: 5, aaru: 6, ezhu: 7, ettu: 8, onpathu: 9, ombathu: 9,
  pathu: 10, irupathu: 20, muppathu: 30, nalpathu: 40, naalpathu: 40, amban: 50, arubathu: 60, nooru: 100,
  saath: 60, // Hindi sixty
  munnu: 3, // Malayalam three, as often spoken (moonnu)
  // The recogniser often writes "munnu" as "mundu" (a garment word), so in a quantity it means three.
  mundu: 3, "മുണ്ട്": 3,
  // Hindi (Devanagari)
  "एक": 1, "दो": 2, "तीन": 3, "चार": 4, "पांच": 5, "दस": 10, "बीस": 20, "चालीस": 40, "सौ": 100,
  // Malayalam (Malayalam script)
  "ഒന്ന്": 1, "ഒന്ന": 1, "രണ്ട്": 2, "മൂന്ന്": 3, "നാല്": 4, "അഞ്ച്": 5, "ആറ്": 6, "ഏഴ്": 7,
  "എട്ട്": 8, "ഒമ്പത്": 9, "പത്ത്": 10, "നൂറ്": 100, "നാൽപത്": 40, "നാല്പത്": 40,
};

/** The number a single word stands for, if it is a number word in any of the three languages. */
export function numberWord(token: string): number | undefined {
  return WORDS[token];
}

/**
 * The first number in the text, as digits ("40", "2.5") or as a number word.
 * Returns null when there is none.
 */
export function parseNumber(text: string): number | null {
  const digits = text.match(/\d+(?:\.\d+)?/);
  if (digits) return Number(digits[0]);
  for (const token of normalize(text).split(" ")) {
    const value = WORDS[token];
    if (value !== undefined) return value;
  }
  return null;
}

/** Words that mean "how much" or "how many" (a question, not a quantity to add). */
export const QUESTION_WORDS = ["ethra", "എത്ര", "kitna", "kitne", "kitni", "कितना", "कितने", "how much", "how many"];

/** Words that mean "change the total to this". */
export const OVERRIDE_WORDS = ["make it", "aakkuka", "aakku", "aakkoo", "kar do", "karo", "ആക്കൂ", "ആക്കുക", "बना दो", "बनाओ"];
