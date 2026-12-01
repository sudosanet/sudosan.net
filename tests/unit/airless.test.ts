import { describe, expect, it } from "vitest";
import { airlessFactor, applyAirless } from "../../src/sky/astro/airless";
import { computeSkyFrame } from "../../src/sky/astro/frame";

const saitama = { lat: 35.86, lon: 139.65, elevation: 0 };

describe("airless daytime sky", () => {
  it("keeps twilight real and is fully airless with the Sun ≥ 10°", () => {
    expect(airlessFactor(-10)).toBe(0);
    expect(airlessFactor(3.9)).toBe(0);
    expect(airlessFactor(7)).toBeCloseTo(0.5, 6);
    expect(airlessFactor(10)).toBe(1);
    expect(airlessFactor(60)).toBe(1);
  });
  it("noon gets a night-dark sky; night frames are untouched", () => {
    const noon = applyAirless(computeSkyFrame(new Date("2027-01-26T03:00:00Z"), saitama));
    expect(noon.airless).toBe(1);
    expect(noon.darkness).toBe(1);
    expect(noon.limitingMag).toBeCloseTo(6.5, 6);
    const night = computeSkyFrame(new Date("2027-01-25T12:00:00Z"), saitama);
    expect(applyAirless(night)).toBe(night);
  });
});
