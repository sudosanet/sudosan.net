import { describe, expect, it } from "vitest";
import {
  galileanMoons,
  phaseAngle,
  planetGeometry,
  subObserverLatitude,
} from "../../src/sky/astro/planet-geometry";

const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

describe("planetGeometry", () => {
  it("returns orthonormal pole / meridian", () => {
    const g = planetGeometry("Mars", new Date("2026-12-01T12:00:00Z"));
    expect(Math.hypot(...g.pole)).toBeCloseTo(1, 9);
    expect(Math.hypot(...g.meridian)).toBeCloseTo(1, 9);
    expect(dot(g.pole, g.meridian)).toBeCloseTo(0, 9);
  });

  it("Saturn's rings: wide open in Oct 2017 (B ≈ +27°), edge-on at the Mar 2025 crossing", () => {
    const open = subObserverLatitude(planetGeometry("Saturn", new Date("2017-10-16T00:00:00Z")));
    expect(open).toBeGreaterThan(25.5);
    expect(open).toBeLessThan(27.5);
    const edge = subObserverLatitude(planetGeometry("Saturn", new Date("2025-03-23T12:00:00Z")));
    expect(Math.abs(edge)).toBeLessThan(0.5);
  });

  it("Jupiter: tiny phase angle (≤ 12°), Mars ≤ 48°, Venus near inferior conjunction ≈ 180°", () => {
    const d = new Date("2026-12-01T12:00:00Z");
    expect(phaseAngle(planetGeometry("Jupiter", d))).toBeLessThan(12);
    expect(phaseAngle(planetGeometry("Mars", d))).toBeLessThan(48);
    // Inferior conjunction 2025-03-23: Venus seen almost from its night side.
    expect(phaseAngle(planetGeometry("Venus", new Date("2025-03-23T00:00:00Z")))).toBeGreaterThan(
      165,
    );
  });

  it("Galilean moons sit at their orbital radii (in Jupiter radii)", () => {
    const g = planetGeometry("Jupiter", new Date("2026-12-01T12:00:00Z"));
    const m = galileanMoons(new Date("2026-12-01T12:00:00Z"), g.lightTimeDays);
    const r = Object.fromEntries(m.map((x) => [x.name, Math.hypot(...x.offset)]));
    expect(r.Io).toBeCloseTo(5.9, 0);
    expect(r.Europa).toBeCloseTo(9.4, 0);
    expect(r.Ganymede).toBeCloseTo(15.0, 0);
    expect(r.Callisto).toBeGreaterThan(25.5);
    expect(r.Callisto).toBeLessThan(27.5);
  });
});
