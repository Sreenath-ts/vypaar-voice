// The acceptance sentences for each language. Roman forms drive the text scenarios;
// native-script forms are what the speech test speaks and then scores.
// Written by the build team, not reviewed by native speakers: treat a failure as a lead, not a verdict.

export type Lang = "en" | "hi" | "ml";

export type Pack = {
  lang: Lang;
  phone: string;
  /** The five start phrases, in command order: add, update, billing, sales, reminder. */
  starts: { ADD_PRODUCT: string; UPDATE_PRODUCT: string; BILLING: string; SALES_REPORT: string; REMINDER: string };
  /** Words that finish a session (save) and that cancel it. */
  complete: string;
  abort: string;
  /** Scenario sentences (Roman). */
  addItems: string; // new products with prices
  addCancelItems: string;
  update: string; // price and stock change
  billItems: string; // items for a bill
  override: string; // total override with the new total
  sales: string; // "today" sales question
  reminderTask: string; // reminder text after the start phrase
  reminderTime: string; // when
  /** Native-script sentences for the speech test. */
  native: { start: string; items: string; complete: string; abort: string };
  /** Words the reminder should mention, to check the spoken reminder. */
  reminderWord: string;
};

export const PACKS: Pack[] = [
  {
    lang: "en",
    phone: "9111000100",
    starts: {
      ADD_PRODUCT: "Let's add new product",
      UPDATE_PRODUCT: "Let's update a product",
      BILLING: "New bill, take note",
      SALES_REPORT: "Let's check sales",
      REMINDER: "Remind me",
    },
    complete: "done",
    abort: "cancel",
    addItems: "Onion 2 kg 30 rupees", // 30 rupees = 3000 paise
    addCancelItems: "Carrot 1 kg 25 rupees",
    update: "Tomato price 35, stock 10 kilo",
    billItems: "Sugar 1 kg, biscuit 3 packet",
    override: "Make it 60", // items total 70, so the override is a lower total
    sales: "Today's sale",
    reminderTask: "to add oil stock",
    reminderTime: "tomorrow 10 am",
    native: {
      start: "New bill, take note",
      items: "sugar one kilo, biscuit three packets",
      complete: "done",
      abort: "cancel",
    },
    reminderWord: "oil stock",
  },
  {
    lang: "hi",
    phone: "9111000101",
    starts: {
      ADD_PRODUCT: "Naya product jodo",
      UPDATE_PRODUCT: "Product update karo",
      BILLING: "Naya bill likho",
      SALES_REPORT: "Sales dikhao",
      REMINDER: "Yaad dilana",
    },
    complete: "ho gaya",
    abort: "rehne do",
    addItems: "pyaaz do kilo, tees rupaye", // 30 rupees (pachees would be 25)
    addCancelItems: "gajar ek kilo, pachchis rupaye",
    update: "tamatar ka daam paintees, stock das kilo",
    billItems: "chini ek kilo, biscuit teen packet",
    override: "saath kar do",
    sales: "aaj ki bikri",
    reminderTask: "oil stock",
    reminderTime: "kal subah das baje",
    native: {
      start: "नया बिल लिखो",
      items: "चीनी एक किलो, बिस्कुट तीन पैकेट",
      complete: "हो गया",
      abort: "रहने दो",
    },
    reminderWord: "oil",
  },
  {
    lang: "ml",
    phone: "9111000102",
    starts: {
      ADD_PRODUCT: "Puthiya product cherkkam",
      UPDATE_PRODUCT: "Product maattam",
      BILLING: "Puthiya bill edukku",
      SALES_REPORT: "Sales nokkam",
      REMINDER: "Ormippikku",
    },
    complete: "sheri",
    abort: "venda",
    addItems: "ulli randu kilo, muppathu rupa",
    addCancelItems: "carrot oru kilo, irupathu anju rupa",
    update: "tomato vila muppathu anju, stock pathu kilo",
    billItems: "sugar oru kilo, biscuit moonu packet",
    override: "arubathu aakkuka",
    sales: "innathe vilpana",
    reminderTask: "oil stock",
    reminderTime: "naale raavile pathu manikku",
    native: {
      start: "പുതിയ ബിൽ എഴുതൂ",
      items: "ഷുഗർ ഒരു കിലോ, ബിസ്കറ്റ് മൂന്ന് പാക്കറ്റ്",
      complete: "ശരി",
      abort: "വേണ്ട",
    },
    reminderWord: "oil",
  },
];
