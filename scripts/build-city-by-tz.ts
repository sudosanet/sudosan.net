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
import { type City, parseBackward, parseTab, resolveLinks } from "./lib/tz.ts";

/** Pinned tzdata release; bump deliberately (`pnpm data:tz`) when IANA publishes a new one. */
const TZDATA_VERSION = "2026f";
const TZDATA_URL = `https://data.iana.org/time-zones/releases/tzdata${TZDATA_VERSION}.tar.gz`;
const FILES = ["version", "zone1970.tab", "zone.tab", "backward"];
const OUT = join(ROOT, "public", "data", "city-by-tz.json");
const EXTRACT_DIR = join(CACHE_DIR, "tzdata");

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
const version = (await read("version")).trim();
if (version !== TZDATA_VERSION)
  throw new Error(`tzdata archive is ${version}, expected ${TZDATA_VERSION}`);

const map = new Map<string, City>(parseTab(await read("zone1970.tab")));
const canonical = map.size;
for (const [tz, city] of parseTab(await read("zone.tab"))) if (!map.has(tz)) map.set(tz, city);
const fromZoneTab = map.size - canonical;

const added = resolveLinks(map, parseBackward(await read("backward")));

const sorted = Object.fromEntries([...map].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
await mkdir(join(ROOT, "public", "data"), { recursive: true });
await writeFile(OUT, `${JSON.stringify(sorted)}\n`);
console.log(
  `tzdata ${version}: ${canonical} zone1970 + ${fromZoneTab} zone.tab + ${added} backward links = ${map.size} → ${OUT}`,
);
