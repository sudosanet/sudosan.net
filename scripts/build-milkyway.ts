/**
 * pnpm data:milkyway [--refresh] [--preview] [--ktx]
 *
 * Gaia DR3 source-density HiPS (CDS) → Milky Way glow texture for the sky sphere (SPEC §5.4, §8).
 *
 * Sources (both HiPS are in the ICRS/J2000 equatorial frame, so no frame rotation is needed):
 *   - https://alasky.cds.unistra.fr/ancillary/GaiaDR3/density-map/            (FITS float32, Gaia DR3 sources per unit area)
 *   - https://alasky.cds.unistra.fr/ancillary/GaiaDR3/color-Rp-G-Bp-flux-map/  (JPEG, RP/G/BP flux colour; used for hue only)
 *   HiPS by CDS (CNRS/Université de Strasbourg), ODbL-1.0; data ESA/Gaia/DPAC (doi:10.5270/esa-qa4lep3),
 *   Gaia data licence CC BY-NC 3.0 IGO (https://www.cosmos.esa.int/web/gaia-users/license).
 *
 * The density map counts every Gaia source (G ≲ 21) once, so it is dominated by faint stars
 * (G ≈ 17–21) and individual naked-eye stars do not appear as points — they are drawn from
 * HYG instead. Residual point-like features (small dense clusters, deficits around very bright
 * stars) are clamped against a local reference before smoothing.
 *
 * Output (public/data/):
 *   milkyway-hi.v2.webp   8192×4096 WebP (high tier / explore, loaded after first render)
 *   milkyway.v2.webp      4096×2048 WebP (high tier at start), sRGB-encoded
 *   milkyway-lo.v2.webp   2048×1024 WebP (mid/low tiers)
 * All three come from one 8192 pass (2× and 4× box-downsampled).
 * WebP, not KTX2: three's Basis transcoder (Embind) needs `new Function`, i.e. CSP
 * 'unsafe-eval', which the site does not allow (decided 2026-12-01, Phase 3). `--ktx` still
 * writes UASTC KTX2 files to .cache/data/milkyway/ for experiments; they are not shipped.
 *
 * Map convention (see scripts/lib/equirect.ts): equirectangular, J2000 equatorial;
 *   u (column) = RA / 360°, RA increasing left → right, RA = 0h at the left edge;
 *   v (row)    = (90° − Dec) / 180°, Dec +90° on the top row (row 0).
 * Encoding: texel values are linear relative surface brightness in [0, 1], stored with the sRGB
 * transfer function (so the GPU/three.js decode with colorSpace = SRGB yields the linear value).
 *   linear = (ρ / ρ_ref)^GAMMA, clipped to 1, where ρ = smoothed Gaia DR3 source density and
 *   ρ_ref = its solid-angle-weighted REF_PERCENTILE (≈ the bright Sagittarius/Scutum star clouds).
 */
import { mkdir, stat } from "node:fs/promises";
import { join } from "node:path";
import * as hp from "@hscmap/healpix";
import sharp from "sharp";
import { cachedDownload, ROOT, wantRefresh } from "./lib/cache.ts";
import {
  blurEquirect,
  downsample,
  galacticToEquatorial,
  linearToSrgb,
  srgbToLinear,
} from "./lib/equirect.ts";
import { readFitsImage } from "./lib/fits.ts";
import { KTX_VERSION, ktxCreate } from "./lib/ktx.ts";

const HIPS = "https://alasky.cds.unistra.fr/ancillary/GaiaDR3";
const DENSITY = `${HIPS}/density-map`;
const COLOUR = `${HIPS}/color-Rp-G-Bp-flux-map`;
/** HiPS tile order to fetch: 512² tiles at order 2 → HEALPix nside 2048 (≈ 1.7′ pixels), 192 tiles. */
const TILE_ORDER = 2;
const TILE_W = 512;
const NTILES = 12 * 4 ** TILE_ORDER;
const NSIDE = TILE_W << TILE_ORDER;
const TILE_PIX = TILE_W * TILE_W;

const W = 8192;
const H = 4096;
const SUPERSAMPLE = 1; // per axis (map pixel ≈ HEALPix pixel at nside 2048)
/** Brightness = density^GAMMA: Gaia faint-star counts have a steeper plane/pole contrast than surface brightness. */
const GAMMA = 0.5;
const REF_PERCENTILE = 0.999;
/**
 * Smoothing of the glow (σ, in 8192-map pixels ≈ 2.6′ each) and of the hue. Sparse
 * high-latitude regions (few sources per pixel → Poisson noise) use the wider SIGMA_SPARSE,
 * blended in below SPARSE_HI (HiPS density units).
 */
const SIGMA_GLOW = 1.0;
const SIGMA_SPARSE = 8;
const SPARSE_LO = 100;
const SPARSE_HI = 600;
const SIGMA_HUE = 16;
/** Local outlier clamp (log10 density) relative to a σ = SIGMA_REF smoothed reference. */
const SIGMA_REF = 12;
const CLAMP_HI = 0.3;
const CLAMP_LO = -0.6;
/**
 * Soft shoulder: linear values above KNEE roll off smoothly towards 1 instead of hard clipping.
 */
const KNEE = 0.8;
/**
 * The Magellanic Clouds are 50–60 kpc away, so Gaia counts their faint giants (G ≈ 18–20)
 * far more completely than their surface brightness warrants. Their glow is scaled by
 * `factor` inside a Gaussian taper of σ = `sigma`° around the centre.
 */
const CLOUDS = [
  { name: "LMC", ra: 80.894, dec: -69.756, sigma: 4.5, factor: 0.45 },
  { name: "SMC", ra: 13.187, dec: -72.829, sigma: 2.5, factor: 0.55 },
];
/** Fraction of the Gaia colour map's chroma kept (naked-eye Milky Way is only faintly coloured). */
const SATURATION = 0.35;

const OUT_DIR = join(ROOT, "public", "data");
const WORK_DIR = join(ROOT, ".cache", "data", "milkyway");
const preview = process.argv.includes("--preview");
/** --ktx: also encode UASTC KTX2 into WORK_DIR (not shipped; see header). */
const skipKtx = !process.argv.includes("--ktx");

const D2R = Math.PI / 180;

// ---------------------------------------------------------------- fetch tiles
async function mapLimit<T>(n: number, limit: number, fn: (i: number) => Promise<T>): Promise<T[]> {
  const out: T[] = new Array(n);
  let next = 0;
  await Promise.all(
    Array.from({ length: limit }, async () => {
      while (next < n) {
        const i = next++;
        out[i] = await fn(i);
      }
    }),
  );
  return out;
}

const tilePath = (n: number, ext: string) =>
  `Norder${TILE_ORDER}/Dir${Math.floor(n / 10000) * 10000}/Npix${n}.${ext}`;

const densityTiles = await mapLimit(NTILES, 6, async (n) => {
  const buf = await cachedDownload(
    `${DENSITY}/${tilePath(n, "fits")}`,
    `gaia-dr3-hips/density/${tilePath(n, "fits")}`,
    wantRefresh,
  );
  const img = readFitsImage(buf);
  if (img.width !== TILE_W || img.height !== TILE_W) throw new Error(`density tile ${n}: bad size`);
  return img.data;
});
const colourTiles = await mapLimit(NTILES, 6, async (n) => {
  const buf = await cachedDownload(
    `${COLOUR}/${tilePath(n, "jpg")}`,
    `gaia-dr3-hips/colour/${tilePath(n, "jpg")}`,
    wantRefresh,
  );
  const { data, info } = await sharp(buf).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  if (info.width !== TILE_W || info.height !== TILE_W || info.channels !== 3) {
    throw new Error(`colour tile ${n}: bad size`);
  }
  return new Uint8Array(data.buffer, data.byteOffset, data.length);
});

// ------------------------------------------------- HEALPix → equirect sampling
// HiPS tile layout: the nested index inside a tile interleaves (x, y) bits; in the FITS
// array x runs along rows from the top (row = W−1−x counted from the first, bottom row)
// and y along columns. JPEG tiles are stored top-down, so there row = x.
// (Determined empirically: the other 7 orientations give visibly broken tile seams.)
const dens = new Float32Array(W * H);
const rgb = [new Float32Array(W * H), new Float32Array(W * H), new Float32Array(W * H)] as const;
const srgbLut = Float32Array.from({ length: 256 }, (_, k) => srgbToLinear(k / 255));
{
  const ss2 = SUPERSAMPLE * SUPERSAMPLE;
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) {
      let d = 0;
      let r = 0;
      let g = 0;
      let b = 0;
      for (let sj = 0; sj < SUPERSAMPLE; sj++) {
        const dec = (90 - ((j + (sj + 0.5) / SUPERSAMPLE) * 180) / H) * D2R;
        for (let si = 0; si < SUPERSAMPLE; si++) {
          const ra = (((i + (si + 0.5) / SUPERSAMPLE) * 360) / W) * D2R;
          const ipix = hp.ang2pix_nest(NSIDE, Math.PI / 2 - dec, ra);
          const t = Math.floor(ipix / TILE_PIX);
          const { x, y } = hp.bit_decombine(ipix % TILE_PIX);
          d += (densityTiles[t] as Float32Array)[(TILE_W - 1 - x) * TILE_W + y] as number;
          const c = (colourTiles[t] as Uint8Array).subarray((x * TILE_W + y) * 3);
          r += srgbLut[c[0] as number] as number;
          g += srgbLut[c[1] as number] as number;
          b += srgbLut[c[2] as number] as number;
        }
      }
      const k = j * W + i;
      dens[k] = d / ss2;
      rgb[0][k] = r / ss2;
      rgb[1][k] = g / ss2;
      rgb[2][k] = b / ss2;
    }
  }
}

// ------------------------------------------------------------ glow (luminance)
const cosDecRow = Float64Array.from({ length: H }, (_, j) =>
  Math.cos((90 - ((j + 0.5) * 180) / H) * D2R),
);
/** Solid-angle-weighted percentile of a W×H map. */
function percentile(img: Float32Array, p: number): number {
  const bins = 1 << 14;
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of img) {
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  const hist = new Float64Array(bins);
  let total = 0;
  for (let j = 0; j < H; j++) {
    const wgt = cosDecRow[j] as number;
    for (let i = 0; i < W; i++) {
      const v = img[j * W + i] as number;
      hist[Math.min(bins - 1, Math.floor(((v - lo) / (hi - lo || 1)) * bins))] += wgt;
      total += wgt;
    }
  }
  let acc = 0;
  for (let k = 0; k < bins; k++) {
    acc += hist[k] as number;
    if (acc >= p * total) return lo + ((k + 0.5) / bins) * (hi - lo);
  }
  return hi;
}

const floor = Math.max(percentile(dens, 0.001), 1e-6);
const logD = Float32Array.from(dens, (v) => Math.log10(Math.max(v, floor)));
{
  // Clamp point-like outliers against a smoothed local reference (in log space).
  const ref = Float32Array.from(logD);
  blurEquirect(ref, W, H, SIGMA_REF);
  for (let k = 0; k < logD.length; k++) {
    const r = ref[k] as number;
    logD[k] = Math.min(r + CLAMP_HI, Math.max(r + CLAMP_LO, logD[k] as number));
  }
}
const glow = Float32Array.from(logD, (v) => 10 ** v);
{
  const wide = Float32Array.from(glow);
  blurEquirect(glow, W, H, SIGMA_GLOW);
  blurEquirect(wide, W, H, SIGMA_SPARSE);
  const l0 = Math.log10(SPARSE_LO);
  const l1 = Math.log10(SPARSE_HI);
  for (let k = 0; k < glow.length; k++) {
    const t = Math.min(1, Math.max(0, (Math.log10(wide[k] as number) - l0) / (l1 - l0)));
    const s = t * t * (3 - 2 * t);
    glow[k] = (wide[k] as number) * (1 - s) + (glow[k] as number) * s;
  }
}
const rhoRef = percentile(glow, REF_PERCENTILE);
const cloudVecs = CLOUDS.map((c) => ({
  ...c,
  v: [
    Math.cos(c.dec * D2R) * Math.cos(c.ra * D2R),
    Math.cos(c.dec * D2R) * Math.sin(c.ra * D2R),
    Math.sin(c.dec * D2R),
  ],
}));
for (let j = 0; j < H; j++) {
  const dec = (90 - ((j + 0.5) * 180) / H) * D2R;
  for (let i = 0; i < W; i++) {
    const ra = (((i + 0.5) * 360) / W) * D2R;
    const k = j * W + i;
    let v = ((glow[k] as number) / rhoRef) ** GAMMA;
    for (const c of cloudVecs) {
      const cosT =
        Math.cos(dec) * Math.cos(ra) * (c.v[0] as number) +
        Math.cos(dec) * Math.sin(ra) * (c.v[1] as number) +
        Math.sin(dec) * (c.v[2] as number);
      const th = Math.acos(Math.min(1, cosT)) / D2R;
      if (th < 4 * c.sigma) v *= 1 - (1 - c.factor) * Math.exp(-0.5 * (th / c.sigma) ** 2);
    }
    if (v > KNEE) v = KNEE + (1 - KNEE) * Math.tanh((v - KNEE) / (1 - KNEE));
    glow[k] = v;
  }
}

// ------------------------------------------------------------------- hue
// Chroma (RGB / luma) of the Gaia colour map, heavily smoothed and desaturated, luma-normalised.
const LUMA = [0.2126, 0.7152, 0.0722] as const;
for (const c of rgb) blurEquirect(c, W, H, SIGMA_HUE);
const out = [new Float32Array(W * H), new Float32Array(W * H), new Float32Array(W * H)] as const;
for (let k = 0; k < glow.length; k++) {
  const r = rgb[0][k] as number;
  const g = rgb[1][k] as number;
  const b = rgb[2][k] as number;
  const y = LUMA[0] * r + LUMA[1] * g + LUMA[2] * b;
  let cr = 1;
  let cg = 1;
  let cb = 1;
  if (y > 1e-5) {
    cr = 1 + SATURATION * (r / y - 1);
    cg = 1 + SATURATION * (g / y - 1);
    cb = 1 + SATURATION * (b / y - 1);
  }
  const v = glow[k] as number;
  // Keep luminance = v; if a channel would clip, scale the colour down (preserves hue).
  const m = Math.max(cr, cg, cb, 1e-6);
  const s = v * m > 1 ? 1 / (v * m) : 1;
  out[0][k] = Math.max(0, v * cr * s);
  out[1][k] = Math.max(0, v * cg * s);
  out[2][k] = Math.max(0, v * cb * s);
}

// ------------------------------------------------------------------- encode
/** Linear float RGB planes → interleaved sRGB-encoded 8-bit, with ±0.5 LSB triangular dither. */
function toSrgb8(planes: readonly Float32Array[], w: number, h: number): Buffer {
  const buf = Buffer.alloc(w * h * 3);
  let seed = 0x9e3779b9;
  const rand = () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (seed >>> 0) / 4294967296;
  };
  for (let k = 0; k < w * h; k++) {
    for (let c = 0; c < 3; c++) {
      const e = linearToSrgb((planes[c] as Float32Array)[k] as number) * 255;
      buf[k * 3 + c] = Math.min(255, Math.max(0, Math.round(e + (rand() - rand()) * 0.5)));
    }
  }
  return buf;
}

await mkdir(WORK_DIR, { recursive: true });
await mkdir(OUT_DIR, { recursive: true });
const hi8 = toSrgb8(out, W, H);
const mid = out.map((p) => downsample(p, W, H, 2));
const mid8 = toSrgb8(mid, W / 2, H / 2);
const lo = out.map((p) => downsample(p, W, H, 4));
const lo8 = toSrgb8(lo, W / 4, H / 4);
const raw = (w: number, h: number) => ({ raw: { width: w, height: h, channels: 3 as const } });
await sharp(mid8, raw(W / 2, H / 2))
  .png({ compressionLevel: 6 })
  .toFile(join(WORK_DIR, "milkyway-4096.png"));
await sharp(lo8, raw(W / 4, H / 4))
  .png({ compressionLevel: 6 })
  .toFile(join(WORK_DIR, "milkyway-2048.png"));
const webp = { quality: 95, smartSubsample: true, effort: 6 } as const;
await sharp(hi8, raw(W, H)).webp(webp).toFile(join(OUT_DIR, "milkyway-hi.v2.webp"));
await sharp(mid8, raw(W / 2, H / 2))
  .webp(webp)
  .toFile(join(OUT_DIR, "milkyway.v2.webp"));
await sharp(lo8, raw(W / 4, H / 4))
  .webp(webp)
  .toFile(join(OUT_DIR, "milkyway-lo.v2.webp"));

const ktxArgs = (src: string, dst: string) => [
  "--format",
  "R8G8B8_SRGB",
  "--assign-tf",
  "srgb",
  "--assign-primaries",
  "bt709",
  "--assign-texcoord-origin",
  "top-left",
  "--encode",
  "uastc",
  "--uastc-quality",
  "2",
  "--uastc-rdo",
  "--uastc-rdo-l",
  "1.0",
  "--zstd",
  "19",
  "--generate-mipmap",
  "--mipmap-filter",
  "lanczos4",
  "--mipmap-wrap",
  "clamp",
  src,
  dst,
];
if (!skipKtx) {
  console.log(`ktx create (KTX-Software v${KTX_VERSION}) …`);
  await ktxCreate(WORK_DIR, ktxArgs("milkyway-4096.png", "milkyway.v2.ktx2"));
  await ktxCreate(WORK_DIR, ktxArgs("milkyway-2048.png", "milkyway-lo.v2.ktx2"));
}

// ------------------------------------------------------------------- preview
if (preview) {
  // 2048 preview (exposure 1, sRGB display) with reference markers (galactic plane b = 0 every 5°,
  // GC, anticentre, LMC, SMC, Cygnus rift) to check orientation by eye.
  const pw = W / 4;
  const ph = H / 4;
  const img = Buffer.alloc(pw * ph * 3);
  for (let k = 0; k < pw * ph; k++) {
    for (let c = 0; c < 3; c++) {
      img[k * 3 + c] = Math.round(linearToSrgb(((lo[c] as Float32Array)[k] as number) * 1) * 255);
    }
  }
  const mark = (ra: number, dec: number, col: [number, number, number], r = 3) => {
    const ci = Math.floor((ra / 360) * pw);
    const cj = Math.floor(((90 - dec) / 180) * ph);
    for (let dj = -r; dj <= r; dj++) {
      for (let di = -r; di <= r; di++) {
        if (Math.abs(di) !== r && Math.abs(dj) !== r) continue;
        const i = (ci + di + pw) % pw;
        const j = cj + dj;
        if (j < 0 || j >= ph) continue;
        img.set(col, (j * pw + i) * 3);
      }
    }
  };
  for (let l = 0; l < 360; l += 5) {
    const p = galacticToEquatorial(l, 0);
    mark(p.ra, p.dec, [0, 160, 255], 1);
  }
  mark(266.405, -28.936, [255, 0, 0], 6); // Galactic centre (Sgr A*)
  const ac = galacticToEquatorial(180, 0);
  mark(ac.ra, ac.dec, [255, 0, 255], 6); // anticentre
  mark(80.894, -69.756, [0, 255, 0], 8); // LMC
  mark(13.187, -72.829, [0, 255, 0], 6); // SMC
  mark(305, 40, [255, 255, 0], 6); // Cygnus rift (approx.)
  await sharp(img, raw(pw, ph)).png().toFile(join(WORK_DIR, "preview.png"));
  console.log(`preview: ${join(WORK_DIR, "preview.png")}`);
}

const size = async (f: string) => `${((await stat(join(OUT_DIR, f))).size / 1024).toFixed(0)} KiB`;
console.log(
  `milkyway: ρ_ref = ${rhoRef.toPrecision(4)} (HiPS density units), γ = ${GAMMA}, floor ${floor.toPrecision(3)}`,
);
for (const f of ["milkyway-hi.v2.webp", "milkyway.v2.webp", "milkyway-lo.v2.webp"]) {
  console.log(`${f.padEnd(22)} ${await size(f)}`);
}
