/**
 * Contract for runtime data feeds (SPEC §8, §10):
 *   cron (src/worker.ts `scheduled`)  →  KV `SKYDATA`  →  `/api/sats.json`, `/api/comets.json`
 *   →  sky engine.
 * Pure types + tiny helpers; imported by the site Worker, the sky engine and its web workers.
 */

/** CelesTrak GP groups we mirror (`VERIFY`ed group names, 2026-12). */
export const SAT_GROUPS = ["stations", "visual", "starlink", "geo", "gnss"] as const;
export type SatGroup = (typeof SAT_GROUPS)[number];

/**
 * CelesTrak OMM JSON record (subset we rely on; CelesTrak returns more fields).
 * Field names are CCSDS OMM keywords as CelesTrak serialises them.
 */
export interface Omm {
  OBJECT_NAME: string;
  OBJECT_ID: string; // international designator, e.g. "1998-067A"
  EPOCH: string; // ISO, UTC, no zone suffix
  MEAN_MOTION: number;
  ECCENTRICITY: number;
  INCLINATION: number;
  RA_OF_ASC_NODE: number;
  ARG_OF_PERICENTER: number;
  MEAN_ANOMALY: number;
  EPHEMERIS_TYPE: number;
  CLASSIFICATION_TYPE: string;
  NORAD_CAT_ID: number;
  ELEMENT_SET_NO: number;
  REV_AT_EPOCH: number;
  BSTAR: number;
  MEAN_MOTION_DOT: number;
  MEAN_MOTION_DDOT: number;
}

/** KV value for key `sats:{group}`. */
export interface SatGroupRecord {
  group: SatGroup;
  fetchedAt: string; // ISO
  omm: Omm[];
}

/**
 * Response of `GET /api/sats.json?groups=stations,visual,…` (default: all groups): the stored
 * per-group KV records, concatenated in SAT_GROUPS order WITHOUT parsing on the server
 * (Starlink is ~5 MB of JSON; parsing it would exceed the Workers free-plan CPU limit).
 * Missing groups are omitted. Clients merge with {@link mergeSatGroups}.
 * Records of large groups (RAW_GROUPS in src/lib/feeds/celestrak.ts) hold CelesTrak's records
 * verbatim, so `omm` entries may carry extra CelesTrak fields.
 */
export interface SatsBundle {
  records: SatGroupRecord[];
}

/** Merged view used by the sky engine (built client-side from a {@link SatsBundle}). */
export interface SatsResponse {
  /** fetchedAt per group actually present (missing groups are omitted). */
  fetchedAt: Partial<Record<SatGroup, string>>;
  /** Merged and de-duplicated by NORAD_CAT_ID; `group` is the first group it appeared in. */
  sats: (Omm & { group: SatGroup })[];
}

/** Merge per-group records (in the given order); dedupe by NORAD_CAT_ID, first wins. */
export function mergeSatGroups(records: readonly (SatGroupRecord | null)[]): SatsResponse {
  const res: SatsResponse = { fetchedAt: {}, sats: [] };
  const seen = new Set<number>();
  for (const rec of records) {
    if (!rec || !Array.isArray(rec.omm)) continue;
    res.fetchedAt[rec.group] = rec.fetchedAt;
    for (const o of rec.omm) {
      if (seen.has(o.NORAD_CAT_ID)) continue;
      seen.add(o.NORAD_CAT_ID);
      res.sats.push({ ...o, group: rec.group });
    }
  }
  return res;
}

/**
 * Comet orbital elements parsed from MPC `CometEls.txt` (one-line format,
 * https://www.minorplanetcenter.net/iau/info/CometOrbitFormat.html).
 * Angles in degrees, J2000 ecliptic. Magnitude model: m = H + 5·log10(Δ) + 2.5·K·log10(r).
 */
export interface CometElements {
  designation: string; // e.g. "C/2023 A3" or "12P"
  name: string; // e.g. "C/2023 A3 (Tsuchinshan-ATLAS)"
  /** Perihelion time, TT, as ISO string (fractional day resolved). */
  perihelion: string;
  q: number; // perihelion distance, au
  e: number;
  peri: number; // argument of perihelion ω
  node: number; // longitude of ascending node Ω
  incl: number; // inclination i
  H: number;
  K: number;
}

/** KV value for key `comets`; also the response of `GET /api/comets.json`. */
export interface CometsResponse {
  fetchedAt: string;
  comets: CometElements[];
}

/** Total visual magnitude estimate (MPC H/K model). r, delta in au. */
export function cometMagnitude(c: Pick<CometElements, "H" | "K">, r: number, delta: number) {
  return c.H + 5 * Math.log10(delta) + 2.5 * c.K * Math.log10(r);
}
