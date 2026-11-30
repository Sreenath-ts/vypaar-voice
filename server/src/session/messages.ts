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
  | "closed"
  | "aborted"
  | "notSaved"
  | "nothingToSave"
  | "help";

const MESSAGES: Record<Key, Record<Lang, string>> = {
  finishFirst: {
    en: "Shall I finish this one first?",
    hi: "Kya main pehle yeh wala poora kar doon?",
    ml: "Ithu aadyam theerkkatte?",
  },
  unknown: {
    en: "I did not get a command. Tap one below, or say help.",
    hi: "Command samajh nahin aayi. Neeche se chuniye, ya help kahiye.",
    ml: "Command manassilayilla. Thazhe onnu thodu, allenkil help parayu.",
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
  // A stock or sales check closes without saving anything, so it must not say "saved".
  closed: {
    en: "Done.",
    hi: "Theek hai.",
    ml: "Sheri.",
  },
  aborted: {
    en: "Cancelled.",
    hi: "Theek hai, rehne diya.",
    ml: "Venda, cancel cheythu.",
  },
  nothingToSave: {
    en: "Nothing to save.",
    hi: "Save karne ke liye kuch nahin.",
    ml: "Save cheyyaan onnum illa.",
  },
  help: {
    en: "Say: Show stock, New bill, Add product, Update product, Sales, or Remind me. Then say OK to save, or cancel to stop. Say Hey Jarvis first. Quantities: kg, litre, piece, packet, box. Prices in rupees.",
    hi: "Kahiye: Stock dikhao, Naya bill, Naya product, Product update, Sales, ya Yaad dilana. Phir OK bolein save ke liye, ya cancel. Pehle Hey Jarvis kahiye. Matra: kg, litre, piece, packet, box. Daam rupaye mein.",
    ml: "Parayu: Stock nokkam, Puthiya bill, Puthiya product, Product maattam, Sales, allenkil Ormippikku. Pinne OK parayu save cheyyan, allenkil cancel. Aadyam Hey Jarvis parayu. Alavu: kg, litre, piece, packet, box. Vila rupayil.",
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
