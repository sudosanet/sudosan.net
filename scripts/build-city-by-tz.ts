/**
 * pnpm data:tz [--refresh]
 * IANA tzdata → public/data/city-by-tz.json: { "Asia/Tokyo": { name, lat, lon }, … } (SPEC §8).
 * Source: https://data.iana.org/time-zones/releases/tzdata<TZDATA_VERSION>.tar.gz (public domain).
 *
 * Precedence: zone1970.tab (canonical zones) > zone.tab (per-country zones that are now
 * links, e.g. Europe/Oslo, keep their own city coordinates) > `backward` links
 * (e.g. Asia/Calcutta → Asia/Kolkata, US/Pacific → America/Los_Angeles) inheriting the
 * target's entry.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { x as untar } from "tar";
import { CACHE_DIR, cachedDownload, ROOT, wantRefresh } from "./lib/cache.ts";
import { r2 } from "./lib/util.ts";

/** Pinned tzdata release; bump deliberately (`pnpm data:tz`) when IANA publishes a new one. */
const TZDATA_VERSION = "2026f";
const TZDATA_URL = `https://data.iana.org/time-zones/releases/tzdata${TZDATA_VERSION}.tar.gz`;
const FILES = ["version", "zone1970.tab", "zone.tab", "backward"];
const OUT = join(ROOT, "public", "data", "city-by-tz.json");
const EXTRACT_DIR = join(CACHE_DIR, "tzdata");

interface City {
  name: string;
  lat: number;
  lon: number;
}

const TZDATA_FILE = `tzdata${TZDATA_VERSION}.tar.gz`;
await cachedDownload(TZDATA_URL, TZDATA_FILE, wantRefresh);
await mkdir(EXTRACT_DIR, { recursive: true });
// Extract only the plain-text tables we parse; nothing from the archive is executed.
await untar({
  file: join(CACHE_DIR, TZDATA_FILE),
  cwd: EXTRACT_DIR,
  filter: (p) => FILES.includes(p.replace(/^\.\//, "")),
});
const read = (f: string) => readFile(join(EXTRACT_DIR, f), "utf8");

/** ISO 6709 sign-degrees-minutes[-seconds] → decimal degrees. */
function iso6709(part: string, degDigits: number): number {
  const m = new RegExp(`^([+-])(\\d{${degDigits}})(\\d{2})(\\d{2})?$`).exec(part);
  if (!m) throw new Error(`bad ISO 6709 component: ${part}`);
  const [, sign, d, mm, ss] = m;
  const v = Number(d) + Number(mm) / 60 + Number(ss ?? 0) / 3600;
  return sign === "-" ? -v : v;
}

function parseCoords(c: string): { lat: number; lon: number } {
  const m = /^([+-]\d+)([+-]\d+)$/.exec(c);
  if (!m?.[1] || !m[2]) throw new Error(`bad coordinates: ${c}`);
  return { lat: iso6709(m[1], 2), lon: iso6709(m[2], 3) };
}

const cityName = (tz: string) => (tz.split("/").pop() ?? tz).replaceAll("_", " ");

/** Parse a zone*.tab file: columns codes, coordinates, TZ, [comments]. */
function parseTab(text: string): [string, City][] {
  const out: [string, City][] = [];
  for (const line of text.split("\n")) {
    if (!line || line.startsWith("#")) continue;
    const [, coords, tz] = line.split("\t");
    if (!coords || !tz) continue;
    const { lat, lon } = parseCoords(coords);
    out.push([tz, { name: cityName(tz), lat: r2(lat), lon: r2(lon) }]);
  }
  return out;
}

const map = new Map<string, City>(parseTab(await read("zone1970.tab")));
const canonical = map.size;
for (const [tz, city] of parseTab(await read("zone.tab"))) if (!map.has(tz)) map.set(tz, city);
const fromZoneTab = map.size - canonical;

// backward: "Link<TAB>TARGET<TAB>LINK-NAME [# comment]". Resolve chains iteratively.
const links: [string, string][] = [];
for (const line of (await read("backward")).split("\n")) {
  const f = line.replace(/#.*/, "").trim().split(/\s+/);
  if (f[0] === "Link" && f[1] && f[2]) links.push([f[1], f[2]]);
}
let added = 0;
for (let pass = 0, changed = true; changed && pass < 5; pass++) {
  changed = false;
  for (const [target, link] of links) {
    const t = map.get(target);
    if (t && !map.has(link)) {
      map.set(link, t);
      added++;
      changed = true;
    }
  }
}

const sorted = Object.fromEntries([...map].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
await mkdir(join(ROOT, "public", "data"), { recursive: true });
await writeFile(OUT, `${JSON.stringify(sorted)}\n`);
const version = (await read("version")).trim();
if (version !== TZDATA_VERSION)
  throw new Error(`tzdata archive is ${version}, expected ${TZDATA_VERSION}`);
console.log(
  `tzdata ${version}: ${canonical} zone1970 + ${fromZoneTab} zone.tab + ${added} backward links = ${map.size} → ${OUT}`,
);
