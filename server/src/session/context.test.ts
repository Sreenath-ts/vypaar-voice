import { describe, expect, it } from "vitest";
import { contextFor, withContext } from "./context.js";

describe("command context", () => {
  it("is empty when the command has no earlier turns", () => {
    expect(contextFor([])).toBe("");
    expect(contextFor(undefined)).toBe("");
    expect(withContext("ഏതാണ്?", "")).toBe("ഏതാണ്?");
  });

  it("keeps the last six turns, oldest first, labelled by speaker", () => {
    const history = Array.from({ length: 8 }, (_, i) => ({ role: i % 2 === 0 ? ("user" as const) : ("helper" as const), text: `t${i}` }));
    const ctx = contextFor(history);
    expect(ctx.split("\n")).toHaveLength(6);
    expect(ctx.startsWith("Shopkeeper: t2")).toBe(true);
    expect(ctx.endsWith("Helper: t7")).toBe(true);
  });

  it("puts the earlier conversation in front of the words to read now", () => {
    const wrapped = withContext("ഏതാണ്?", "Shopkeeper: Innu 1 product cherthu\nHelper: Biscuit");
    expect(wrapped).toContain("Shopkeeper: Innu 1 product cherthu");
    expect(wrapped).toContain("The shopkeeper now says: ഏതാണ്?");
  });
});
