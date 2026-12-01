import { createPrefs, prefBool, prefNum } from "./prefs";

/**
 * Satellite tag display settings. Which satellites get a tracking tag is decided by brightness
 * alone (Starlink or not): only those at least `magLimit` bright. The background uses
 * BACKGROUND_TAGS; explore mode uses the visitor's settings, persisted in localStorage (a UI
 * preference only — nothing about the visitor's location).
 */
export interface SatTagSettings {
  /** Tracking boxes on/off. */
  tags: boolean;
  /** Designations next to the boxes. */
  names: boolean;
  /** Only satellites at least this bright (V mag) get a tag. */
  magLimit: number;
  /**
   * If fewer pass the limit (typical late at night, when most satellites are in Earth's
   * shadow), the brightest drawn ones fill up to this many tags.
   */
  minTags: number;
}

export const MAG_LIMIT_MIN = 1;
export const MAG_LIMIT_MAX = 7;
/** Default limit (user choice): only the bright ones — ISS/Tiangong, bright rocket bodies and
 *  the occasional brilliant Starlink; the swarm (≈ 4.5–6 mag) stays untagged. */
export const DEFAULT_MAG_LIMIT = 2.5;

export const BACKGROUND_TAGS: SatTagSettings = {
  tags: true,
  names: true,
  magLimit: DEFAULT_MAG_LIMIT,
  minTags: 5,
};

export const satSettings = createPrefs<SatTagSettings>("sky.satTags.v1", (v) => {
  const d = BACKGROUND_TAGS;
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  return {
    tags: prefBool(o.tags, d.tags),
    names: prefBool(o.names, d.names),
    magLimit: prefNum(o.magLimit, d.magLimit, MAG_LIMIT_MIN, MAG_LIMIT_MAX),
    minTags: Math.round(prefNum(o.minTags, d.minTags, 0, 10)),
  };
});

/** Does a drawn satellite get a tag under `s`? */
export function tagVisible(sat: { mag: number }, s: SatTagSettings): boolean {
  return s.tags && sat.mag <= s.magLimit;
}

/**
 * Satellites to tag: every lit one that passes the brightness limit (brightest first), topped up
 * to `minTags` with the brightest remaining lit ones and then — late at night, when nearly all
 * are in Earth's shadow — the intrinsically brightest shadowed ones above the horizon.
 */
export function pickTagged<T extends { mag: number; inShadow?: boolean }>(
  list: readonly T[],
  s: SatTagSettings,
): T[] {
  if (!s.tags) return [];
  const byMag = (a: T, b: T) => a.mag - b.mag;
  const lit = list.filter((x) => !x.inShadow).sort(byMag);
  const pass = lit.filter((x) => x.mag <= s.magLimit);
  if (pass.length >= s.minTags) return pass;
  const rest = [
    ...lit.filter((x) => x.mag > s.magLimit),
    ...list.filter((x) => x.inShadow).sort(byMag),
  ];
  return [...pass, ...rest.slice(0, s.minTags - pass.length)];
}
