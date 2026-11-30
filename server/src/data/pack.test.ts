import { describe, expect, it } from "vitest";
import { toCountUnits } from "./units.js";
import { readPack } from "../session/slots.js";

// A 1 litre bottle of Sunflower Oil: stock counted in pieces, each piece holds 1 litre.
const oil = { unit: "piece" as const, measureUnit: "litre" as const, packSize: 1 };
// A 500 ml bottle counted in pieces: each piece holds half a litre.
const halfLitre = { unit: "piece" as const, measureUnit: "litre" as const, packSize: 0.5 };
// A plain product (no pack): counted in the same unit it is sold by.
const biscuit = { unit: "packet" as const, measureUnit: "packet" as const, packSize: 1 };

describe("toCountUnits (counting unit and pack size)", () => {
  it("takes a quantity said in pieces as it is", () => {
    expect(toCountUnits(5, "piece", oil)).toBe(5);
  });

  it("turns litres into pieces using the pack size", () => {
    expect(toCountUnits(2, "litre", oil)).toBe(2);
    expect(toCountUnits(2, "litre", halfLitre)).toBe(4);
  });

  it("refuses a unit that does not fit the product", () => {
    expect(toCountUnits(2, "kg", oil)).toBeNull();
  });

  it("keeps plain products exactly as before", () => {
    expect(toCountUnits(3, "packet", biscuit)).toBe(3);
    expect(toCountUnits(3, "piece", biscuit)).toBeNull();
  });
});

describe("readPack ('1 litre, 5 piece')", () => {
  it("reads the count and the measure of one sentence", () => {
    expect(readPack("സൺഫ്ലവർ ഓയിൽ 1 ലിറ്റർ 5 പീസ്")).toEqual({
      count: { quantity: 5, unit: "piece" },
      measure: { unit: "litre", size: 1 },
    });
  });

  it("reads a 500 ml pack as half a litre", () => {
    const pack = readPack("sunflower oil 500 ml 4 piece");
    expect(pack?.measure).toEqual({ unit: "litre", size: 0.5 });
    expect(pack?.count).toEqual({ quantity: 4, unit: "piece" });
  });

  it("finds nothing when there is only one kind of unit", () => {
    expect(readPack("biscuit 3 packets")).toBeNull();
    expect(readPack("oil 1 litre")).toBeNull();
  });
});
