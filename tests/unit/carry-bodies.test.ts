import { describe, expect, it } from "vitest";
import { carryBodies, computeSkyFrame, computeStarTransform } from "../../src/sky/astro";

const obs = { lat: 35.86, lon: 139.65, elevation: 0 };
/** Angle between unit vectors, deg (atan2 form: acos loses ~0.01° near 0). */
const ang = (a: readonly number[], b: readonly number[]) => {
  const cx = a[1] * b[2] - a[2] * b[1];
  const cy = a[2] * b[0] - a[0] * b[2];
  const cz = a[0] * b[1] - a[1] * b[0];
  const d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  return (Math.atan2(Math.hypot(cx, cy, cz), d) * 180) / Math.PI;
};

describe("carryBodies", () => {
  it("keeps the Moon and planets moving with the sky between 1 Hz refreshes", () => {
    const t0 = new Date("2026-12-01T18:00:00Z");
    const t1 = new Date(t0.getTime() + 5_000); // 5 s (refreshes are 1 s apart): 75″ of rotation
    const carried = carryBodies(computeSkyFrame(t0, obs), computeStarTransform(t1, obs));
    const truth = computeSkyFrame(t1, obs);
    // Left: the bodies' own motion (Moon ≈ 2.5″) and the change in refraction (low bodies).
    expect(ang(carried.moon.dir, truth.moon.dir)).toBeLessThan(0.003);
    expect(ang(carried.moon.sunDirFromMoon, truth.moon.sunDirFromMoon)).toBeLessThan(0.003);
    for (let i = 0; i < truth.planets.length; i++)
      expect(ang(carried.planets[i].dir, truth.planets[i].dir)).toBeLessThan(0.003);
    expect(Math.abs(carried.moon.alt - truth.moon.alt)).toBeLessThan(0.003);
    expect(Math.abs(carried.moon.az - truth.moon.az)).toBeLessThan(0.01);
  });
});
