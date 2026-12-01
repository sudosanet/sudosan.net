/**
 * CelesTrak GP (OMM JSON) fetch helpers + validation (SPEC §8 Satellites).
 * Pure: no I/O. Shared by workers/data-cron and scripts/dev/seed-kv.ts.
 *
 * VERIFY (2026-12, celestrak.org/NORAD/documentation/gp-data-formats.php):
 *   https://celestrak.org/NORAD/elements/gp.php?GROUP=<group>&FORMAT=json
 *   CelesTrak checks for new data every 2 h and blocks clients that download a
 *   group more than once per update (HTTP 403) or that keep hitting 301/403/404.
 *   There is no dedicated `qzss` group; QZSS (Michibiki) is filtered from `gnss`.
 */
import type { Omm, SatGroup } from "../../sky/data/feeds.ts";

export const USER_AGENT = "sudosan.net data-cron (+https://sudosan.net)";

/** Minimum age before a group may be re-fetched. Cron runs every 2 h exactly; the
 * small slack keeps scheduled runs from skipping, while blocking manual re-runs. */
export const SAT_MIN_REFETCH_MS = 110 * 60 * 1000;

export function celestrakUrl(group: SatGroup): string {
  return `https://celestrak.org/NORAD/elements/gp.php?GROUP=${encodeURIComponent(group)}&FORMAT=json`;
}

/** Per-group name filters: we only want Himawari from GEO and QZSS from GNSS. */
const GROUP_FILTERS: Partial<Record<SatGroup, RegExp>> = {
  geo: /HIMAWARI/i,
  gnss: /QZS|MICHIBIKI/i,
};

const NUM_FIELDS = [
  "MEAN_MOTION",
  "ECCENTRICITY",
  "INCLINATION",
  "RA_OF_ASC_NODE",
  "ARG_OF_PERICENTER",
  "MEAN_ANOMALY",
  "EPHEMERIS_TYPE",
  "NORAD_CAT_ID",
  "ELEMENT_SET_NO",
  "REV_AT_EPOCH",
  "BSTAR",
  "MEAN_MOTION_DOT",
  "MEAN_MOTION_DDOT",
] as const satisfies readonly (keyof Omm)[];

const EPOCH_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?$/;

/** Validate one record and strip it to the `Omm` fields; null if unusable. */
export function toOmm(raw: unknown): Omm | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  for (const k of NUM_FIELDS) {
    if (typeof r[k] !== "number" || !Number.isFinite(r[k])) return null;
  }
  if (typeof r.EPOCH !== "string" || !EPOCH_RE.test(r.EPOCH)) return null;
  const n = (k: (typeof NUM_FIELDS)[number]) => r[k] as number;
  return {
    OBJECT_NAME: typeof r.OBJECT_NAME === "string" ? r.OBJECT_NAME : "",
    OBJECT_ID: typeof r.OBJECT_ID === "string" ? r.OBJECT_ID : "",
    EPOCH: r.EPOCH,
    MEAN_MOTION: n("MEAN_MOTION"),
    ECCENTRICITY: n("ECCENTRICITY"),
    INCLINATION: n("INCLINATION"),
    RA_OF_ASC_NODE: n("RA_OF_ASC_NODE"),
    ARG_OF_PERICENTER: n("ARG_OF_PERICENTER"),
    MEAN_ANOMALY: n("MEAN_ANOMALY"),
    EPHEMERIS_TYPE: n("EPHEMERIS_TYPE"),
    CLASSIFICATION_TYPE: typeof r.CLASSIFICATION_TYPE === "string" ? r.CLASSIFICATION_TYPE : "U",
    NORAD_CAT_ID: n("NORAD_CAT_ID"),
    ELEMENT_SET_NO: n("ELEMENT_SET_NO"),
    REV_AT_EPOCH: n("REV_AT_EPOCH"),
    BSTAR: n("BSTAR"),
    MEAN_MOTION_DOT: n("MEAN_MOTION_DOT"),
    MEAN_MOTION_DDOT: n("MEAN_MOTION_DDOT"),
  };
}

/**
 * Parse a CelesTrak GP JSON body for `group`: validate, strip, apply the group's
 * name filter. Throws (→ caller keeps last good value) if the body is not a JSON
 * array or nothing valid remains.
 */
export function parseCelestrakGroup(body: string, group: SatGroup): Omm[] {
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    throw new Error(`${group}: response is not JSON (${body.slice(0, 80).trim()})`);
  }
  if (!Array.isArray(json)) throw new Error(`${group}: response is not an array`);
  const filter = GROUP_FILTERS[group];
  const out: Omm[] = [];
  for (const raw of json) {
    const omm = toOmm(raw);
    if (omm && (!filter || filter.test(omm.OBJECT_NAME))) out.push(omm);
  }
  if (out.length === 0) throw new Error(`${group}: no valid records (${json.length} raw)`);
  return out;
}

/**
 * Groups stored VERBATIM (no JSON.parse in the cron): Starlink is ~5 MB, and parsing it
 * would exceed the Workers free-plan CPU budget. They have no name filter by construction.
 */
export const RAW_GROUPS: readonly SatGroup[] = ["starlink"];
const RAW_MIN_RECORDS = 100;

/**
 * Cheap validation of a CelesTrak OMM JSON array without parsing all of it: array shape,
 * record count by key occurrences, and a full `toOmm` check of the first record.
 * Returns the KV record text (`SatGroupRecord` serialised with group first, omm last).
 */
export function rawGroupRecordText(
  body: string,
  group: SatGroup,
  fetchedAt: string,
): { text: string; count: number } {
  const b = body.trim();
  if (!b.startsWith("[{") || !b.endsWith("}]")) {
    throw new Error(`${group}: response is not a JSON array (${b.slice(0, 80)})`);
  }
  let count = 0;
  for (let i = b.indexOf('"NORAD_CAT_ID"'); i >= 0; i = b.indexOf('"NORAD_CAT_ID"', i + 14)) {
    count++;
  }
  if (count < RAW_MIN_RECORDS) throw new Error(`${group}: only ${count} records`);
  let first: unknown;
  try {
    first = JSON.parse(b.slice(1, b.indexOf("}") + 1));
  } catch {
    throw new Error(`${group}: first record is not JSON`);
  }
  if (!toOmm(first)) throw new Error(`${group}: first record is not a usable OMM`);
  return {
    text: `{"group":${JSON.stringify(group)},"fetchedAt":${JSON.stringify(fetchedAt)},"omm":${b}}`,
    count,
  };
}
