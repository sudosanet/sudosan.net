/**
 * pnpm data:stars [--refresh]
 * HYG Database v4.1 → public/data/stars.v1.bin + public/data/starnames.v1.json (SPEC §8), plus
 * public/data/stars-faint.v1.bin: 6.5 < mag ≤ FAINT_LIMIT, compact, no names (photographic look).
 * Both binaries also get a .gz copy.
 * Source: https://github.com/astronexus/HYG-Database (CC BY-SA 4.0).
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { parse } from "csv-parse/sync";
import {
  encodeFaintStars,
  encodeStars,
  type FaintStar,
  STARS_DEFAULT_BV,
  type StarNameEntry,
  type StarRecord,
} from "../src/sky/data/stars-format.ts";
import { cachedDownload, ROOT, wantRefresh } from "./lib/cache.ts";
import { kib, raDecToVec } from "./lib/util.ts";

/** Pinned: last commit touching hygdata_v41.csv (2024-08-17), so rebuilds are reproducible. */
const HYG_COMMIT = "3bf37f4b2d5460e1278286320d1d62fab9b493c1";
const HYG_URL = `https://raw.githubusercontent.com/astronexus/HYG-Database/${HYG_COMMIT}/hyg/CURRENT/hygdata_v41.csv`;
const MAG_LIMIT = 6.5;
const FAINT_LIMIT = 8.0;
const OUT_DIR = join(ROOT, "public", "data");

type Row = Record<string, string>;

const num = (s: string | undefined): number | undefined => {
  if (s === undefined || s.trim() === "") return undefined;
  const n = Number(s);
  return Number.isFinite(n) ? n : undefined;
};
const str = (s: string | undefined): string | undefined => {
  const t = s?.trim();
  return t ? t : undefined;
};
const round = (n: number, d: number) => Math.round(n * 10 ** d) / 10 ** d;

const csv = await cachedDownload(HYG_URL, `hyg/${HYG_COMMIT}/hygdata_v41.csv`, wantRefresh);
const rows: Row[] = parse(csv, { columns: true, skip_empty_lines: true });

interface Star extends StarRecord {
  name: StarNameEntry;
}

const stars: Star[] = [];
const faint: FaintStar[] = [];
for (const r of rows) {
  if (r.id === "0" || r.proper === "Sol") continue;
  const mag = num(r.mag);
  const raH = num(r.ra);
  const decD = num(r.dec);
  if (mag === undefined || raH === undefined || decD === undefined || mag > FAINT_LIMIT) continue;
  if (mag > MAG_LIMIT) {
    faint.push({ raDeg: raH * 15, decDeg: decD, mag, bv: num(r.ci) ?? STARS_DEFAULT_BV });
    continue;
  }
  const ra = (raH * 15 * Math.PI) / 180; // HYG ra is in hours
  const dec = (decD * Math.PI) / 180;
  const name: StarNameEntry = {};
  const proper = str(r.proper);
  const bf = str(r.bf);
  const hip = num(r.hip);
  const spect = str(r.spect);
  const dist = num(r.dist);
  if (proper) name.proper = proper;
  if (bf) name.bf = bf;
  if (hip) name.hip = hip;
  if (spect) name.spect = spect;
  // HYG: dist ≥ 100000 means missing/dubious parallax.
  if (dist !== undefined && dist > 0 && dist < 100000) {
    name.pc = round(dist, 2);
    name.ly = round(dist * 3.261564, 1);
  }
  const [x, y, z] = raDecToVec(ra, dec);
  stars.push({
    x,
    y,
    z,
    mag,
    bv: num(r.ci) ?? STARS_DEFAULT_BV,
    pmRa: num(r.pmra) ?? 0, // μα·cosδ, mas/yr (Hipparcos convention)
    pmDec: num(r.pmdec) ?? 0,
    name,
  });
}
stars.sort((a, b) => a.mag - b.mag);
faint.sort((a, b) => a.mag - b.mag);
const faintBin = Buffer.from(encodeFaintStars(faint));

const bin = Buffer.from(encodeStars(stars));
const names = JSON.stringify(stars.map((s) => s.name));

await mkdir(OUT_DIR, { recursive: true });
await writeFile(join(OUT_DIR, "stars.v1.bin"), bin);
await writeFile(join(OUT_DIR, "starnames.v1.json"), names);
await writeFile(join(OUT_DIR, "stars-faint.v1.bin"), faintBin);
// gzip copies, decompressed in the browser (src/sky/prefetch.ts): the CDN does not compress
// application/octet-stream.
await writeFile(join(OUT_DIR, "stars.v1.bin.gz"), gzipSync(bin, { level: 9 }));
await writeFile(join(OUT_DIR, "stars-faint.v1.bin.gz"), gzipSync(faintBin, { level: 9 }));

console.log(`stars: ${stars.length} (mag ≤ ${MAG_LIMIT}), brightest ${stars[0]?.name.proper}`);
console.log(
  `stars.v1.bin       ${kib(bin.length)} raw, ${kib(gzipSync(bin, { level: 9 }).length)} gz`,
);
console.log(
  `stars-faint.v1.bin ${faint.length} stars (${MAG_LIMIT} < mag ≤ ${FAINT_LIMIT}), ${kib(faintBin.length)} raw, ${kib(gzipSync(faintBin, { level: 9 }).length)} gz`,
);
console.log(
  `starnames.v1.json  ${kib(Buffer.byteLength(names))} raw, ${kib(gzipSync(names, { level: 9 }).length)} gz`,
);
