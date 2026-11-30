import { describe, expect, it } from "vitest";
import { matchStartFuzzy } from "./commands.js";
import { readSlots } from "./slots.js";

describe("Malayalam start phrases", () => {
  it("opens a new bill from 'puthiya bill edukku' and its Malayalam forms", () => {
    expect(matchStartFuzzy("Puthiya bill edukku")?.command).toBe("BILLING");
    expect(matchStartFuzzy("പുതിയ ബിൽ എടുക്കൂ")?.command).toBe("BILLING");
  });
});

describe("readSlots (add product, in one sentence)", () => {
  it("reads the unit and quantity from the answer to a unit question", () => {
    const s = readSlots("piece, 3 piece");
    expect(s.unit?.base).toBe("piece");
    expect(s.quantity).toBe(3);
    expect(s.price).toBeUndefined();
  });

  it("reads 'for one' as a per-unit price, not as a quantity of one", () => {
    const s = readSlots("biscuit 3, 40 RS for one");
    expect(s.quantity).toBe(3);
    expect(s.price).toBe(40);
    expect(s.basis).toBe("each");
    expect(s.unit).toBeUndefined();
  });

  it("reads 'price is 50' as the price, and '3 piece' as the quantity", () => {
    const price = readSlots("biscuit price is 50");
    expect(price.price).toBe(50);
    expect(price.quantity).toBeUndefined();
    const qty = readSlots("3 piece");
    expect(qty.quantity).toBe(3);
    expect(qty.unit?.base).toBe("piece");
  });

  it("reads a full sentence with a unit, a price and 'each'", () => {
    const s = readSlots("biscuit 3 piece, 50 rs each");
    expect(s.quantity).toBe(3);
    expect(s.unit?.base).toBe("piece");
    expect(s.price).toBe(50);
    expect(s.basis).toBe("each");
  });

  it("reads the Malayalam 'munnu' (three) as 3", () => {
    const s = readSlots("munnu piece");
    expect(s.quantity).toBe(3);
    expect(s.unit?.base).toBe("piece");
  });

  it("converts grams to kg in the same sentence", () => {
    const s = readSlots("sugar 500 g");
    expect(s.unit?.base).toBe("kg");
    expect(s.quantity).toBe(0.5);
  });

  it("marks a whole-amount price as a total", () => {
    const s = readSlots("3 piece, total 150");
    expect(s.basis).toBe("total");
    expect(s.price).toBe(150);
  });

  it("reads the real Malayalam sentences from the test sessions", () => {
    const priced = readSlots("ബിസ്ക്കറ്റ് 3, ഒന്നിന് 50 രൂപ.");
    expect(priced.quantity).toBe(3);
    expect(priced.price).toBe(50);
    expect(priced.basis).toBe("each");
    const unit = readSlots("പീസ്, മുണ്ട് പീസ്.");
    expect(unit.unit?.base).toBe("piece");
    expect(unit.quantity).toBe(3);
    const answer = readSlots("പീസ്.");
    expect(answer.unit?.base).toBe("piece");
  });

  it("finds nothing in a reply that has no numbers or units", () => {
    const s = readSlots("hmm kya");
    expect(s.quantity).toBeUndefined();
    expect(s.unit).toBeUndefined();
    expect(s.price).toBeUndefined();
  });
});
