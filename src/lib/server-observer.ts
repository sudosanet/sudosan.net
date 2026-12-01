/** Fallback place when nothing better is known (Tokyo): server render, HUD and sky engine. */
export const DEFAULT_PLACE = {
  lat: 35.68,
  lon: 139.77,
  city: "Tokyo",
  timezone: "Asia/Tokyo",
} as const;

/** Shape injected into the page as <script type="application/json" id="obs">. */
export interface ServerObserver {
  lat: number;
  lon: number;
  city: string | null;
  country: string | null;
  timezone: string | null;
  source: "cf";
}

interface CfLike {
  latitude?: unknown;
  longitude?: unknown;
  city?: unknown;
  country?: unknown;
  timezone?: unknown;
}

/**
 * Extract coarse location from Cloudflare's request.cf (SPEC §10).
 * Values are never logged or persisted; they only round-trip into the HTML of this response.
 */
export function observerFromCf(cf: CfLike | undefined | null): ServerObserver | null {
  if (!cf) return null;
  const lat = Number(cf.latitude);
  const lon = Number(cf.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || cf.latitude == null || cf.longitude == null)
    return null;
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  const str = (v: unknown) => (typeof v === "string" && v.length > 0 ? v : null);
  return {
    lat,
    lon,
    city: str(cf.city),
    country: str(cf.country),
    timezone: str(cf.timezone),
    source: "cf",
  };
}
