/**
 * Equirectangular-map helpers for the Milky Way pipeline (build time only).
 *
 * Map convention (EQJ / J2000 equatorial), W×H with H = W/2:
 *   pixel column i (0 = left) has centre RA  = (i + 0.5) · 360° / W   (RA increases left → right, RA 0h at the left edge)
 *   pixel row    j (0 = top)  has centre Dec = 90° − (j + 0.5) · 180° / H
 */

const D2R = Math.PI / 180;

/** IAU (1958, J2000 values) galactic frame: NGP RA/Dec and galactic longitude of the NCP. */
export const NGP_RA = 192.85948;
export const NGP_DEC = 27.12825;
export const L_NCP = 122.93192;

/** Galactic (l, b) in degrees → J2000 (ra, dec) in degrees. */
export function galacticToEquatorial(l: number, b: number): { ra: number; dec: number } {
  const lr = l * D2R;
  const br = b * D2R;
  const dG = NGP_DEC * D2R;
  const dl = L_NCP * D2R - lr;
  const sinDec = Math.sin(br) * Math.sin(dG) + Math.cos(br) * Math.cos(dG) * Math.cos(dl);
  const y = Math.cos(br) * Math.sin(dl);
  const x = Math.sin(br) * Math.cos(dG) - Math.cos(br) * Math.sin(dG) * Math.cos(dl);
  const ra = ((((NGP_RA * D2R + Math.atan2(y, x)) / D2R) % 360) + 360) % 360;
  return { ra, dec: Math.asin(Math.max(-1, Math.min(1, sinDec))) / D2R };
}

/**
 * In-place approximate Gaussian blur (3 box passes) of a W×H equirect float
 * image, isotropic on the sphere: the horizontal radius grows as 1/cos(Dec)
 * (capped), with RA wrap-around; vertical edges clamp.
 */
export function blurEquirect(img: Float32Array, W: number, H: number, sigmaPx: number): void {
  if (sigmaPx <= 0) return;
  // Box width for 3 passes ≈ Gaussian σ: w = sqrt(12σ²/3 + 1)
  const boxR = (s: number) => Math.max(0, Math.round((Math.sqrt(4 * s * s + 1) - 1) / 2));
  const row = new Float64Array(W);
  for (let j = 0; j < H; j++) {
    const dec = (90 - ((j + 0.5) * 180) / H) * D2R;
    const sx = Math.min(sigmaPx / Math.max(Math.cos(dec), 1e-3), W / 6);
    const r = boxR(sx);
    if (r === 0) continue;
    const off = j * W;
    for (let pass = 0; pass < 3; pass++) {
      for (let i = 0; i < W; i++) row[i] = img[off + i] as number;
      let acc = 0;
      for (let k = -r; k <= r; k++) acc += row[((k % W) + W) % W] as number;
      const n = 2 * r + 1;
      for (let i = 0; i < W; i++) {
        img[off + i] = acc / n;
        acc += (row[(i + r + 1) % W] as number) - (row[(i - r + W * 4) % W] as number);
      }
    }
  }
  const r = boxR(sigmaPx);
  if (r === 0) return;
  const col = new Float64Array(H);
  const n = 2 * r + 1;
  const at = (k: number) => col[Math.min(H - 1, Math.max(0, k))] as number;
  for (let i = 0; i < W; i++) {
    for (let pass = 0; pass < 3; pass++) {
      for (let j = 0; j < H; j++) col[j] = img[j * W + i] as number;
      let acc = 0;
      for (let k = -r; k <= r; k++) acc += at(k);
      for (let j = 0; j < H; j++) {
        img[j * W + i] = acc / n;
        acc += at(j + r + 1) - at(j - r);
      }
    }
  }
}

/** Area-average downsample of a W×H single-channel image by an integer factor. */
export function downsample(img: Float32Array, W: number, H: number, f: number): Float32Array {
  const w = W / f;
  const h = H / f;
  const out = new Float32Array(w * h);
  for (let j = 0; j < H; j++) {
    const o = Math.floor(j / f) * w;
    for (let i = 0; i < W; i++) out[o + Math.floor(i / f)] += img[j * W + i] as number;
  }
  const inv = 1 / (f * f);
  for (let k = 0; k < out.length; k++) out[k] = (out[k] as number) * inv;
  return out;
}

/** Linear [0,1] → sRGB-encoded [0,1] (IEC 61966-2-1). */
export function linearToSrgb(x: number): number {
  const c = Math.min(1, Math.max(0, x));
  return c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;
}

/** sRGB-encoded [0,1] → linear [0,1]. */
export function srgbToLinear(x: number): number {
  return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
}
