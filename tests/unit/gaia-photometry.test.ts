import { describe, expect, it } from "vitest";
import { blackbodyToLinearSRGB } from "../../src/sky/astro/color.ts";
import { bpRpToTeff, gMinusV, gToV } from "../../src/sky/gaia/photometry.ts";

describe("Gaia photometry (SPEC §5.7)", () => {
  it("G − V (Riello+2021): ≈0 for A stars, negative for red stars", () => {
    expect(Math.abs(gMinusV(0))).toBeLessThan(0.05);
    // Sun-like BP−RP 0.82 → G − V ≈ −0.16
    expect(gMinusV(0.82)).toBeCloseTo(-0.16, 1);
    // M dwarf BP−RP 2.5 → G − V ≈ −1.1
    expect(gMinusV(2.5)).toBeLessThan(-0.9);
    expect(gMinusV(2.5)).toBeGreaterThan(-1.3);
    expect(gToV(15, 2.5)).toBeGreaterThan(15.9);
    expect(Number.isFinite(gToV(15, Number.NaN))).toBe(true);
  });

  it("BP−RP → Teff (Mucciarelli+2021): Sun ≈ 5770 K, monotonic", () => {
    expect(bpRpToTeff(0.82)).toBeGreaterThan(5600);
    expect(bpRpToTeff(0.82)).toBeLessThan(5950);
    expect(bpRpToTeff(-0.3)).toBeGreaterThan(10000);
    expect(bpRpToTeff(2.5)).toBeLessThan(3600);
    let prev = Number.POSITIVE_INFINITY;
    for (let c = -0.5; c <= 4.5; c += 0.1) {
      const t = bpRpToTeff(c);
      expect(t).toBeLessThan(prev);
      prev = t;
    }
  });

  it("colour sanity: blue BP−RP is bluish, red is orange", () => {
    const [rb, , bb] = blackbodyToLinearSRGB(bpRpToTeff(-0.2));
    expect(bb).toBeGreaterThan(rb);
    const [rr, , br] = blackbodyToLinearSRGB(bpRpToTeff(2.0));
    expect(rr).toBeGreaterThan(br * 2);
  });
});
