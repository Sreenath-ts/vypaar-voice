import type { Lang } from "../api";

// What Helper says itself (not the command replies, which come from the server). Each language is
// spoken in that language only: no English words in Malayalam or Hindi speech.
// Hindi and Malayalam wording is a first draft and needs a native-speaker review.

export type Lines = {
  notSaved: string;
  couldNotHear: string;
  sayAgain: string;
  stillUnclear: string;
  sleeping: string;
};

const LINES: Record<Lang, Lines> = {
  en: {
    notSaved: "Sorry, not saved.",
    couldNotHear: "Sorry, could not hear that. Please say it again.",
    sayAgain: "I could not hear that clearly. Please say it again.",
    stillUnclear: "I am not getting that. Say done to finish, or cancel to stop.",
    sleeping: "Sleeping. Tap once to wake Helper.",
  },
  hi: {
    notSaved: "Maaf kijiye, save nahin hua.",
    couldNotHear: "Maaf kijiye, sunai nahin diya. Phir se bolein.",
    sayAgain: "Saaf sunai nahin diya. Phir se bolein.",
    stillUnclear: "Samajh nahin aaya. Ho gaya kahiye, ya cancel kahiye.",
    sleeping: "So rahe hain. Ek baar tap karein.",
  },
  ml: {
    notSaved: "Kshamikkanam, save aayilla.",
    couldNotHear: "Kshamikkanam, kelkkaan pattiyilla. Veendum parayu.",
    sayAgain: "Vyakthamaayi kelkkaan pattiyilla. Veendum parayu.",
    stillUnclear: "Manassilayilla. Kazhinju ennu parayu, allenkil venda ennu parayu.",
    sleeping: "Urangunnu. Oru thavana tap cheyyu.",
  },
};

export function linesFor(lang: Lang): Lines {
  return LINES[lang];
}
