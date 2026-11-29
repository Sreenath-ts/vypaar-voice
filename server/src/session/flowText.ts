import type { Lang } from "../voice/phrases.js";

// Helper's wording for the command flows. Hindi and Malayalam lines are first drafts and need a
// native-speaker review before the pilot (see development/PHASE5.md). Numbers are always digits.

export function rupees(paise: number): string {
  const r = paise / 100;
  return Number.isInteger(r) ? String(r) : r.toFixed(2);
}

const pick = <T>(lang: Lang, v: { en: T; hi: T; ml: T }): T => v[lang];

export const say = {
  addReadBack: (list: string, lang: Lang) =>
    pick(lang, {
      en: `${list}. Add or cancel?`,
      hi: `${list}. Add karein ya cancel?`,
      ml: `${list}. Add cheyyano allenkil venda?`,
    }),
  addAskPrice: (name: string, lang: Lang) =>
    pick(lang, { en: `${name} price?`, hi: `${name} ka daam?`, ml: `${name} vila ethra?` }),
  addAskUnit: (name: string, lang: Lang) =>
    pick(lang, { en: `${name}: how is it sold? kg, packet, piece?`, hi: `${name} kis unit mein? kg, packet, piece?`, ml: `${name} ethu unit-il? kg, packet, piece?` }),
  addExists: (name: string, lang: Lang) =>
    pick(lang, {
      en: `${name} is already in your stock list. Say update to change it.`,
      hi: `${name} stock list mein hai. Badalne ke liye update kahein.`,
      ml: `${name} stock list-il undu. Maattaan update ennu parayu.`,
    }),
  removed: (name: string, lang: Lang) =>
    pick(lang, { en: `Removed ${name}.`, hi: `${name} hata diya.`, ml: `${name} maattiyu.` }),
  nothingToRemove: (lang: Lang) =>
    pick(lang, { en: "Nothing to remove.", hi: "Hatane ke liye kuch nahin.", ml: "Maattaan onnum illa." }),
  notInStock: (lang: Lang) =>
    pick(lang, {
      en: "Not in stock list. Add it first?",
      hi: "Stock list mein nahin hai. Pehle add karein?",
      ml: "Stock list-il illa. Aadyam add cheyyano?",
    }),
  choose: (a: string, b: string, lang: Lang) =>
    pick(lang, { en: `${a} or ${b}?`, hi: `${a} ya ${b}?`, ml: `${a} allenkil ${b}?` }),
  addFirst: (lang: Lang) =>
    pick(lang, {
      en: 'Okay. Say "Let\'s add new product" first, then the product.',
      hi: 'Theek hai. Pehle "Naya product jodo" kahein, phir product batayein.',
      ml: 'Sheri. Aadyam "Puthiya product cherkkam" parayu, ennittu product parayu.',
    }),
  billTotal: (total: string, lang: Lang) =>
    pick(lang, { en: `Total ${total} rupees.`, hi: `Kul ${total} rupaye.`, ml: `Mothham ${total} rupa.` }),
  priceAnswer: (amount: string, lang: Lang) =>
    pick(lang, { en: `${amount} rupees.`, hi: `${amount} rupaye.`, ml: `${amount} rupa.` }),
  overTotal: (max: string, lang: Lang) =>
    pick(lang, {
      en: `The total cannot be more than ${max}. Say a lower total.`,
      hi: `Kul ${max} se zyada nahin ho sakta. Kam kul bolein.`,
      ml: `Mothham ${max}-il kooduthal aakaan pattilla. Kuranja mothham parayu.`,
    }),
  billConfirm: (total: string, discount: string, lang: Lang) =>
    pick(lang, {
      en: `Bill ${total}, discount ${discount}. Confirm?`,
      hi: `Bill ${total}, discount ${discount}. Confirm karein?`,
      ml: `Bill ${total}, discount ${discount}. Confirm cheyyano?`,
    }),
  lowStock: (left: string, name: string, lang: Lang) =>
    pick(lang, {
      en: `Only ${left} left of ${name}. Continue?`,
      hi: `${name} sirf ${left} bacha hai. Jaari rakhen?`,
      ml: `${name} ${left} matrame bakki. Thudarano?`,
    }),
  cannotBill: (left: string, name: string, qty: string, lang: Lang) =>
    pick(lang, {
      en: `Only ${left} left of ${name}. I cannot bill ${qty}.`,
      hi: `${name} sirf ${left} bacha hai. ${qty} ka bill nahin ban sakta.`,
      ml: `${name} ${left} matrame bakki. ${qty} bill cheyyaan pattilla.`,
    }),
  updateReadBack: (text: string, lang: Lang) =>
    pick(lang, { en: `${text}. Save?`, hi: `${text}. Save karein?`, ml: `${text}. Save cheyyano?` }),
  reminderAskTime: (lang: Lang) =>
    pick(lang, { en: "Which day and time?", hi: "Kaun se din aur samay par?", ml: "Ethu divasam, ethra manikku?" }),
  reminderAskTask: (lang: Lang) =>
    pick(lang, { en: "Remind you of what?", hi: "Kis cheez ke liye yaad dilaun?", ml: "Enthinu ormippikkanam?" }),
  reminderReadBack: (when: string, task: string, lang: Lang) =>
    pick(lang, {
      en: `${when}, ${task}. Save?`,
      hi: `${when}, ${task}. Save karein?`,
      ml: `${when}, ${task}. Save cheyyano?`,
    }),
  reminderSpoken: (task: string, lang: Lang) =>
    pick(lang, { en: `Reminder: ${task}.`, hi: `Yaad dilana: ${task}.`, ml: `Ormippikkal: ${task}.` }),
  salesLabel: (period: "today" | "two_weeks" | "month", lang: Lang) =>
    pick(lang, {
      en: { today: "Today", two_weeks: "Last two weeks", month: "This month" }[period],
      hi: { today: "Aaj", two_weeks: "Pichle do hafte", month: "Is mahine" }[period],
      ml: { today: "Innu", two_weeks: "Kazhinja randu aazhcha", month: "Ee maasam" }[period],
    }),
  salesSummary: (label: string, bills: number, amount: string, lang: Lang) =>
    pick(lang, {
      en: `${label}: ${bills} bills, ${amount} rupees.`,
      hi: `${label}: ${bills} bill, ${amount} rupaye.`,
      ml: `${label}: ${bills} bill, ${amount} rupa.`,
    }),
  salesNone: (label: string, lang: Lang) =>
    pick(lang, { en: `${label}: no sales yet.`, hi: `${label}: abhi tak koi bikri nahin.`, ml: `${label}: ippol vilpana illa.` }),
  profitItem: (name: string, amount: string, lang: Lang) =>
    pick(lang, {
      en: `${name} made the most profit: ${amount} rupees.`,
      hi: `Sabse zyada munafa ${name} se: ${amount} rupaye.`,
      ml: `Ettavum laabham ${name} : ${amount} rupa.`,
    }),
  profitNone: (lang: Lang) =>
    pick(lang, { en: "No sales to compare yet.", hi: "Tulna karne ke liye abhi bikri nahin.", ml: "Thulanam cheyyaan vilpana illa." }),
};
