import { afterEach, describe, expect, it, vi } from "vitest";

const { extractJson, understand, UnderstandingSchema } = await import("./understand.js");

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("understanding output parsing", () => {
  it("reads JSON wrapped in a code fence", () => {
    const text = '```json\n{"intent":"BILLING","items":[]}\n```';
    expect(extractJson(text)).toEqual({ intent: "BILLING", items: [] });
  });

  it("fails when there is no JSON", () => {
    expect(() => extractJson("sorry, I cannot")).toThrow();
  });

  it("accepts a valid billing result", () => {
    const parsed = UnderstandingSchema.parse({
      intent: "BILLING",
      items: [{ name: "sugar", quantity: 1, unit: "kg" }],
    });
    expect(parsed.items[0]?.name).toBe("sugar");
  });

  it("rejects an intent outside the allowed list", () => {
    expect(() => UnderstandingSchema.parse({ intent: "DELETE_SHOP", items: [] })).toThrow();
  });
});

describe("understand()", () => {
  it("calls the chat endpoint and returns the parsed intent", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          choices: [{ message: { content: '{"intent":"BILLING","items":[{"name":"sugar","quantity":1,"unit":"kg"}]}' } }],
        }),
        { status: 200 },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await understand("sugar oru kilo", "ml");
    expect(result.intent).toBe("BILLING");
    expect(result.items).toHaveLength(1);

    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(String(init.body));
    expect(body.model).toBe("sarvam-105b");
    expect(body.reasoning_effort).toBe("low");
  });

  it("throws when the service returns an error status", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("no", { status: 500 })));
    await expect(understand("hello")).rejects.toThrow(/500/);
  });
});
