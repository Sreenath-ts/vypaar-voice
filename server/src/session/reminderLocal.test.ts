import { describe, expect, it } from "vitest";
import { dueFromWords, taskFromWords } from "./reminderLocal.js";

// 2026-11-30 10:00 IST = 04:30 UTC
const NOW = new Date("2026-11-30T04:30:00.000Z");

describe("reminder fallback reader", () => {
  it("reads 'tomorrow at 10 am' as the next day at 10:00 IST", () => {
    expect(dueFromWords("Tomorrow at 10 am to buy biscuits", NOW)).toBe("2026-12-01T04:30:00.000Z");
  });
  it("reads 'in 2 hours' from now", () => {
    expect(dueFromWords("in 2 hours to call the supplier", NOW)).toBe("2026-11-30T06:30:00.000Z");
  });
  it("reads Malayalam 'നാളെ 10 മണിക്ക്' as tomorrow 10:00 IST", () => {
    expect(dueFromWords("നാളെ 10 മണിക്ക് ബിസ്ക്കറ്റ് വാങ്ങാം", NOW)).toBe("2026-12-01T04:30:00.000Z");
  });
  it("reads '4:30 pm' today when it is still ahead", () => {
    expect(dueFromWords("today 4:30 pm buy oil", NOW)).toBe("2026-11-30T11:00:00.000Z");
  });
  it("returns null when there is no time", () => {
    expect(dueFromWords("buy biscuits", NOW)).toBeNull();
    expect(dueFromWords("tomorrow", NOW)).toBeNull();
  });
  it("reads the task without the time and command words", () => {
    expect(taskFromWords("Remind me tomorrow at 10 am to buy biscuits")).toBe("buy biscuits");
    expect(taskFromWords("in 2 hours to call the supplier")).toBe("call the supplier");
    expect(taskFromWords("നാളെ 10 മണിക്ക് ബിസ്ക്കറ്റ് വാങ്ങാം")).toBe("ബിസ്ക്കറ്റ് വാങ്ങാം");
    expect(taskFromWords("നാളെ 10 മണിക്ക്")).toBeNull();
  });
});

describe("Malayalam am and pm", () => {
  it("reads 'ഇന്ന് 5:25 പി.എമ്മിന്' as 5:25 pm today", () => {
    expect(dueFromWords("ഇന്ന് 5:25 പി.എമ്മിന് തക്കാളി വാങ്ങും", NOW)).toBe("2026-11-30T11:55:00.000Z");
  });
});
