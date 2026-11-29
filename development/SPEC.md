# VyaparVoice — Product Spec (latest)

Source of truth for the build. Changes from the earlier spec are listed at the bottom.

Build a working mobile-first web app called VyaparVoice: an always-ready voice assistant named Helper that runs inventory, billing, sales reports and reminders for small Indian shopkeepers.

## USERS
Elderly shopkeepers, retirees and women entrepreneurs running kirana shops; they speak easily but avoid typing. Languages: Hindi, Malayalam and English, spoken with regional accents and often mixed in one sentence ("sugar oru kilo, biscuit moonu packet"). Shops are noisy.

## TECH
React, TypeScript, Tailwind frontend; Node.js, Express, TypeScript backend; PostgreSQL with Prisma and pgvector. Wake word: openWakeWord in the browser via onnxruntime-web, with a custom helper.onnx model from the openWakeWord training notebook, threshold 0.6. Wake phrase: "Hello Helper". Sarvam Saaras v4 for speech to text, sarvam-30b for understanding, Bulbul v3 for speech. Embeddings: multilingual-e5-base. Keys, model names and thresholds live in config.

## LOGIN AND SETUP
Phone number and 4-digit PIN. First login: pick Hindi, Malayalam or English; Helper then speaks the five commands in it.

## HOME SCREEN
Cyberpunk style: dark, neon cyan and magenta. Centre: an Alexa-like glowing orb that pulses listening, spins thinking, ripples speaking. Bottom: last 3 activities as neon cards. Hint: Say "Hello Helper". Tapping the orb also wakes it.

## HOW A SESSION WORKS
1. Wake: "Hello Helper". It chimes: "Yes?" While a session is open, the wake word is ignored.
2. A start command opens a session. Only one runs at a time; another start command mid-session gets "Shall I finish this one first?"
3. Inside a session the user talks over many turns; Helper listens 8 seconds between turns without the wake word.
4. Every session ends with complete or abort, after a read-back.

Start commands (fuzzy matched, language model fallback):
- Add product: "Let's add new product" / "Naya product jodo" / "Puthiya product cherkkam"
- Update product: "Let's update a product" / "Product update karo" / "Product maattam"
- Billing: "New bill, take note" / "Naya bill likho" / "Puthiya bill edukku"
- Sales report: "Let's check sales" / "Sales dikhao" / "Sales nokkam"
- Reminder: "Remind me" / "Yaad dilana" / "Ormippikku"

Complete words: done, save, ho gaya, sheri. Abort words: cancel, rehne do, venda.

## COMMAND FLOWS
1. Add product. User: "Tomato 1 kg 40 rupees, sugar 1 kilo, Dairy Milk 10 piece 20 each." Helper extracts name, quantity, unit and price, asking for gaps singly: "Sugar price?" User: "Nalpathu." Helper: "Three products: tomato 40, sugar 40, Dairy Milk 10 pieces at 20. Add or cancel?" "Add" saves them to inventory.
2. Update product. User: "Tomato price 35, stock 10 kilo." Helper: "Tomato: price 40 to 35, stock 1 to 10 kilo. Save?"
3. Billing. User: "Sugar 1 kg, biscuit 3 packet, Milma 2 packet, Dairy Milk 2 piece." Helper reads each item with catalogue price (sugar 40, biscuit 10, Milma 28, Dairy Milk 20): "Total 166 rupees." Questions stay in the session: "3 biscuit ethra?" gets "30 rupees." The user may override the total: "Make it 160." Helper: "Bill 160, discount 6. Confirm?" Confirm saves the sale and reduces stock in one database transaction.
4. Sales report. Follow-ups: "Today's sale", "Last two weeks", "This month", "Most profitable item". Answers are spoken briefly and shown as cards. After 6 seconds of silence Helper asks "Are we done?"; yes or silence ends it.
5. Reminder. User: "Remind me to add oil stock." Helper: "Which day and time?" User: "Tomorrow 10 am." Helper: "Tomorrow 10 AM, oil stock. Save?" When due, Helper speaks it and shows a notification, or speaks it at next app open.

## MEMORY AND CONTEXT
Session context: all turns, pending items and open questions are kept until complete or abort, so "change sugar to 2 kilo" or "remove the last one" works.

Long-term memory: each finished session is summarised, embedded and stored. Before each reply, Helper retrieves the 5 most similar past sessions plus the catalogue. So it handles "same as yesterday's bill", reuses last prices, and learns names: once the user confirms "velichenna" is coconut oil, that alias is saved.

## WHEN THINGS GO WRONG
- Noise: confidence below 0.6 gets "Too noisy, please say it again." After two failures, show best guesses as tap cards.
- Accent: never reject; match through aliases, transliterations and embeddings.
- Mixed language: accept any mix; reply in the chosen language.
- Uncertain item: "Milma milk or Milma curd?"
- Unknown product: "Not in stock list. Add it first?"
- Missing detail: ask for that field only.
- Low stock: "Only 2 left of Dairy Milk. Continue?"
- False wake: no command in 5 seconds returns to idle.
- Network or AI failure: "Sorry, not saved." Never claim unconfirmed success.

## DATA
User, Product (name, aliases, unit, price, cost, stock), Bill, BillItem, StockMovement, Reminder, SessionLog (summary, embedding). Seed 15 products with aliases.

## DONE WHEN
In all three languages: the wake word works, all five flows complete and abort, a total override saves, a reminder fires, and Helper recalls an earlier session.

---

## Latest change (supersedes the "Hello Helper" wording below)
- Wake phrase is **"Hey Jarvis"**, using the pretrained `hey_jarvis.onnx` as a development stand-in (threshold 0.6). It is replaced later by a custom wake word. See [PROMPT.txt](PROMPT.txt), which is the current full spec.

## Changes from the earlier spec
- Wake phrase is now **"Hello Helper"** (was "Hey Helper"), using **openWakeWord + onnxruntime-web** instead of Picovoice Porcupine.
- Custom model `helper.onnx` from the openWakeWord training notebook, threshold 0.6. No pretrained stand-in (hey_jarvis removed).
- While a session is open, the wake word is ignored.
- Sales answers are "spoken briefly" (was: under 20 words).
- Reminder read-back wording shortened to "Tomorrow 10 AM, oil stock. Save?"
- Shopkeeper-facing wording: "Elderly shopkeepers ... avoid typing" (was "comfortable speaking but not typing").
