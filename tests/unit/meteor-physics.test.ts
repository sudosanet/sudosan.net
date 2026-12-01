import { describe, expect, it } from "vitest";
import {
  meteorAngularSpeed,
  meteorColor,
  meteorDistanceKm,
  meteorLightCurve,
  sporadicHourlyRate,
} from "../../src/sky/layers/meteors";

describe("meteor physics", () => {
  it("sporadic rate: ≈ 3/h with the apex down (evening), 10/h with it overhead (dawn)", () => {
    expect(sporadicHourlyRate(-90)).toBeCloseTo(3, 6);
    expect(sporadicHourlyRate(90)).toBeCloseTo(10, 6);
    expect(sporadicHourlyRate(0)).toBeGreaterThan(4);
    expect(sporadicHourlyRate(0)).toBeLessThan(6);
  });
  it("distance and angular speed are in the observed ranges", () => {
    expect(meteorDistanceKm(90)).toBeCloseTo(100, 6);
    expect(meteorDistanceKm(10)).toBeGreaterThan(500);
    // Perseid (59 km/s) 60° from the radiant near the zenith: ≈ 30 °/s.
    const fast = meteorAngularSpeed(59, 60, 80);
    expect(fast).toBeGreaterThan(20);
    expect(fast).toBeLessThan(40);
    // Slow sporadic low in the sky: a few °/s.
    expect(meteorAngularSpeed(20, 40, 15)).toBeLessThan(5);
  });
  it("light curve peaks ≈ 60 % along the path and is 0 at both ends", () => {
    expect(meteorLightCurve(0)).toBe(0);
    expect(meteorLightCurve(1)).toBe(0);
    expect(meteorLightCurve(1.6 / 2.6)).toBeCloseTo(1, 6);
    expect(meteorLightCurve(0.3)).toBeLessThan(meteorLightCurve(0.6));
  });
  it("slow meteors are warm, fast ones green-blue, faint ones near white", () => {
    const slow = meteorColor(20, -2);
    const fast = meteorColor(70, -2);
    expect(slow[0]).toBeGreaterThan(slow[2]);
    expect(fast[1]).toBeGreaterThan(fast[0]);
    const faint = meteorColor(70, 4);
    expect(Math.abs(faint[0] - 1)).toBeLessThan(0.1);
  });
});
