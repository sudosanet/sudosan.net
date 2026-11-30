/**
 * pnpm data:fallback — render public/sky-fallback.webp (static sky for no-GPU devices, SPEC §3/§5.4)
 * from the real HYG stars in public/data/stars.v1.bin. Run `pnpm data:stars` first.
 *
 * Scene: Saitama (35.86N, 139.65E), looking south at alt 35°, horizontal FOV 70°,
 * 2027-01-25 12:00 UTC (21:00 JST; Orion on the meridian, Sirius in the SSE). Accuracy: "looks right".
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  MakeTime,
  Observer,
  Refraction,
  RotateVector,
  Rotation_EQJ_HOR,
  Vector,
} from "astronomy-engine";
import sharp from "sharp";
import { decodeStars } from "../src/sky/data/stars-format.ts";
import { ROOT } from "./lib/cache.ts";

const W = 2560;
const H = 1440;
const FOV_X = 70;
const VIEW_AZ = 180;
const VIEW_ALT = 35;
const OBS = new Observer(35.86, 139.65, 20);
const TIME = MakeTime(new Date("2027-01-25T12:00:00Z"));
const BG = [2, 4, 9];
const OUT = join(ROOT, "public", "sky-fallback.webp");

const D2R = Math.PI / 180;
const srgbToLin = (c: number) => {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
const linToSrgb = (v: number) =>
  255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.max(v, 0) ** (1 / 2.4) - 0.055);

/** Ballesteros (2012): B−V → effective temperature (K). */
const bvToTemp = (bv: number) => 4600 * (1 / (0.92 * bv + 1.7) + 1 / (0.92 * bv + 0.62));

/** Blackbody colour → normalised linear RGB (Planck sampled at ~R,G,B wavelengths, then white-balanced to 6500 K). */
function planck(lambdaNm: number, t: number): number {
  const l = lambdaNm * 1e-9;
  return 1 / (l ** 5 * (Math.exp(0.014388 / (l * t)) - 1));
}
const WL = [610, 550, 465];
const white = WL.map((l) => planck(l, 6500));
function tempToRgb(t: number): [number, number, number] {
  const c = WL.map((l, i) => planck(l, t) / (white[i] ?? 1));
  const m = Math.max(...c);
  // Desaturate: real stars look pale to the eye.
  return c.map((v) => 0.3 + 0.7 * (v / m)) as [number, number, number];
}

// Camera basis in horizontal frame (x = north, y = west, z = zenith; astronomy-engine HOR).
function horVec(azDeg: number, altDeg: number): [number, number, number] {
  const az = azDeg * D2R;
  const alt = altDeg * D2R;
  // astronomy-engine HOR: x→north, y→west, z→zenith; azimuth measured from north towards east.
  return [Math.cos(alt) * Math.cos(az), -Math.cos(alt) * Math.sin(az), Math.sin(alt)];
}
const fwd = horVec(VIEW_AZ, VIEW_ALT);
const up = horVec(VIEW_AZ, VIEW_ALT + 90);
const right = [
  fwd[1] * up[2] - fwd[2] * up[1],
  fwd[2] * up[0] - fwd[0] * up[2],
  fwd[0] * up[1] - fwd[1] * up[0],
];
const dot = (a: ArrayLike<number>, b: ArrayLike<number>) =>
  (a[0] ?? 0) * (b[0] ?? 0) + (a[1] ?? 0) * (b[1] ?? 0) + (a[2] ?? 0) * (b[2] ?? 0);
const f = W / 2 / Math.tan((FOV_X / 2) * D2R);

const stars = decodeStars(
  new Uint8Array(await readFile(join(ROOT, "public", "data", "stars.v1.bin"))).buffer,
);
const rot = Rotation_EQJ_HOR(TIME, OBS);

const img = new Float32Array(W * H * 3);
const bgLin = BG.map(srgbToLin);
for (let y = 0; y < H; y++) {
  // Subtle darkening towards the bottom (thicker air near the horizon) and a faint lift at the top.
  const v = y / (H - 1);
  const k = 1.08 - 0.45 * Math.max(0, v - 0.45) ** 1.6;
  for (let x = 0; x < W; x++) {
    const o = (y * W + x) * 3;
    img[o] = (bgLin[0] ?? 0) * k;
    img[o + 1] = (bgLin[1] ?? 0) * k;
    img[o + 2] = (bgLin[2] ?? 0) * k;
  }
}

const M_REF = 1.0;
let drawn = 0;
for (let i = 0; i < stars.count; i++) {
  const eq = new Vector(
    stars.positions[i * 3] ?? 0,
    stars.positions[i * 3 + 1] ?? 0,
    stars.positions[i * 3 + 2] ?? 0,
    TIME,
  );
  const h = RotateVector(rot, eq);
  let alt = Math.asin(Math.max(-1, Math.min(1, h.z))) / D2R;
  if (alt < -1) continue;
  alt += Refraction("normal", alt);
  const az = Math.atan2(-h.y, h.x);
  const p = horVec(az / D2R, alt);
  const zc = dot(p, fwd);
  if (zc <= 0.1) continue;
  const sx = W / 2 + (f * dot(p, right)) / zc;
  const sy = H / 2 - (f * dot(p, up)) / zc;
  if (sx < -20 || sx > W + 20 || sy < -20 || sy > H + 20) continue;

  // Extinction (Kasten–Young airmass, k = 0.2 mag/airmass) and flux.
  const airmass = 1 / (Math.sin(alt * D2R) + 0.50572 * (alt + 6.07995) ** -1.6364);
  const mag = (stars.mag[i] ?? 6) + 0.2 * (airmass - 1);
  const flux = 10 ** (-0.4 * (mag - M_REF));
  const [r, g, b] = tempToRgb(bvToTemp(stars.bv[i] ?? 0.65));
  // Soft Gaussian core; bright stars get a slightly wider core and a faint halo.
  const sigma = 0.85 + 1.4 * Math.min(4, flux) ** 0.3;
  const peak = Math.min(3, 1.1 * flux ** 0.5) + 0.01;
  const halo = flux > 0.3 ? 0.012 * Math.min(flux, 10) ** 0.8 : 0;
  const haloSigma = 9;
  const rad = Math.ceil(halo > 0 ? haloSigma * 3 : sigma * 3.5);
  for (let dy = -rad; dy <= rad; dy++) {
    const py = Math.round(sy) + dy;
    if (py < 0 || py >= H) continue;
    for (let dx = -rad; dx <= rad; dx++) {
      const px = Math.round(sx) + dx;
      if (px < 0 || px >= W) continue;
      const d2 = (px - sx) ** 2 + (py - sy) ** 2;
      const a =
        peak * Math.exp(-d2 / (2 * sigma * sigma)) +
        (halo ? halo * Math.exp(-d2 / (2 * haloSigma * haloSigma)) : 0);
      if (a < 1e-5) continue;
      const o = (py * W + px) * 3;
      img[o] = (img[o] ?? 0) + a * r;
      img[o + 1] = (img[o + 1] ?? 0) + a * g;
      img[o + 2] = (img[o + 2] ?? 0) + a * b;
    }
  }
  drawn++;
}

// Tone map (soft clip) → sRGB 8-bit with ordered-ish noise dither to avoid banding.
const out = Buffer.alloc(W * H * 3);
let seed = 12345;
const rand = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 2 ** 32;
};
for (let i = 0; i < img.length; i++) {
  const v = img[i] ?? 0;
  const t = v / (1 + v * 0.35);
  out[i] = Math.max(0, Math.min(255, Math.round(linToSrgb(t) + rand() - 0.5)));
}

await sharp(out, { raw: { width: W, height: H, channels: 3 } })
  .webp({ quality: 82, smartSubsample: true, effort: 6 })
  .toFile(OUT);
const size = (await readFile(OUT)).length;
console.log(`sky-fallback.webp ${W}×${H}, ${drawn} stars drawn, ${(size / 1024).toFixed(1)} KiB`);
