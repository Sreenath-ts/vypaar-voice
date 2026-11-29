import { describe, expect, it, vi } from "vitest";

const replies = vi.hoisted(() => ({ next: "" }));
vi.mock("../voice/chat.js", () => ({
  chatCompletion: vi.fn(async () => replies.next),
}));

const { resolveProduct } = await import("./llm.js");
const SHOP = ["Coconut Oil", "Sugar", "Rice"];

describe("product resolver (accent fallback)", () => {
  it("accepts a product that is in the shop's list", async () => {
    replies.next = '{"product": "Coconut Oil"}';
    expect(await resolveProduct("nariyal tel", SHOP)).toBe("Coconut Oil");
  });

  it("refuses a name that is not in the shop's list", async () => {
    replies.next = '{"product": "Helicopter Fuel"}';
    expect(await resolveProduct("helicopter fuel", SHOP)).toBeNull();
  });

  it("returns null when the model says no product fits", async () => {
    replies.next = '{"product": null}';
    expect(await resolveProduct("petrol", SHOP)).toBeNull();
  });
});
