// Tests for the pattern max-beat lookup table

import { describe, it, expect } from "vitest";
import { getMaxBeat, getSectionSize, DEFAULT_MAX_BEAT } from "./patternLengths";

describe("getMaxBeat", () => {
  it("defaults to 100 for standard patterns", () => {
    expect(DEFAULT_MAX_BEAT).toBe(100);
    expect(getMaxBeat(0, 0)).toBe(100); // Pop P1
    expect(getMaxBeat(3, 9)).toBe(100); // Rock P10
    expect(getMaxBeat(6, 10)).toBe(100); // Fusion P11 (7/8 - still 100)
  });

  it("returns the three measured exceptions", () => {
    expect(getMaxBeat(9, 6)).toBe(99); // Country P7
    expect(getMaxBeat(9, 7)).toBe(98); // Country P8
    expect(getMaxBeat(10, 10)).toBe(99); // Reggae P11
  });

  it("falls back to default for out-of-range inputs", () => {
    expect(getMaxBeat(99, 99)).toBe(DEFAULT_MAX_BEAT);
  });
});

describe("getSectionSize", () => {
  it("is 24 ticks for all patterns", () => {
    expect(getSectionSize(0, 0)).toBe(24);
    expect(getSectionSize(9, 6)).toBe(24);
  });
});
