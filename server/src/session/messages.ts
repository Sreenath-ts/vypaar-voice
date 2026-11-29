import type { Lang } from "../voice/phrases.js";

// Helper's fixed session messages. Hindi and Malayalam wording is a first draft and needs
// review by a native speaker before the pilot (see development/PHASE4.md).
type Key =
  | "finishFirst"
  | "unknown"
  | "started"
  | "noted"
  | "askDone"
  | "completed"
  | "aborted"
  | "notSaved";

const MESSAGES: Record<Key, Record<Lang, string>> = {
  finishFirst: {
    en: "Shall I finish this one first?",
    hi: "Kya main pehle yeh wala poora kar doon?",
    ml: "Ithu aadyam theerkkatte?",
  },
  unknown: {
    en: "Sorry, I did not get a command. Try: Let's add new product, or New bill, take note.",
    hi: "Maaf kijiye, command samajh nahin aayi. Kahiye: Naya bill likho.",
    ml: "Kshamikkanam, command manassilayilla. Puthiya bill edukku ennu parayu.",
  },
  started: {
    en: "Okay. Tell me the details.",
    hi: "Theek hai. Batayiye.",
    ml: "Sheri. Vivarangal parayu.",
  },
  noted: {
    en: "Noted. Anything else?",
    hi: "Theek hai. Aur kuch?",
    ml: "Sheri. Vere enthenkilum?",
  },
  askDone: {
    en: "Are we done?",
    hi: "Ho gaya?",
    ml: "Kazhinjo?",
  },
  completed: {
    en: "Done. Saved.",
    hi: "Ho gaya. Save ho gaya.",
    ml: "Sheri. Save cheythu.",
  },
  aborted: {
    en: "Cancelled.",
    hi: "Theek hai, rehne diya.",
    ml: "Venda, cancel cheythu.",
  },
  notSaved: {
    en: "Sorry, not saved.",
    hi: "Maaf kijiye, save nahin hua.",
    ml: "Kshamikkanam, save aayilla.",
  },
};

export function msg(key: Key, lang: Lang): string {
  return MESSAGES[key][lang];
}
