import { describe, expect, it } from "vitest";
import {
  airmass,
  darknessFromSunAlt,
  extinctionMag,
  limitingMagnitude,
  nelmFromSkyBrightness,
  skyBrightnessFromNelm,
} from "../../src/sky/astro/index.ts";

const alts = Array.from({ length: 241 }, (_, i) => 60 - i * 0.5); // +60° … −60°

describe("darkness", () => {
  it("is 0 in daylight, ≈0.15 at −6°, 1 at ≤ −18°", () => {
    expect(darknessFromSunAlt(10)).toBe(0);
    expect(darknessFromSunAlt(0)).toBe(0);
    expect(darknessFromSunAlt(-6)).toBeCloseTo(0.15, 2);
    expect(darknessFromSunAlt(-18)).toBe(1);
    expect(darknessFromSunAlt(-40)).toBe(1);
  });

  it("is monotonic (non-decreasing as the sun sinks)", () => {
    for (let i = 1; i < alts.length; i++) {
      expect(darknessFromSunAlt(alts[i])).toBeGreaterThanOrEqual(darknessFromSunAlt(alts[i - 1]));
    }
  });
});

describe("limiting magnitude", () => {
  it("daylight −4…−1, dark sky ≈ 6.5", () => {
    expect(limitingMagnitude(45)).toBeCloseTo(-4, 5);
    expect(limitingMagnitude(5)).toBeGreaterThan(-4);
    expect(limitingMagnitude(5)).toBeLessThan(-1);
    expect(limitingMagnitude(-6)).toBeGreaterThan(2);
    expect(limitingMagnitude(-6)).toBeLessThan(3);
    expect(limitingMagnitude(-30)).toBeCloseTo(6.5, 5);
  });

  it("is monotonic in sun altitude, with and without a moon", () => {
    for (const moon of [undefined, [1, 60], [0.5, 20], [0.05, 5]] as const) {
      for (let i = 1; i < alts.length; i++) {
        const a = limitingMagnitude(alts[i - 1], moon?.[0], moon?.[1]);
        const b = limitingMagnitude(alts[i], moon?.[0], moon?.[1]);
        expect(b).toBeGreaterThanOrEqual(a - 1e-9);
      }
    }
  });

  it("moon penalty: bright high moon costs ~2 mag at night, ~0 in daylight, none when set", () => {
    const dark = limitingMagnitude(-30);
    const full = limitingMagnitude(-30, 1, 60);
    expect(dark - full).toBeGreaterThan(1.2);
    expect(dark - full).toBeLessThan(2.5);
    expect(limitingMagnitude(-30, 0.1, 60)).toBeGreaterThan(full);
    expect(limitingMagnitude(-30, 1, -5)).toBe(dark);
    expect(limitingMagnitude(30) - limitingMagnitude(30, 1, 60)).toBeLessThan(0.01);
  });

  it("sky brightness ↔ NELM round-trips", () => {
    expect(nelmFromSkyBrightness(22)).toBeCloseTo(6.6, 1);
    for (const m of [-4, 0, 3, 6.5])
      expect(nelmFromSkyBrightness(skyBrightnessFromNelm(m))).toBeCloseTo(m, 6);
  });
});

describe("extinction (Kasten–Young)", () => {
  it("airmass 1 at zenith, ≈2 at 30°, ≈37.9 at the horizon", () => {
    expect(airmass(90)).toBeCloseTo(1, 3);
    expect(airmass(30)).toBeCloseTo(1.995, 2);
    expect(airmass(0)).toBeCloseTo(37.92, 1);
    expect(extinctionMag(90)).toBeCloseTo(0.2, 3);
    expect(extinctionMag(90, 0.3)).toBeCloseTo(0.3, 3);
    expect(extinctionMag(-5)).toBe(extinctionMag(0));
  });
});
