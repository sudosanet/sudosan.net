/**
 * pnpm data:constellations [--refresh]
 * d3-celestial constellation figures + names → public/data/constellations.v2.json.
 * Source: https://github.com/ofrohn/d3-celestial (BSD-3-Clause, © 2015 Olaf Frohn), pinned commit.
 * Output: RA/Dec J2000 in degrees (RA 0–360), rounded to 0.01°; IAU (Latin), English + Japanese names and the
 * label anchor (d3-celestial "display" centre).
 */
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import type { ConstellationFile } from "../src/sky/data/constellations.ts";
import { cachedDownload, ROOT, wantRefresh } from "./lib/cache.ts";
import { kib, r2 } from "./lib/util.ts";

const COMMIT = "7e720a3de062059d4c5400a379146a601d9010e0";
const BASE = `https://raw.githubusercontent.com/ofrohn/d3-celestial/${COMMIT}/data`;

type Feature<P, G> = { id: string; properties: P; geometry: G };
type NameProps = { name: string; en: string; ja?: string; display?: [number, number, number] };
type LineGeom = { type: "MultiLineString"; coordinates: [number, number][][] };

/**
 * Latin names: d3-celestial's `name` is the IAU spelling (its `la` field uses classical forms such
 * as "Ursa Maior"), except Corona Australis. Both halves of Serpens share the id "Ser" (and so one
 * name entry), so both are labelled with the constellation's name.
 */
const IAU_NAME_FIX: Record<string, string> = { CrA: "Corona Australis", Ser: "Serpens" };

const ra360 = (lon: number) => (lon < 0 ? lon + 360 : lon);

const names = JSON.parse(
  (
    await cachedDownload(
      `${BASE}/constellations.json`,
      `d3c-${COMMIT}/constellations.json`,
      wantRefresh,
    )
  ).toString(),
) as { features: Feature<NameProps, unknown>[] };
const lines = JSON.parse(
  (
    await cachedDownload(
      `${BASE}/constellations.lines.json`,
      `d3c-${COMMIT}/constellations.lines.json`,
      wantRefresh,
    )
  ).toString(),
) as { features: Feature<unknown, LineGeom>[] };

const byId = new Map(names.features.map((f) => [f.id, f.properties]));
const out: ConstellationFile = { v: 2, constellations: [] };
for (const f of lines.features) {
  const p = byId.get(f.id);
  if (!p) throw new Error(`no name for ${f.id}`);
  const segs = f.geometry.coordinates.map((ls) =>
    ls.map(([lon, lat]) => [r2(ra360(lon)), r2(lat)] as [number, number]),
  );
  const d = p.display;
  out.constellations.push({
    id: f.id,
    en: p.en,
    ja: p.ja ?? p.en,
    la: IAU_NAME_FIX[f.id] ?? p.name,
    label: d ? [r2(ra360(d[0])), r2(d[1])] : segs[0][0],
    lines: segs,
  });
}
const json = JSON.stringify(out);
await writeFile(join(ROOT, "public", "data", "constellations.v2.json"), json);
console.log(
  `constellations.v2.json: ${out.constellations.length} figures, ${kib(json.length)}, ${kib(gzipSync(json).length)} gz`,
);
