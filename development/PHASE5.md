# Phase 5 — The five command flows

Status: **built and tested**. 68 server tests pass (6 of them are the five flows end to end). Typecheck, lint and build pass. Live checks with the Sarvam model ran for billing, update and reminder. The flows have **not yet been run through the microphone**. Phase 6 (error handling) is next.

## What each flow does
1. **Add product** (`flows.ts`, `addFlow`): understands the items, asks for each missing price one at a time, reads back, and saves on "add" (or done, yes, ho gaya). A product that already exists is skipped with a message. "Remove the last one" works. A reply that names a different product while a price is being asked is treated as new items, not as the price.
2. **Update product** (`updateFlow`): reads the product name, new price and new stock, then reads back ("Tomato: price 40 to 35, stock 15 to 10 kg. Save?"). If two products could match, Helper asks "X or Y?" first.
3. **Billing** (`billingFlow`): reads each item and prices it from the catalogue. Answers "3 biscuit ethra?" with the price without changing the bill. "Make it 160" overrides the total; the difference is recorded as the discount. Confirm saves the bill and reduces stock in one transaction (`confirmBill`).
   - If stock would go negative, the line is refused: "Only 2 left of X. I cannot bill 3."
   - If stock is at or below the product's low-stock threshold (default 3), Helper asks "Only 0 left of Dairy Milk. Continue?" before adding the line.
   - An unknown product asks "Not in stock list. Add it first?"; two close matches ask "X or Y?".
4. **Sales report** (`salesFlow`, read-only): today, last two weeks, this month, or most profitable item. Periods use India time. Replies are short and come with a card listing the top products. Profit uses cost price where it is entered; otherwise it uses sales and the card says so.
5. **Reminder** (`reminderFlow`): reads the task and the time ("Tomorrow 10 AM, add oil stock. Save?"). Due reminders are returned once by `GET /api/reminders/due` and spoken on app open and every 30 seconds while Helper is idle.

Words in the start phrase are not lost: "Remind me to add oil stock" passes "to add oil stock" straight to the flow.

## How the engine changed
- `FlowOutput` now carries an optional `card` and an `askingConfirm` flag. When a read-back is shown, the engine waits for a confirm word.
- Each flow has its own confirm words (add product: "add", "ആഡ്", "जोड़ो"). They count only after a read-back, so "add sugar" in the middle of a bill does nothing.
- A flow's commit must succeed before the reply says "Done". Add product refuses to save an item with no price, so "done" too early says "Sorry, not saved."
- Billing with no lines, and reminders and updates with nothing pending, close quietly.

## Found and fixed while testing
1. **A price answer was read from the wrong sentence.** "Onion 2 kg" was taken as the price for sugar, because the 2 was the first number. A reply that names a different product is now treated as new items.
2. **Product names came out lowercase** ("sugar"). They are now title-cased when added.
3. **Cleanup in tests failed** because bills and stock movements block deleting products. Tests now delete in order.
4. **Flow state could be missing fields** on the first turn, which crashed read-backs and commits. All state access is now defensive.

## Decisions (defaults, confirm or change)
- **Low-stock threshold** is 3 units per product (the column exists; it is not yet editable in the app).
- **Insufficient stock blocks the line.** "Continue" accepts a low-stock line, but it cannot sell more than is in stock.
- **Discount is the difference** between the subtotal and the override (a total above the subtotal is refused).
- **Reminders are delivered by speech and an in-app line only.** Browser or phone notifications are not built yet; the spec allowed speaking at the next open.
- **Profit without cost** is shown as sales, labelled as such.
- **Hindi and Malayalam wording is a first draft** (`flowText.ts`) and needs native-speaker review.

## Verified
- **68 server tests pass**, including the five flows: add product with a missing price, update with a read-back, billing with a low-stock prompt, price answer, total override and a stock check, the sales report and its profit mode, and a reminder that is delivered once.
- **Live with the Sarvam model** (demo shop, all sessions cancelled so no data changed):
  - billing "Sugar 1 kg, biscuit 3 packet, Milma 2 packet" → "Mothham 126 rupa." (40 + 30 + 56);
  - "3 biscuit ethra?" → "30 rupa.";
  - update "Tomato price 35, stock 10 kilo" → "Tomato: price 40 to 35, stock 15 to 10 kg. Save?";
  - reminder "tomorrow 10 am" → "Tomorrow 10 AM, add oil stock. Save?".
- Typecheck, lint and build pass.

## Known gaps and risks
- **Not yet tested through the microphone.** Numbers and short words are the weak spot, as Phase 4 showed.
- **Duplicate detection uses fuzzy matching.** A new product whose name is close to an existing one (for example "Milma Curd" against "Milma Milk") may be refused as already in stock. Tune the thresholds in Phase 6.
- **Sales card lists only the top five products**, and the period is the one asked for at the time.
- **The low-stock threshold** is fixed at 3 for every product in the app.
- **Reminder time** is parsed by the model. "Tomorrow 10 am" worked live; other phrasings need checking.
