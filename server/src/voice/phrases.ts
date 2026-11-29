// The five commands Helper speaks on first login, in each language.
// Order: add product, update product, billing, sales report, reminder.
// The first phrase in each list is the one spoken; the others are accepted start commands
// (matched later in Phase 4).

export const LANGUAGE_LIST = ["hi", "ml", "en"] as const;
export type Lang = (typeof LANGUAGE_LIST)[number];

export const COMMAND_PHRASES: Record<Lang, string[][]> = {
  hi: [
    ["Naya product jodo", "Naya product jodiye"],
    ["Product update karo", "Product badlo"],
    ["Naya bill likho", "Naya bill banao"],
    ["Sales dikhao", "Sales batao"],
    ["Yaad dilana", "Yaad dilao"],
  ],
  ml: [
    ["Puthiya product cherkkam", "Product cherkkuka"],
    ["Product maattam", "Product maattuka"],
    ["Puthiya bill edukku", "Bill edukkuka"],
    ["Sales nokkam", "Sales kaanikku"],
    ["Ormippikku", "Ormippikkuka"],
  ],
  en: [
    ["Let's add new product"],
    ["Let's update a product"],
    ["New bill, take note"],
    ["Let's check sales"],
    ["Remind me"],
  ],
};

/** The text Helper speaks during first-login setup: one spoken phrase per command. */
export function setupPhrases(lang: Lang): string[] {
  return COMMAND_PHRASES[lang].map((variants) => variants[0]!);
}
