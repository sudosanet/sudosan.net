/**
 * MPC `CometEls.txt` parser (SPEC §8 Comets). Pure: no I/O.
 *
 * VERIFY (2026-12): https://www.minorplanetcenter.net/iau/MPCORB/CometEls.txt uses the
 * "Ephemerides and Orbital Elements Format" of
 * https://www.minorplanetcenter.net/iau/info/CometOrbitFormat.html (1-based columns):
 *    1-4 periodic number, 5 orbit type, 6-12 packed provisional designation,
 *   15-18 perihelion year, 20-21 month, 23-29 day (TT, f7.4), 31-39 q (au),
 *   42-49 e, 52-59 ω, 62-69 Ω, 72-79 i (J2000, deg), 82-89 epoch yyyymmdd,
 *   92-95 H (f4.1), 97-100 K (f4.0), 103-158 designation and name, 160-168 reference.
 */
import type { CometElements } from "../../sky/data/feeds.ts";

export const MPC_COMETELS_URL = "https://www.minorplanetcenter.net/iau/MPCORB/CometEls.txt";
export const COMET_MIN_REFETCH_MS = 20 * 60 * 60 * 1000;
/** Drop comets whose perihelion is further than this from "now" (payload size). */
export const COMET_MAX_PERIHELION_YEARS = 10;

const DAY_MS = 86_400_000;
const YEAR_MS = 365.25 * DAY_MS;

/** 1-based inclusive column slice, trimmed. */
const col = (line: string, from: number, to: number) => line.slice(from - 1, to).trim();

function num(s: string): number | null {
  if (s === "") return null;
  const v = Number(s);
  return Number.isFinite(v) ? v : null;
}

/** "C/2023 A3 (Tsuchinshan-ATLAS)" → "C/2023 A3"; "73P-BT/Schwassmann-Wachmann" → "73P-BT". */
export function cometDesignation(name: string): string {
  const numbered = /^(\d+[A-Z](?:-[A-Z]+)?)\//.exec(name);
  if (numbered?.[1]) return numbered[1];
  const paren = name.indexOf(" (");
  return paren > 0 ? name.slice(0, paren) : name;
}

/** Perihelion year/month/fractional day (TT) → ISO string, rounded to the second. */
export function perihelionIso(year: number, month: number, day: number): string {
  const ms = Date.UTC(year, month - 1, 1) + (day - 1) * DAY_MS;
  return new Date(Math.round(ms / 1000) * 1000).toISOString();
}

/** Parse one line; null if it is malformed or lacks H/K. */
export function parseCometLine(line: string): CometElements | null {
  if (line.length < 102) return null;
  const year = num(col(line, 15, 18));
  const month = num(col(line, 20, 21));
  const day = num(col(line, 23, 29));
  const q = num(col(line, 31, 39));
  const e = num(col(line, 42, 49));
  const peri = num(col(line, 52, 59));
  const node = num(col(line, 62, 69));
  const incl = num(col(line, 72, 79));
  const H = num(col(line, 92, 95));
  const K = num(col(line, 97, 100));
  const name = col(line, 103, 158);
  if (
    year === null ||
    month === null ||
    day === null ||
    q === null ||
    e === null ||
    peri === null ||
    node === null ||
    incl === null ||
    H === null ||
    K === null ||
    name === ""
  )
    return null;
  if (month < 1 || month > 12 || day < 0 || day >= 32 || q <= 0 || e < 0) return null;
  return {
    designation: cometDesignation(name),
    name,
    perihelion: perihelionIso(year, month, day),
    q,
    e,
    peri,
    node,
    incl,
    H,
    K,
  };
}

/** Parse the whole file, keeping comets with perihelion within ±maxYears of `now`. */
export function parseCometEls(
  text: string,
  now: Date,
  maxYears = COMET_MAX_PERIHELION_YEARS,
): CometElements[] {
  const limit = maxYears * YEAR_MS;
  const out: CometElements[] = [];
  for (const line of text.split(/\r?\n/)) {
    const c = parseCometLine(line);
    if (c && Math.abs(Date.parse(c.perihelion) - now.getTime()) <= limit) out.push(c);
  }
  return out;
}
