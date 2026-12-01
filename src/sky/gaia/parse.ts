/**
 * Parser for CDS HiPS catalogue tiles (TSV) of Gaia DR3 (SPEC §5.7). Pure; no three.js.
 *
 * Tile layout (HiPS 1.0 §4.5.2; verified on the CDS Allsky files of I/355/gaiadr3):
 *   # Completeness = <rows in this tile>/<rows in the tile's cell, all orders>
 *   <header: tab-separated VizieR column names>
 *   <rows: tab-separated values; empty field = null>
 * The CDS service serves the full VizieR I/355/gaiadr3 row (~250 columns, ≈1.2 kB/row). Used:
 *   Source (source_id), RAdeg/DEdeg (ICRS, epoch 2016.0), pmRA (·cosδ)/pmDE (mas/yr),
 *   Plx (mas), Gmag, BP-RP. Gaia archive names (source_id, ra, dec, …) are accepted too.
 *
 * Positions are propagated linearly from 2016.0 to the requested epoch (tangent plane, as the
 * HYG layer does in its shader) once at parse time; aberration is applied in the shader.
 * Sources whose V estimate is brighter than `minV` (default 6.5) are dropped: the HYG layer
 * draws every star with V ≤ 6.5 (SPEC §8), so keeping them would double-draw the bright stars.
 * (Cut on V rather than G so the hand-over matches HYG's V-limited catalogue for red stars,
 * whose G is up to ~0.5 mag brighter than V.)
 */
import { lutCoord } from "../astro/color";
import { bpRpToTeff, DEFAULT_BP_RP, gToV } from "./photometry";

export const GAIA_REF_EPOCH = 2016.0;
/** HYG (bright-star layer) covers V ≤ 6.5; skip Gaia sources with V estimate brighter. */
export const GAIA_MIN_V = 6.5;

const MAS = 4.84813681109536e-9; // rad per mas
const DEG = Math.PI / 180;

export interface GaiaTile {
  order: number;
  npix: number;
  /** Sources kept (after the bright cut). */
  count: number;
  /** GPU-ready: x, y, z (EQJ unit, at `epoch`), V estimate — 4 per source. */
  a0: Float32Array;
  /** GPU-ready: blackbody LUT coordinate, scintillation seed — 2 per source. */
  a1: Float32Array;
  /** Catalogue values for the info panel (epoch 2016.0 positions, deg). */
  ra: Float64Array;
  dec: Float64Array;
  g: Float32Array;
  /** NaN when missing. */
  bpRp: Float32Array;
  /** mas; NaN when missing. */
  plx: Float32Array;
  sourceId: string[];
  /** Faintest G of ALL rows in the tile (incl. dropped bright ones); −Infinity if empty. */
  maxG: number;
  /** Tile holds every source of its cell → no deeper tiles exist. */
  complete: boolean;
  /** Approximate retained bytes (CPU) for memory accounting. */
  bytes: number;
}

const COLS = {
  id: ["Source", "source_id", "SOURCE_ID"],
  ra: ["RAdeg", "ra", "RA_ICRS"],
  dec: ["DEdeg", "dec", "DE_ICRS"],
  g: ["Gmag", "phot_g_mean_mag"],
  bpRp: ["BP-RP", "bp_rp"],
  plx: ["Plx", "parallax"],
  pmRa: ["pmRA", "pmra"],
  pmDec: ["pmDE", "pmdec"],
} as const;

function findCol(header: string[], names: readonly string[]): number {
  for (const n of names) {
    const i = header.indexOf(n);
    if (i >= 0) return i;
  }
  return -1;
}

const num = (s: string | undefined): number => (s === undefined || s === "" ? Number.NaN : +s);

export interface ParseOptions {
  /** Julian year to propagate positions to (e.g. 2000 + frame.yearsSinceJ2000). */
  epoch?: number;
  /** Drop sources with V < minV (default {@link GAIA_MIN_V}). */
  minV?: number;
}

export function emptyTile(order: number, npix: number): GaiaTile {
  return {
    order,
    npix,
    count: 0,
    a0: new Float32Array(0),
    a1: new Float32Array(0),
    ra: new Float64Array(0),
    dec: new Float64Array(0),
    g: new Float32Array(0),
    bpRp: new Float32Array(0),
    plx: new Float32Array(0),
    sourceId: [],
    maxG: Number.NEGATIVE_INFINITY,
    complete: true,
    bytes: 0,
  };
}

export function parseHipsTsv(
  text: string,
  order: number,
  npix: number,
  opts: ParseOptions = {},
): GaiaTile {
  const epoch = opts.epoch ?? GAIA_REF_EPOCH;
  const minV = opts.minV ?? GAIA_MIN_V;
  const dt = epoch - GAIA_REF_EPOCH;
  const lines = text.split("\n");

  let complete = false;
  let header: string[] | null = null;
  let first = 0;
  for (; first < lines.length; first++) {
    const l = lines[first].replace(/\r$/, "");
    if (l === "") continue;
    if (l.startsWith("#")) {
      const m = /Completeness\s*=\s*(\d+)\s*\/\s*(\d+)/.exec(l);
      if (m) complete = Number(m[1]) >= Number(m[2]);
      continue;
    }
    header = l.split("\t");
    first++;
    break;
  }
  if (!header) return emptyTile(order, npix);

  const ci = {
    id: findCol(header, COLS.id),
    ra: findCol(header, COLS.ra),
    dec: findCol(header, COLS.dec),
    g: findCol(header, COLS.g),
    bpRp: findCol(header, COLS.bpRp),
    plx: findCol(header, COLS.plx),
    pmRa: findCol(header, COLS.pmRa),
    pmDec: findCol(header, COLS.pmDec),
  };
  if (ci.ra < 0 || ci.dec < 0 || ci.g < 0) throw new Error("gaia tile: missing RA/Dec/G columns");

  const cap = lines.length - first;
  const a0 = new Float32Array(cap * 4);
  const a1 = new Float32Array(cap * 2);
  const ra = new Float64Array(cap);
  const dec = new Float64Array(cap);
  const gA = new Float32Array(cap);
  const cA = new Float32Array(cap);
  const pA = new Float32Array(cap);
  const ids: string[] = [];
  let n = 0;
  let maxG = Number.NEGATIVE_INFINITY;

  for (let li = first; li < lines.length; li++) {
    const line = lines[li];
    if (line === "" || line.startsWith("#") || line.startsWith("-")) continue;
    const f = line.split("\t");
    const g = num(f[ci.g]);
    const raDeg = num(f[ci.ra]);
    const decDeg = num(f[ci.dec]);
    if (!Number.isFinite(g) || !Number.isFinite(raDeg) || !Number.isFinite(decDeg)) continue;
    if (g > maxG) maxG = g;
    const c = ci.bpRp >= 0 ? num(f[ci.bpRp]) : Number.NaN;
    const cc = Number.isFinite(c) ? c : DEFAULT_BP_RP;
    const v = gToV(g, cc);
    if (v < minV) continue;

    const a = raDeg * DEG;
    const d = decDeg * DEG;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const cd = Math.cos(d);
    const sd = Math.sin(d);
    let x = cd * ca;
    let y = cd * sa;
    let z = sd;
    const pmA = ci.pmRa >= 0 ? num(f[ci.pmRa]) : Number.NaN;
    const pmD = ci.pmDec >= 0 ? num(f[ci.pmDec]) : Number.NaN;
    if (dt !== 0 && Number.isFinite(pmA) && Number.isFinite(pmD)) {
      // Tangent-plane linear proper motion: e_α = (−sinα, cosα, 0), e_δ = (−sinδcosα, −sinδsinα, cosδ)
      const k = dt * MAS;
      x += (-sa * pmA - sd * ca * pmD) * k;
      y += (ca * pmA - sd * sa * pmD) * k;
      z += cd * pmD * k;
      const r = Math.hypot(x, y, z);
      x /= r;
      y /= r;
      z /= r;
    }
    const id = ci.id >= 0 ? (f[ci.id] ?? "") : "";
    a0[n * 4] = x;
    a0[n * 4 + 1] = y;
    a0[n * 4 + 2] = z;
    a0[n * 4 + 3] = v;
    a1[n * 2] = lutCoord(bpRpToTeff(cc));
    // Deterministic per-source random from the id's low digits (scintillation phase).
    a1[n * 2 + 1] = ((Number(id.slice(-7)) || n) * 0.6180339887) % 1;
    ra[n] = raDeg;
    dec[n] = decDeg;
    gA[n] = g;
    cA[n] = c;
    pA[n] = ci.plx >= 0 ? num(f[ci.plx]) : Number.NaN;
    ids.push(id);
    n++;
  }

  // Trim to the kept count (copies; the oversized scratch arrays become garbage).
  return {
    order,
    npix,
    count: n,
    a0: a0.slice(0, n * 4),
    a1: a1.slice(0, n * 2),
    ra: ra.slice(0, n),
    dec: dec.slice(0, n),
    g: gA.slice(0, n),
    bpRp: cA.slice(0, n),
    plx: pA.slice(0, n),
    sourceId: ids,
    maxG,
    complete,
    bytes: n * (16 + 8 + 16 + 12 + 40),
  };
}
