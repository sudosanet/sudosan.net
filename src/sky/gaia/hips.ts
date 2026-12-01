/**
 * HiPS catalogue tile geometry for the Gaia DR3 deep zoom (SPEC §5.7, §9). Pure; no three.js.
 *
 * Source: CDS HiPS catalogue `CDS/I/355/gaiadr3` (MocServer record, checked 2026-12-01):
 *   hips_service_url = https://hipscat.cds.unistra.fr/HiPSCatService/I/355/gaiadr3
 *   hips_order_min = 1, hips_order = 11, hips_frame = equatorial (ICRS), hips_tile_format = tsv,
 *   hips_status = "public master unclonable" (→ fetched by the browser, never mirrored).
 *
 * HiPS 1.0 (IVOA REC 2017-05-19) §4.5, catalogue HiPS: tile `Norder{k}/Dir{D}/Npix{n}.tsv`
 * with D = ⌊n/10000⌋·10000, HEALPix NESTED. Tiles are hierarchical and DISJOINT: order k holds
 * the next-brightest sources of its cell that are not already in the order-(k−1) parent (the
 * CDS builder sorts by G). A complete view at order k therefore needs every ancestor tile
 * (orders 1…k) of the visible cells. Measured on the published Allsky files: order 1 = 2 963
 * rows (G 1.7–7.9, 16–514 per tile), order 2 = 6 014 rows (G 2.8–8.7, 8–446 per tile),
 * no source id shared between them.
 */
import {
  max_pixrad,
  order2nside,
  pix2vec_nest,
  query_disc_inclusive_nest,
  type V3,
} from "@hscmap/healpix";
import { DEG } from "../astro/coords";

export const GAIA_HIPS_URL = "https://hipscat.cds.unistra.fr/HiPSCatService/I/355/gaiadr3";
export const HIPS_ORDER_MIN = 1;
export const HIPS_ORDER_MAX = 11;
/** Upper bound on cells at the chosen order covering the view (SPEC: "~10–40 tiles"). */
export const MAX_VIEW_TILES = 40;

export interface TileRef {
  order: number;
  npix: number;
}

export const tileKey = (order: number, npix: number): string => `${order}/${npix}`;

export function tileUrl(base: string, order: number, npix: number): string {
  const dir = Math.floor(npix / 10000) * 10000;
  return `${base}/Norder${order}/Dir${dir}/Npix${npix}.tsv`;
}

/** NESTED index of the order-`to` ancestor of (order, npix). */
export function ancestor(order: number, npix: number, to: number): number {
  return Math.floor(npix / 4 ** (order - to));
}

/**
 * Angular radius (rad) of the disc circumscribing a perspective view: half the diagonal FOV,
 * plus a small margin for refraction near the horizon and camera motion between selections.
 */
export function viewRadius(fovDeg: number, aspect: number): number {
  const tv = Math.tan((fovDeg * DEG) / 2);
  const th = tv * Math.max(aspect, 1e-3);
  return Math.min(Math.atan(Math.hypot(tv, th)) * 1.15 + 0.15 * DEG, 80 * DEG);
}

/** NESTED cells at `order` touching the disc (center: EQJ/ICRS unit vector, radius rad). */
export function tilesInDisc(order: number, center: V3, radius: number): number[] {
  const out: number[] = [];
  query_disc_inclusive_nest(order2nside(order), center, radius, (p) => {
    out.push(p);
  });
  return out;
}

/**
 * Deepest order (≤ hips_order) whose cells covering the disc number at most `maxTiles`.
 * Returns the order and its cells (16:9 view): FOV 19° → order 2, 10° → 3, 5° → 4, 2° → 5,
 * 1° → 6, 0.5° → 7.
 */
export function selectView(
  center: V3,
  radius: number,
  maxTiles = MAX_VIEW_TILES,
): { order: number; cells: number[] } {
  let best = { order: HIPS_ORDER_MIN, cells: tilesInDisc(HIPS_ORDER_MIN, center, radius) };
  for (let k = HIPS_ORDER_MIN + 1; k <= HIPS_ORDER_MAX; k++) {
    const cells = tilesInDisc(k, center, radius);
    if (cells.length > maxTiles) break;
    best = { order: k, cells };
  }
  return best;
}

/** What the selector needs to know about an already-loaded tile. */
export interface TileState {
  /** Faintest G in the tile (−∞ when empty). */
  maxG: number;
  /** True when the tile holds every source of its cell (no deeper tiles), incl. 404 tiles. */
  complete: boolean;
}

/** Descend into a cell's children only while the parent is not already fainter than this. */
export const DESCEND_MARGIN_G = 1.0;

/**
 * Tiles needed for a view, ancestors first (fetch priority), each order sorted by distance to
 * the view centre. A child is required only when its parent is loaded, incomplete and its
 * faintest source is still brighter than `limG + DESCEND_MARGIN_G` — deeper tiles would only
 * add sources below the current limiting magnitude. (Heuristic: the CDS builder also spreads
 * sources spatially, so a child can occasionally hold a slightly brighter star than its
 * parent's faintest; the 1-mag margin covers that.)
 */
export function requiredTiles(
  order: number,
  cells: readonly number[],
  center: V3,
  limG: number,
  state: (order: number, npix: number) => TileState | undefined,
): TileRef[] {
  const out: TileRef[] = [];
  for (let o = HIPS_ORDER_MIN; o <= order; o++) {
    const set = new Set<number>();
    for (const c of cells) set.add(ancestor(order, c, o));
    const level: { npix: number; d: number }[] = [];
    for (const p of set) {
      if (o > HIPS_ORDER_MIN) {
        const parent = state(o - 1, Math.floor(p / 4));
        if (!parent || parent.complete || parent.maxG >= limG + DESCEND_MARGIN_G) continue;
      }
      const v = pix2vec_nest(order2nside(o), p);
      level.push({ npix: p, d: -(v[0] * center[0] + v[1] * center[1] + v[2] * center[2]) });
    }
    level.sort((a, b) => a.d - b.d);
    for (const l of level) out.push({ order: o, npix: l.npix });
  }
  return out;
}

/** Bounding cap of a tile: centre unit vector and max centre-to-corner angle (rad). */
export function tileCap(order: number, npix: number): { center: V3; radius: number } {
  const nside = order2nside(order);
  return { center: pix2vec_nest(nside, npix), radius: max_pixrad(nside) };
}
