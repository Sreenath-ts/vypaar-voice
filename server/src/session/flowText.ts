import type { Lang } from "../voice/phrases.js";
import { formatQuantity, type BaseUnit } from "../data/units.js";

// Helper's wording for the command flows. Hindi and Malayalam lines are first drafts and need a
// native-speaker review before the pilot (see development/PHASE5.md). Numbers are always digits.

export function rupees(paise: number): string {
  const r = paise / 100;
  return Number.isInteger(r) ? String(r) : r.toFixed(2);
}

const pick = <T>(lang: Lang, v: { en: T; hi: T; ml: T }): T => v[lang];

// Unit names as spoken in each language. Malayalam and Hindi speech must not switch to English words.
const UNIT_WORDS: Record<BaseUnit, { en: string; hi: string; ml: string }> = {
  kg: { en: "kg", hi: "किलो", ml: "കിലോ" },
  litre: { en: "litre", hi: "लीटर", ml: "ലിറ്റർ" },
  piece: { en: "piece", hi: "पीस", ml: "പീസ്" },
  packet: { en: "packet", hi: "पैकेट", ml: "പാക്കറ്റ്" },
  box: { en: "box", hi: "बॉक्स", ml: "ബോക്സ്" },
};

/** "3 pieces" in English, "3 പീസ്" in Malayalam. The number is always digits. */
export function quantityText(value: number, unit: BaseUnit, lang: Lang): string {
  if (lang === "en") return formatQuantity(value, unit);
  const n = Number.isInteger(value) ? String(value) : String(Math.round(value * 1000) / 1000);
  return `${n} ${UNIT_WORDS[unit][lang]}`;
}

/** The unit's name alone, for "per kg" style lines. */
export function unitWord(unit: BaseUnit, lang: Lang): string {
  return UNIT_WORDS[unit][lang];
}

export const say = {
  addReadBack: (list: string, lang: Lang) =>
    pick(lang, {
      en: `${list}. Say OK to add, or cancel.`,
      hi: `${list}. OK bolein add karne ke liye, ya cancel.`,
      ml: `${list}. OK parayu add cheyyan, allenkil cancel.`,
    }),
  addWhichProduct: (lang: Lang) =>
    pick(lang, {
      en: "Which product? Say its name, how much, and the price.",
      hi: "Kaunsa product? Naam, matra aur daam batayein.",
      ml: "Ethu product? Peru, alavu, vila parayu.",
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
      en: `Bill ${total} rupees, discount ${discount}. Say OK to save, or cancel.`,
      hi: `Bill ${total} rupaye, discount ${discount}. OK bolein save karne ke liye, ya cancel.`,
      ml: `Bill ${total} rupa, discount ${discount}. OK parayu save cheyyan, allenkil cancel.`,
    }),
  billAskQty: (name: string, lang: Lang) =>
    pick(lang, {
      en: `How many ${name}?`,
      hi: `${name} kitna?`,
      ml: `${name} ethra?`,
    }),
  lowAfterSave: (list: string, lang: Lang) =>
    pick(lang, {
      en: `Stock is low now: ${list}. Please reorder.`,
      hi: `Stock kam ho gaya hai: ${list}. Mangwaane ka soch lijiye.`,
      ml: `Stock kuranju: ${list}. Vaangaan ormippikkuka.`,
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
    pick(lang, { en: `${text}. Say OK to save, or cancel.`, hi: `${text}. OK bolein save karne ke liye, ya cancel.`, ml: `${text}. OK parayu save cheyyan, allenkil cancel.` }),
  reminderAskTime: (lang: Lang) =>
    pick(lang, { en: "Which day and time?", hi: "Kaun se din aur samay par?", ml: "Ethu divasam, ethra manikku?" }),
  reminderAskTask: (lang: Lang) =>
    pick(lang, { en: "Remind you of what?", hi: "Kis cheez ke liye yaad dilaun?", ml: "Enthinu ormippikkanam?" }),
  reminderReadBack: (when: string, task: string, lang: Lang) =>
    pick(lang, {
      en: `${when}, ${task}. Say OK to save, or cancel.`,
      hi: `${when}, ${task}. OK bolein save karne ke liye, ya cancel.`,
      ml: `${when}, ${task}. OK parayu save cheyyan, allenkil cancel.`,
    }),
  reminderSpoken: (task: string, lang: Lang) =>
    pick(lang, { en: `Reminder: ${task}.`, hi: `Yaad dilana: ${task}.`, ml: `Ormippikkal: ${task}.` }),
  salesLabel: (key: string, lang: Lang, n?: number, custom?: string) => {
    if (key === "days") return pick(lang, { en: `Last ${n} days`, hi: `पिछले ${n} दिन`, ml: `കഴിഞ്ഞ ${n} ദിവസം` });
    if (key === "custom") return custom ?? "";
    const words: Record<string, { en: string; hi: string; ml: string }> = {
      today: { en: "Today", hi: "आज", ml: "ഇന്ന്" },
      yesterday: { en: "Yesterday", hi: "कल", ml: "ഇന്നലെ" },
      this_week: { en: "This week", hi: "इस हफ्ते", ml: "ഈ ആഴ്ച" },
      last_week: { en: "Last week", hi: "पिछले हफ्ते", ml: "കഴിഞ്ഞ ആഴ്ച" },
      two_weeks: { en: "Last two weeks", hi: "पिछले दो हफ्ते", ml: "കഴിഞ്ഞ രണ്ട് ആഴ്ച" },
      this_month: { en: "This month", hi: "इस महीने", ml: "ഈ മാസം" },
      last_month: { en: "Last month", hi: "पिछले महीने", ml: "കഴിഞ്ഞ മാസം" },
    };
    return words[key] ? pick(lang, words[key]) : key;
  },
  salesAsk: (lang: Lang) =>
    pick(lang, {
      en: "What do you want to check? Today's sales, yesterday, this week, last week, this month, a product's sales, or a date like 1/11 to 10/11.",
      hi: "Kya dekhna hai? Aaj ki sales, kal, is hafte, pichle hafte, is mahine, kisi product ki sales, ya 1/11 se 10/11 tak.",
      ml: "എന്തു അറിയണം? ഇന്നത്തെ സെയിൽസ്, ഇന്നലെ, ഈ ആഴ്ച, കഴിഞ്ഞ ആഴ്ച, ഈ മാസം, ഒരു സാധനത്തിന്റെ സെയിൽസ്, അല്ലെങ്കിൽ 1/11 മുതൽ 10/11 വരെ.",
    }),
  salesNotUnderstood: (lang: Lang) =>
    pick(lang, {
      en: "I did not find that. Say a period like today, yesterday, this week or last month, or a product name.",
      hi: "Yeh samajh nahin aaya. Aaj, kal, is hafte, pichle mahine, ya product ka naam bolein.",
      ml: "മനസ്സിലായില്ല. ഇന്ന്, ഇന്നലെ, ഈ ആഴ്ച, കഴിഞ്ഞ മാസം, അല്ലെങ്കിൽ സാധനത്തിന്റെ പേര് പറയൂ.",
    }),
  salesNoProduct: (lang: Lang) =>
    pick(lang, {
      en: "That product is not in your stock list.",
      hi: "Yeh product aapki stock list mein nahin hai.",
      ml: "ആ സാധനം സ്റ്റോക്ക് ലിസ്റ്റിൽ ഇല്ല.",
    }),
  salesEarlier: (lang: Lang) => pick(lang, { en: "Before", hi: "पहले", ml: "മുമ്പ്" }),
  topSales: (names: string, lang: Lang) =>
    pick(lang, { en: `Top: ${names}.`, hi: `सबसे ज़्यादा: ${names}।`, ml: `കൂടുതൽ വിറ്റത്: ${names}.` }),
  productSold: (name: string, label: string, qty: string, amount: string, lang: Lang) =>
    pick(lang, {
      en: `${label}, ${name}: ${qty} sold, ${amount} rupees.`,
      hi: `${label}, ${name}: ${qty} बिके, ${amount} रुपये।`,
      ml: `${label}, ${name}: ${qty} വിറ്റു, ${amount} രൂപ.`,
    }),
  productNone: (name: string, label: string, lang: Lang) =>
    pick(lang, {
      en: `${label}, ${name}: none sold.`,
      hi: `${label}, ${name}: koi bikri nahin।`,
      ml: `${label}, ${name}: വിറ്റിട്ടില്ല.`,
    }),
  salesSummary: (label: string, bills: number, amount: string, lang: Lang) =>
    pick(lang, {
      en: `${label}: ${bills} ${bills === 1 ? "bill" : "bills"}, ${amount} rupees.`,
      hi: `${label}: ${bills} बिल, ${amount} रुपये।`,
      ml: `${label}: ${bills} ബിൽ, ${amount} രൂപ.`,
    }),
  salesNone: (label: string, lang: Lang) =>
    pick(lang, { en: `${label}: no sales yet.`, hi: `${label}: अभी तक कोई बिक्री नहीं।`, ml: `${label}: ഇതുവരെ വിൽപ്പന ഇല്ല.` }),
  profitItem: (name: string, amount: string, lang: Lang) =>
    pick(lang, {
      en: `${name} made the most profit: ${amount} rupees.`,
      hi: `सबसे ज़्यादा मुनाफा ${name}: ${amount} रुपये।`,
      ml: `ഏറ്റവും കൂടുതൽ ലാഭം ${name}: ${amount} രൂപ.`,
    }),
  // Without a cost entered, profit is unknown: the answer is the most sold, not the most profit.
  mostSold: (name: string, amount: string, lang: Lang) =>
    pick(lang, {
      en: `${name} sold the most: ${amount} rupees.`,
      hi: `सबसे ज़्यादा बिका ${name}: ${amount} रुपये।`,
      ml: `ഏറ്റവും കൂടുതൽ വിറ്റത് ${name}: ${amount} രൂപ.`,
    }),
  mostSoldTitle: (lang: Lang) => pick(lang, { en: "Most sold", hi: "सबसे ज़्यादा बिका", ml: "ഏറ്റവും കൂടുതൽ വിറ്റത്" }),
  profitTitle: (lang: Lang) => pick(lang, { en: "Most profitable", hi: "सबसे ज़्यादा मुनाफा", ml: "ഏറ്റവും ലാഭം" }),
  profitLine: (name: string, amount: string, lang: Lang) =>
    pick(lang, { en: `${name}: Rs ${amount} profit`, hi: `${name}: ${amount} रुपये मुनाफा`, ml: `${name}: ${amount} രൂപ ലാഭം` }),
  soldLine: (name: string, amount: string, lang: Lang) =>
    pick(lang, { en: `${name}: Rs ${amount} in sales`, hi: `${name}: ${amount} रुपये की बिक्री`, ml: `${name}: ${amount} രൂപയുടെ വിൽപ്പന` }),
  salesLine: (name: string, qty: string, amount: string, lang: Lang) =>
    pick(lang, { en: `${name}: ${qty} sold, Rs ${amount}`, hi: `${name}: ${qty} बिके, ${amount} रुपये`, ml: `${name}: ${qty} വിറ്റു, ${amount} രൂപ` }),
  noSalesLine: (lang: Lang) => pick(lang, { en: "No sales", hi: "कोई बिक्री नहीं", ml: "വിൽപ്പന ഇല്ല" }),
  addQuantity: (name: string, lang: Lang) =>
    pick(lang, { en: `How much ${name} is in stock?`, hi: `${name} stock mein kitna hai?`, ml: `${name} stock ethra?` }),
  badPrice: (reason: string, name: string, lang: Lang) =>
    pick(lang, { en: `${reason} What is the price of ${name}?`, hi: `${reason} ${name} ka daam kya hai?`, ml: `${reason} ${name} vila ethra?` }),
  askUnit: (name: string, lang: Lang) =>
    pick(lang, {
      en: `${name}: in kg, litre, piece, packet or box?`,
      hi: `${name}: kg, litre, piece, packet ya box mein?`,
      ml: `${name}: kg, litre, piece, packet allenkil box-il?`,
    }),
  unitMismatch: (name: string, unit: string, lang: Lang) =>
    pick(lang, {
      en: `${name} is kept in ${unit}. Please say the amount in ${unit}.`,
      hi: `${name} ${unit} mein rakha hai. Matra ${unit} mein batayiye.`,
      ml: `${name} ${unit}-il aanu. Ennam ${unit}-il parayu.`,
    }),
  askStockUnit: (name: string, unit: string, lang: Lang) =>
    pick(lang, {
      en: `How much ${name} stock? Say the amount with its unit, in ${unit}.`,
      hi: `${name} ka stock kitna? Matra ${unit} mein batayiye.`,
      ml: `${name} stock ethra? ${unit}-il parayu.`,
    }),
  sameAsLast: (count: number, lang: Lang) =>
    pick(lang, {
      en: `Taking the ${count} items from your last bill.`,
      hi: `Pichle bill ke ${count} saamaan le rahe hain.`,
      ml: `Kazhinja bill-ile ${count} saadhanangal edukkunnu.`,
    }),
  noLastBill: (lang: Lang) =>
    pick(lang, { en: "There is no earlier bill to copy.", hi: "Nakal karne ke liye pichla bill nahin hai.", ml: "Pakarkkaan munpulla bill illa." }),
  overTotalRequired: (lang: Lang) =>
    pick(lang, { en: "Say the total in rupees.", hi: "Kul rupaye mein batayiye.", ml: "Mothham rupayil parayu." }),
  invLowTitle: (lang: Lang) => pick(lang, { en: "Low stock", hi: "Kam stock", ml: "Kuranja stock" }),
  invTodayTitle: (lang: Lang) => pick(lang, { en: "Added today", hi: "Aaj jode gaye", ml: "Innu cherthathu" }),
  invAllTitle: (lang: Lang) => pick(lang, { en: "In stock", hi: "Stock mein", ml: "Stock-il" }),
  // Names are part of the answer, so the shopkeeper hears which products, not only how many.
  invLowReply: (count: number, names: string, lang: Lang) =>
    pick(lang, {
      en: count === 0 ? "Nothing is running low." : `${count} products are running low: ${names}.`,
      hi: count === 0 ? "Koi cheez kam nahin hai." : `${count} cheezein kam ho rahi hain: ${names}.`,
      ml: count === 0 ? "Onnum kuranjittilla." : `${count} saadhanangal kuranju varunnu: ${names}.`,
    }),
  // The names are part of the answer: a count alone does not say which product it is.
  invTodayReply: (count: number, names: string, lang: Lang) =>
    pick(lang, {
      en: count === 0 ? "No products were added today." : `${count} products were added today: ${names}.`,
      hi: count === 0 ? "Aaj koi naya product nahin joda gaya." : `Aaj ${count} naye product jode gaye: ${names}.`,
      ml: count === 0 ? "Innu puthiya product onnum cherthittilla." : `Innu ${count} puthiya product cherthu: ${names}.`,
    }),
  invAllReply: (count: number, names: string, lang: Lang) =>
    pick(lang, {
      en: count === 0 ? "There are no products yet." : `You have ${count} products: ${names}.`,
      hi: count === 0 ? "Abhi koi product nahin hai." : `Aapke paas ${count} product hain: ${names}.`,
      ml: count === 0 ? "Product onnum ippol illa." : `Ningalkku ${count} product undu: ${names}.`,
    }),
  invNotFound: (name: string, lang: Lang) =>
    pick(lang, { en: `${name} is not in your stock list.`, hi: `${name} stock list mein nahin hai.`, ml: `${name} stock list-il illa.` }),
  invProductLine: (name: string, stock: string, price: string, lang: Lang) =>
    pick(lang, {
      en: `${name}: ${stock} in stock, Rs ${price}`,
      hi: `${name}: ${stock} stock mein, ${price} rupaye`,
      ml: `${name}: ${stock} stock-il, ${price} രൂപ`,
    }),
  invAsk: (lang: Lang) =>
    pick(lang, {
      en: "What would you like to check? The whole list, what is running low, what was added today, or a product's stock or price.",
      hi: "Kya dekhna hai? Poori list, kya kam hai, aaj kya joda gaya, ya kisi product ka stock ya daam.",
      ml: "Enthu ariyanam? Muzhuvan list, kuranjathu, innu cherthathu, allenkil oru product-inte stock allenkil vila.",
    }),
  invNames: (count: number, names: string, lang: Lang) =>
    pick(lang, {
      en: `${count} ${count === 1 ? "product" : "products"}: ${names}.`,
      hi: `${count} product: ${names}.`,
      ml: `${count} ${count === 1 ? "ulpannam" : "ulpannangal"}: ${names}.`,
    }),
  invNotInList: (lang: Lang) =>
    pick(lang, {
      en: "That is not in your stock list.",
      hi: "Yeh aapki stock list mein nahin hai.",
      ml: "ആ സാധനം സ്റ്റോക്ക് ലിസ്റ്റിൽ ഇല്ല.",
    }),
  invNotUnderstood: (lang: Lang) =>
    pick(lang, {
      en: "I did not find that. Say a product name, the whole list, what is low, or what was added today.",
      hi: "Yeh samajh nahin aaya. Product ka naam, poori list, kam kya hai, ya aaj kya joda, kahiye.",
      ml: "Manassilayilla. Oru product-inte peru, muzhuvan list, kuranjathu, allenkil innu cherthathu parayu.",
    }),
  addCount: (count: number, lang: Lang) =>
    pick(lang, {
      en: `${count} ${count === 1 ? "product" : "products"}`,
      hi: `${count} product`,
      ml: `${count} ${count === 1 ? "ulpannam" : "ulpannangal"}`,
    }),
  addItemLine: (name: string, qty: string, price: string, lang: Lang) =>
    pick(lang, {
      en: `${name} ${qty} at ${price} rupees each`,
      hi: `${name} ${qty}, ${price} rupaye prati`,
      ml: `${name} ${qty}, ഒന്നിന് ${price} രൂപ`,
    }),
  invPriceReply: (name: string, price: string, stock: string, lang: Lang) =>
    pick(lang, {
      en: `${name} is Rs ${price}. Stock: ${stock}.`,
      hi: `${name} ka daam ${price} rupaye hai. Stock ${stock} hai.`,
      ml: `${name}, vila ${price} രൂപ. Stock ${stock}-il undu.`,
    }),
  invStockReply: (name: string, stock: string, lang: Lang) =>
    pick(lang, {
      en: `${name}: ${stock} in stock.`,
      hi: `${name}: ${stock} stock mein hai.`,
      ml: `${name}: ${stock} stock-il undu.`,
    }),
  profitNone: (lang: Lang) =>
    pick(lang, { en: "No sales to compare yet.", hi: "Tulna karne ke liye abhi bikri nahin.", ml: "Thulanam cheyyaan vilpana illa." }),
};
