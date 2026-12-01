import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { GAIA_MIN_V, parseHipsTsv } from "../../src/sky/gaia/parse.ts";
import { gToV } from "../../src/sky/gaia/photometry.ts";

// Real CDS HiPS rows (I/355/gaiadr3, order 2, Npix 130; full ~250-column VizieR layout).
const text = readFileSync(new URL("../fixtures/gaia/Norder2-Npix130.tsv", import.meta.url), "utf8");
const DEG = Math.PI / 180;

describe("HiPS TSV parsing (SPEC §5.7)", () => {
  const t = parseHipsTsv(text, 2, 130);

  it("keeps only sources fainter than the HYG limit (V ≥ 6.5)", () => {
    expect(t.maxG).toBeCloseTo(7.002337, 5);
    expect(t.count).toBeGreaterThan(5);
    expect(t.count).toBeLessThan(21);
    for (let i = 0; i < t.count; i++) {
      expect(t.a0[i * 4 + 3]).toBeGreaterThanOrEqual(GAIA_MIN_V);
      expect(t.a0[i * 4 + 3]).toBeCloseTo(gToV(t.g[i], t.bpRp[i]), 5);
    }
    expect(t.sourceId).not.toContain("4695167130257543424"); // G 4.11, drawn by HYG
    expect(t.a0.length).toBe(t.count * 4);
    expect(t.a1.length).toBe(t.count * 2);
    expect(t.complete).toBe(false);
  });

  it("reads source_id, RA/Dec, G, BP−RP, parallax by column name", () => {
    const i = t.sourceId.indexOf("4692216350286122368");
    expect(i).toBeGreaterThanOrEqual(0);
    expect(t.ra[i]).toBeCloseTo(19.93897369178, 9);
    expect(t.dec[i]).toBeCloseTo(-68.89766227274, 9);
    expect(t.g[i]).toBeCloseTo(6.95376, 5);
    expect(t.bpRp[i]).toBeCloseTo(0.644448, 5);
    expect(t.plx[i]).toBeCloseTo(17.8888, 4);
    // At the reference epoch the unit vector is exactly (ra, dec).
    const x = Math.cos(t.dec[i] * DEG) * Math.cos(t.ra[i] * DEG);
    expect(t.a0[i * 4]).toBeCloseTo(x, 6);
    const lut = t.a1[i * 2];
    expect(lut).toBeGreaterThan(0);
    expect(lut).toBeLessThan(1);
  });

  it("propagates proper motion from 2016.0", () => {
    const t2 = parseHipsTsv(text, 2, 130, { epoch: 2026 });
    const i = t2.sourceId.indexOf("4692216350286122368"); // pmDE +120 mas/yr
    const dz = t2.a0[i * 4 + 2] - t.a0[i * 4 + 2];
    // 10 yr × 120 mas/yr = 1.2″ north → Δz ≈ cosδ · 1.2″
    const expected = Math.cos(t.dec[i] * DEG) * 1.20355 * (DEG / 3600);
    expect(dz).toBeCloseTo(expected, 6); // Float32 storage
  });

  it("handles comments, completeness and missing fields", () => {
    const tsv = [
      "# Completeness = 2/2",
      "source_id\tra\tdec\tphot_g_mean_mag\tbp_rp\tparallax",
      "1\t10\t20\t12.5\t\t",
      "2\t10.1\t20.1\t\t1.0\t3",
      "3\t10.2\t20.2\t13.0\t2.0\t1.5",
      "",
    ].join("\n");
    const p = parseHipsTsv(tsv, 5, 7);
    expect(p.complete).toBe(true);
    expect(p.count).toBe(2);
    expect(p.sourceId).toEqual(["1", "3"]);
    expect(Number.isNaN(p.bpRp[0])).toBe(true);
    expect(Number.isNaN(p.plx[0])).toBe(true);
    expect(p.maxG).toBe(13);
    expect(parseHipsTsv("", 1, 0).count).toBe(0);
  });
});
