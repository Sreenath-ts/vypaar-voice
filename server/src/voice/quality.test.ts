import { describe, expect, it } from "vitest";
import { estimateConfidence, isTooNoisy, speechConfidence } from "./quality.js";
import { bestStartGuesses } from "../session/commands.js";

describe("speech confidence", () => {
  it("scores empty and punctuation-only transcripts as zero (silence or noise)", () => {
    expect(estimateConfidence("", "ml")).toBe(0);
    expect(estimateConfidence(".", "ml")).toBe(0);
    expect(estimateConfidence("?!", "en")).toBe(0);
  });

  it("scores real words in the chosen script as confident", () => {
    expect(estimateConfidence("ഡൺ.", "ml")).toBeGreaterThanOrEqual(0.6);
    expect(estimateConfidence("sugar oru kilo", "en")).toBeGreaterThanOrEqual(0.6);
  });

  it("uses the service's language probability when it is returned", () => {
    expect(speechConfidence("sugar", "en", 0.3)).toBe(0.3);
  });

  it("flags anything below the threshold as too noisy", () => {
    expect(isTooNoisy(0.59)).toBe(true);
    expect(isTooNoisy(0.6)).toBe(false);
  });
});

describe("best guesses after repeated misheard speech", () => {
  it("offers the closest start phrases first, one per command", () => {
    const guesses = bestStartGuesses("Naya bil likho", 3);
    expect(guesses).toHaveLength(3);
    expect(guesses[0]!.text).toBe("Naya bill likho");
    expect(new Set(guesses.map((g) => g.text)).size).toBe(3);
  });

  it("returns a full set even with no text", () => {
    expect(bestStartGuesses("", 3)).toHaveLength(3);
  });
});

describe("digits are speech", () => {
  it("a spoken price or quantity is not called noise", () => {
    expect(isTooNoisy(estimateConfidence("100", "ml"))).toBe(false);
    expect(isTooNoisy(estimateConfidence("5", "en"))).toBe(false);
    expect(isTooNoisy(estimateConfidence("", "ml"))).toBe(true);
  });
});
