# Phase 1 — Data model and seed

Status: **complete** (built and verified). Phase 2 is next.

## Decisions taken (defaults, confirm or change)
- **Money in paise (integer).** 40 rupees = 4000. No floating-point money.
- **Quantities are Decimal(12,3)** so "1.5 kg" works.
- **Stock cannot go below zero in the database.** A sale that asks for more than is in stock fails the whole transaction. The low-stock question ("Only 2 left... Continue?") is asked by the session layer in Phase 5, before the bill is confirmed.
- **Discount is derived.** A total override records `discount = subtotal - total`. A total above the subtotal is refused.
- **Prices come from the catalogue** when a bill is confirmed, never from the client.
- **Unit is free text** (kg, packet, piece, litre, box) for now.
- **Cost is optional** (`costPaise` nullable).
- **Multi-shop ready:** every product, bill, movement and reminder belongs to a `userId`.

## What was built
- Prisma models: `User`, `Product`, `Bill`, `BillItem`, `StockMovement`, `Reminder`, `SessionLog` (with `embedding vector(768)`). Migration `phase1_data_model`.
- `server/src/data/matching.ts`: normalise text, Levenshtein similarity, product matching that returns `match`, `candidates` (for "Milma milk or Milma curd?") or `none` (for "Not in stock list").
- `server/src/data/billing.ts`: `confirmBill()` in one transaction. Prices lines from the catalogue, decrements stock with a guarded `WHERE stock >= qty`, writes Bill, BillItems and StockMovements. Rolls back on any failure.
- `server/src/data/inventory.ts`: `addProducts()` and `updateProduct()` (price and stock set, with movements recorded).
- `server/prisma/seed.ts` and `seed-data.ts`: 15 products with Hindi, Malayalam and English aliases. Idempotent. Milma Milk and Dairy Milk prices match the spec (28 and 20 rupees); Dairy Milk stock is 2 so the low-stock example works.
- Thresholds added to config: `productMatch` 0.75 and `productCandidate` 0.6.

## Verified
- `npm run db:seed -w server` seeds the demo shop (15 products).
- `npm test`: 12 tests pass (10 in `data.test.ts`, 2 in `app.test.ts`).
  - Fuzzy matching: alias match, typo match, exact alias preference, candidates, no match.
  - Billing: stock reduces; total override saves with discount; a failed line rolls back everything, including stock already reduced for an earlier line.
- Typecheck and lint pass.

## Notes
- The billing tests use the real database, so Docker Postgres must be running (`npm run db:up`).
- Seed aliases were written by me and should be reviewed by a native speaker before the pilot.
- The spec's "Milma milk or Milma curd" ambiguity relies on the match thresholds. They are a starting point and need tuning with real speech in Phase 3 and 8.
