/**
 * Parsers for IANA tzdata tables (zone1970.tab, zone.tab, backward). Pure; the input is
 * untrusted text and is only ever parsed as data.
 */
import { r2 } from "./util.ts";

export interface City {
  name: string;
  lat: number;
  lon: number;
}

/** ISO 6709 sign-degrees-minutes[-seconds] → decimal degrees. */
export function iso6709(part: string, degDigits: number): number {
  const m = new RegExp(`^([+-])(\\d{${degDigits}})(\\d{2})(\\d{2})?$`).exec(part);
  if (!m) throw new Error(`bad ISO 6709 component: ${part}`);
  const [, sign, d, mm, ss] = m;
  const v = Number(d) + Number(mm) / 60 + Number(ss ?? 0) / 3600;
  return sign === "-" ? -v : v;
}

/** "+3541+13946" → { lat, lon } (decimal degrees). */
export function parseCoords(c: string): { lat: number; lon: number } {
  const m = /^([+-]\d+)([+-]\d+)$/.exec(c);
  if (!m?.[1] || !m[2]) throw new Error(`bad coordinates: ${c}`);
  return { lat: iso6709(m[1], 2), lon: iso6709(m[2], 3) };
}

/** "America/Argentina/Buenos_Aires" → "Buenos Aires". */
export const cityName = (tz: string) => (tz.split("/").pop() ?? tz).replaceAll("_", " ");

/** Parse a zone*.tab file: columns codes, coordinates, TZ, [comments]. */
export function parseTab(text: string): [string, City][] {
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

/** `backward`: "Link<TAB>TARGET<TAB>LINK-NAME [# comment]" → [target, link] pairs. */
export function parseBackward(text: string): [string, string][] {
  const links: [string, string][] = [];
  for (const line of text.split("\n")) {
    const f = line.replace(/#.*/, "").trim().split(/\s+/);
    if (f[0] === "Link" && f[1] && f[2]) links.push([f[1], f[2]]);
  }
  return links;
}

/** Add every link whose target is known (chains resolved iteratively). Returns how many. */
export function resolveLinks(map: Map<string, City>, links: readonly [string, string][]): number {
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
  return added;
}
