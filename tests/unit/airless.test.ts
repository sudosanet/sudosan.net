import { describe, expect, it } from "vitest";
import {
  AIRLESS_FADE_S,
  airlessTarget,
  applyAirless,
  stepAirless,
} from "../../src/sky/astro/airless";
import { computeSkyFrame } from "../../src/sky/astro/frame";

const saitama = { lat: 35.86, lon: 139.65, elevation: 0 };

describe("airless daytime sky", () => {
  it("switches just after sunset: real twilight below −1°, airless above", () => {
    expect(airlessTarget(-10)).toBe(0);
    expect(airlessTarget(-1.1)).toBe(0);
    expect(airlessTarget(-1)).toBe(1);
    expect(airlessTarget(5)).toBe(1);
    expect(airlessTarget(60)).toBe(1);
  });
  it("crossfades in real time over AIRLESS_FADE_S, instantly under reduced motion", () => {
    expect(stepAirless(0, 1, AIRLESS_FADE_S / 2)).toBeCloseTo(0.5, 6);
    expect(stepAirless(0.5, 1, AIRLESS_FADE_S)).toBe(1);
    expect(stepAirless(1, 0, 0.1)).toBeCloseTo(1 - 0.1 / AIRLESS_FADE_S, 6);
    expect(stepAirless(0, 1, 0.01, true)).toBe(1);
    const f = computeSkyFrame(new Date("2027-01-26T03:00:00Z"), saitama);
    const half = applyAirless(f, 0.5);
    expect(half.airless).toBeCloseTo(0.5, 6);
    expect(applyAirless(f, 0).airless).toBe(0);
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
