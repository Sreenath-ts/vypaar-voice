import { describe, expect, it } from "vitest";
import { convertToBase, formatINR, formatQuantity, priceToPaise, unitAlias } from "./units.js";

describe("metric units", () => {
  it("converts grams and millilitres to the base unit", () => {
    expect(convertToBase(500, "g", "kg")).toBe(0.5);
    expect(convertToBase(250, "ml", "litre")).toBe(0.25);
    expect(convertToBase(2, "kilo", "kg")).toBe(2);
  });

  it("refuses a unit that does not match the product", () => {
    expect(convertToBase(3, "packet", "kg")).toBeNull();
    expect(convertToBase(3, "stones", "kg")).toBeNull();
  });

  it("knows Hindi and Malayalam unit words", () => {
    expect(unitAlias("किलो")?.base).toBe("kg");
    expect(unitAlias("പാക്കറ്റ്")?.base).toBe("packet");
    expect(unitAlias("लीटर")?.base).toBe("litre");
  });

  it("formats quantities with the right plural", () => {
    expect(formatQuantity(1, "piece")).toBe("1 piece");
    expect(formatQuantity(3, "piece")).toBe("3 pieces");
    expect(formatQuantity(2, "kg")).toBe("2 kg");
    expect(formatQuantity(2.5, "litre")).toBe("2.5 litres");
  });
});

describe("Indian rupees", () => {
  it("groups digits the Indian way", () => {
    expect(formatINR(16600)).toBe("166");
    expect(formatINR(16600000)).toBe("1,66,000");
    expect(formatINR(123456700)).toBe("12,34,567");
    expect(formatINR(12550)).toBe("125.50");
  });

  it("accepts a sensible price and refuses nonsense", () => {
    expect(priceToPaise(30)).toEqual({ ok: true, paise: 3000 });
    expect(priceToPaise(12.5)).toEqual({ ok: true, paise: 1250 });
    expect(priceToPaise(0).ok).toBe(false);
    expect(priceToPaise(-5).ok).toBe(false);
    expect(priceToPaise(1.234).ok).toBe(false);
    expect(priceToPaise(500000).ok).toBe(false);
  });
});
