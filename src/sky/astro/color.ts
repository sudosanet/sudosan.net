/**
 * Star colour: B−V → effective temperature → blackbody → linear sRGB, plus a 1D LUT for
 * the star shader (SPEC §5.4).
 */

/** B−V range accepted by {@link bvToTemperature} (the formula diverges at B−V ≈ −0.674). */
export const BV_MIN = -0.4;
export const BV_MAX = 2.0;

/**
 * Ballesteros (2012), EPL 97, 34008:
 *   T = 4600 K · (1 / (0.92·(B−V) + 1.7) + 1 / (0.92·(B−V) + 0.62))
 * B−V is clamped to [−0.4, 2.0]. B−V 0.65 → 5778 K.
 */
export function bvToTemperature(bv: number): number {
  const x = Math.min(BV_MAX, Math.max(BV_MIN, bv));
  return 4600 * (1 / (0.92 * x + 1.7) + 1 / (0.92 * x + 0.62));
}

/** Piecewise Gaussian used by the Wyman–Sloan–Shirley fit. */
function g(l: number, mu: number, s1: number, s2: number): number {
  const t = (l - mu) / (l < mu ? s1 : s2);
  return Math.exp(-0.5 * t * t);
}

/**
 * CIE 1931 2° colour-matching functions, multi-lobe analytic fit of
 * Wyman, Sloan & Shirley (2013), JCGT 2(2) "Simple Analytic Approximations to the CIE XYZ
 * Color Matching Functions". λ in nm.
 */
export function cie1931(l: number): [number, number, number] {
  const x =
    1.056 * g(l, 599.8, 37.9, 31.0) +
    0.362 * g(l, 442.0, 16.0, 26.7) -
    0.065 * g(l, 501.1, 20.4, 26.2);
  const y = 0.821 * g(l, 568.8, 46.9, 40.5) + 0.286 * g(l, 530.9, 16.3, 31.1);
  const z = 1.217 * g(l, 437.0, 11.8, 36.0) + 0.681 * g(l, 459.0, 26.0, 13.8);
  return [x, y, z];
}

const C2 = 1.438776877e-2; // second radiation constant, m·K

/** Planck spectral radiance up to a constant factor (λ in nm). */
function planck(lNm: number, t: number): number {
  const l = lNm * 1e-9;
  return 1 / (l ** 5 * (Math.exp(C2 / (l * t)) - 1));
}

/** Blackbody at T → CIE XYZ (unnormalised), 380–780 nm in 5 nm steps. */
export function blackbodyToXYZ(t: number): [number, number, number] {
  let X = 0;
  let Y = 0;
  let Z = 0;
  for (let l = 380; l <= 780; l += 5) {
    const p = planck(l, t);
    const [x, y, z] = cie1931(l);
    X += p * x;
    Y += p * y;
    Z += p * z;
  }
  return [X, Y, Z];
}

/** CIE XYZ → linear sRGB (D65, IEC 61966-2-1). */
export function xyzToLinearSRGB(x: number, y: number, z: number): [number, number, number] {
  return [
    3.2404542 * x - 1.5371385 * y - 0.4985314 * z,
    -0.969266 * x + 1.8760108 * y + 0.041556 * z,
    0.0556434 * x - 0.2040259 * y + 1.0572252 * z,
  ];
}

/**
 * Blackbody colour as linear sRGB (D65 white), negative (out-of-gamut) components clamped
 * to 0, then normalised so the largest channel is 1. Chromaticity only — brightness comes
 * from the star magnitude.
 */
export function blackbodyToLinearSRGB(t: number): [number, number, number] {
  const [X, Y, Z] = blackbodyToXYZ(t);
  const rgb = xyzToLinearSRGB(X, Y, Z).map((c) => Math.max(0, c));
  const m = Math.max(rgb[0], rgb[1], rgb[2]);
  return [rgb[0] / m, rgb[1] / m, rgb[2] / m];
}

/** Rec. 709 / sRGB relative luminance of a linear colour. */
export function luminance(r: number, g: number, b: number): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export const LUT_T_MIN = 1000;
export const LUT_T_MAX = 40000;

/**
 * 1D blackbody LUT, RGBA float32, `n` texels.
 *
 * Mapping (log-spaced in temperature), texel i ∈ [0, n−1]:
 *   T_i = tMin · (tMax / tMin)^(i / (n − 1))
 * Shader lookup with linear filtering and clamp-to-edge, texture coordinate u ∈ [0, 1]:
 *   s = log(T / tMin) / log(tMax / tMin)          // 0 at tMin, 1 at tMax
 *   u = (s · (n − 1) + 0.5) / n                   // texel centres
 * Channels: RGB = {@link blackbodyToLinearSRGB}(T_i) (max channel 1);
 *           A   = luminance(RGB) (Rec. 709), so `rgb / a` is a unit-luminance colour if the
 *                 shader wants magnitude to control luminance exactly.
 */
export function buildBlackbodyLUT(n = 256, tMin = LUT_T_MIN, tMax = LUT_T_MAX): Float32Array {
  const out = new Float32Array(n * 4);
  const ratio = tMax / tMin;
  for (let i = 0; i < n; i++) {
    const t = tMin * ratio ** (n > 1 ? i / (n - 1) : 0);
    const [r, gg, b] = blackbodyToLinearSRGB(t);
    out[i * 4] = r;
    out[i * 4 + 1] = gg;
    out[i * 4 + 2] = b;
    out[i * 4 + 3] = luminance(r, gg, b);
  }
  return out;
}

/** Texture coordinate for temperature T in a LUT built with the same parameters. */
export function lutCoord(t: number, n = 256, tMin = LUT_T_MIN, tMax = LUT_T_MAX): number {
  const s = Math.min(1, Math.max(0, Math.log(t / tMin) / Math.log(tMax / tMin)));
  return (s * (n - 1) + 0.5) / n;
}
