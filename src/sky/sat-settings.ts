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
};

const KEY = "sky.satTags.v1";

function sanitize(v: unknown): SatTagSettings {
  const d = BACKGROUND_TAGS;
  if (!v || typeof v !== "object") return { ...d };
  const o = v as Record<string, unknown>;
  const mag =
    typeof o.magLimit === "number" && Number.isFinite(o.magLimit) ? o.magLimit : d.magLimit;
  return {
    tags: typeof o.tags === "boolean" ? o.tags : d.tags,
    names: typeof o.names === "boolean" ? o.names : d.names,
    magLimit: Math.min(MAG_LIMIT_MAX, Math.max(MAG_LIMIT_MIN, mag)),
  };
}

let current: SatTagSettings = (() => {
  try {
    const raw = globalThis.localStorage?.getItem(KEY);
    return sanitize(raw ? JSON.parse(raw) : null);
  } catch {
    return { ...BACKGROUND_TAGS };
  }
})();
const listeners = new Set<(s: SatTagSettings) => void>();

export const satSettings = {
  get: (): SatTagSettings => current,
  set(patch: Partial<SatTagSettings>): void {
    current = sanitize({ ...current, ...patch });
    try {
      globalThis.localStorage?.setItem(KEY, JSON.stringify(current));
    } catch {}
    for (const l of listeners) l(current);
  },
  subscribe(fn: (s: SatTagSettings) => void): () => void {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  sanitize,
};

/** Does a drawn satellite get a tag under `s`? */
export function tagVisible(sat: { mag: number }, s: SatTagSettings): boolean {
  return s.tags && sat.mag <= s.magLimit;
}
