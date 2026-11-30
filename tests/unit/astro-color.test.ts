import { describe, expect, it } from "vitest";
import {
  blackbodyToLinearSRGB,
  buildBlackbodyLUT,
  bvToTemperature,
  LUT_T_MAX,
  LUT_T_MIN,
  lutCoord,
} from "../../src/sky/astro/index.ts";

describe("B−V → temperature → colour (SPEC §11)", () => {
  it("Ballesteros: B−V 0.65 ≈ 5800 K", () => {
    expect(bvToTemperature(0.65)).toBeGreaterThan(5700);
    expect(bvToTemperature(0.65)).toBeLessThan(5900);
    expect(bvToTemperature(-0.3)).toBeGreaterThan(bvToTemperature(0));
    expect(bvToTemperature(1.6)).toBeLessThan(4000);
    expect(Number.isFinite(bvToTemperature(-5))).toBe(true);
  });

  it("solar B−V is near-white", () => {
    const [r, g, b] = blackbodyToLinearSRGB(bvToTemperature(0.65));
    expect(Math.max(r, g, b)).toBeCloseTo(1, 6);
    expect(Math.min(r, g, b)).toBeGreaterThan(0.6);
  });

  it("B−V −0.3 is bluish (b > r)", () => {
    const [r, , b] = blackbodyToLinearSRGB(bvToTemperature(-0.3));
    expect(b).toBeGreaterThan(r);
  });

  it("B−V 1.6 is orange (r > g > b)", () => {
    const [r, g, b] = blackbodyToLinearSRGB(bvToTemperature(1.6));
    expect(r).toBeGreaterThan(g);
    expect(g).toBeGreaterThan(b);
  });

  it("6500 K is close to the D65 white point", () => {
    const [r, g, b] = blackbodyToLinearSRGB(6500);
    expect(Math.min(r, g, b)).toBeGreaterThan(0.85);
  });
});

describe("blackbody LUT", () => {
  const n = 256;
  const lut = buildBlackbodyLUT(n);

  it("is RGBA float32, max channel 1, alpha = luminance", () => {
    expect(lut).toBeInstanceOf(Float32Array);
    expect(lut.length).toBe(n * 4);
    for (let i = 0; i < n; i++) {
      const r = lut[i * 4];
      const g = lut[i * 4 + 1];
      const b = lut[i * 4 + 2];
      expect(Math.max(r, g, b)).toBeCloseTo(1, 5);
      expect(lut[i * 4 + 3]).toBeCloseTo(0.2126 * r + 0.7152 * g + 0.0722 * b, 5);
    }
  });

  it("is log-spaced: lutCoord maps endpoints/temperatures to texel centres", () => {
    expect(lutCoord(LUT_T_MIN)).toBeCloseTo(0.5 / n, 9);
    expect(lutCoord(LUT_T_MAX)).toBeCloseTo((n - 0.5) / n, 9);
    const i = 100;
    const t = LUT_T_MIN * (LUT_T_MAX / LUT_T_MIN) ** (i / (n - 1));
    expect(lutCoord(t) * n - 0.5).toBeCloseTo(i, 6);
    const [r, g, b] = blackbodyToLinearSRGB(t);
    expect(lut[i * 4]).toBeCloseTo(r, 5);
    expect(lut[i * 4 + 1]).toBeCloseTo(g, 5);
    expect(lut[i * 4 + 2]).toBeCloseTo(b, 5);
  });

  it("goes red → white → blue", () => {
    expect(lut[0]).toBeGreaterThan(lut[2]); // 1000 K: r > b
    const last = (n - 1) * 4;
    expect(lut[last + 2]).toBeGreaterThan(lut[last]); // 40000 K: b > r
  });
});
