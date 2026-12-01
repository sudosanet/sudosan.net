import { pix2vec_nest, vec2pix_nest } from "@hscmap/healpix";
import { describe, expect, it } from "vitest";
import {
  ancestor,
  HIPS_ORDER_MAX,
  MAX_VIEW_TILES,
  requiredTiles,
  selectView,
  type TileState,
  tilesInDisc,
  tileUrl,
  viewRadius,
} from "../../src/sky/gaia/hips.ts";

const DEG = Math.PI / 180;
const radec = (ra: number, dec: number): [number, number, number] => [
  Math.cos(dec * DEG) * Math.cos(ra * DEG),
  Math.cos(dec * DEG) * Math.sin(ra * DEG),
  Math.sin(dec * DEG),
];

describe("HiPS tile geometry (SPEC §5.7)", () => {
  it("tile URL follows Norder/Dir/Npix with Dir = ⌊n/10000⌋·10000", () => {
    expect(tileUrl("https://x/h", 3, 130)).toBe("https://x/h/Norder3/Dir0/Npix130.tsv");
    expect(tileUrl("https://x/h", 8, 123456)).toBe("https://x/h/Norder8/Dir120000/Npix123456.tsv");
  });

  it("ancestor is the NESTED parent chain", () => {
    expect(ancestor(3, 130, 2)).toBe(32);
    expect(ancestor(3, 130, 1)).toBe(8);
    expect(ancestor(5, 130, 5)).toBe(130);
    const v = radec(83.8, -5.4);
    expect(ancestor(9, vec2pix_nest(2 ** 9, v), 4)).toBe(vec2pix_nest(2 ** 4, v));
  });

  it("view radius is the half diagonal (+ margin)", () => {
    const r = viewRadius(10, 16 / 9);
    const halfDiag = Math.atan(Math.hypot(Math.tan(5 * DEG), Math.tan(5 * DEG) * (16 / 9)));
    expect(r).toBeGreaterThan(halfDiag);
    expect(r).toBeLessThan(halfDiag * 1.2 + 0.5 * DEG);
  });

  it("order grows with zoom and keeps ≤ MAX_VIEW_TILES cells", () => {
    const c = radec(83.8, -5.4); // Orion nebula
    const orders: number[] = [];
    for (const fov of [19, 10, 5, 2, 1, 0.5]) {
      const v = selectView(c, viewRadius(fov, 16 / 9));
      expect(v.cells.length).toBeLessThanOrEqual(MAX_VIEW_TILES);
      expect(v.cells.length).toBeGreaterThan(0);
      // The centre cell is always included.
      expect(v.cells).toContain(vec2pix_nest(2 ** v.order, c));
      orders.push(v.order);
    }
    expect(orders[0]).toBeGreaterThanOrEqual(2);
    for (let i = 1; i < orders.length; i++) expect(orders[i]).toBeGreaterThanOrEqual(orders[i - 1]);
    expect(orders.at(-1)).toBeGreaterThanOrEqual(6);
    expect(orders.at(-1)).toBeLessThanOrEqual(HIPS_ORDER_MAX);
  });

  it("disc query covers the whole disc (all cells within radius are returned)", () => {
    const c = radec(10, 40);
    const r = 3 * DEG;
    const cells = new Set(tilesInDisc(6, c, r));
    for (let i = 0; i < 12 * 4 ** 6; i++) {
      const v = pix2vec_nest(2 ** 6, i);
      const d = Math.acos(Math.min(1, v[0] * c[0] + v[1] * c[1] + v[2] * c[2]));
      if (d < r) expect(cells.has(i)).toBe(true);
    }
  });

  it("required tiles: ancestors first, children only below incomplete & bright parents", () => {
    const c = radec(200, 30);
    const { order, cells } = selectView(c, viewRadius(5, 1.5));
    expect(order).toBeGreaterThanOrEqual(4);
    // Nothing loaded yet → only order-1 tiles are requested.
    const first = requiredTiles(order, cells, c, 12, () => undefined);
    expect(first.every((t) => t.order === 1)).toBe(true);
    expect(first.length).toBeGreaterThan(0);

    // Everything loaded with bright tiles → full chain down to `order`.
    const bright: TileState = { maxG: 8, complete: false };
    const all = requiredTiles(order, cells, c, 12, () => bright);
    for (let o = 1; o <= order; o++) expect(all.some((t) => t.order === o)).toBe(true);
    for (let i = 1; i < all.length; i++)
      expect(all[i].order).toBeGreaterThanOrEqual(all[i - 1].order);
    expect(all.filter((t) => t.order === order).length).toBe(cells.length);

    // Parents already fainter than the limit (or complete) stop the descent.
    const faint = requiredTiles(order, cells, c, 12, (o) =>
      o >= 2 ? { maxG: 14, complete: false } : bright,
    );
    expect(Math.max(...faint.map((t) => t.order))).toBe(2);
    const complete = requiredTiles(order, cells, c, 12, () => ({ maxG: 8, complete: true }));
    expect(complete.every((t) => t.order === 1)).toBe(true);
  });
});
