import { DEFAULT_PLACE } from "../lib/server-observer";
/**
 * Location chain (SPEC §5.2):
 *   1) precise geolocation (this session only; memory, plus 0.1°-rounded sessionStorage copy)
 *   2) server-injected request.cf location (<script id="obs">)
 *   3) Intl timezone → city-by-tz.json
 *   4) Tokyo
 * Precise coordinates are never sent anywhere.
 */
export type ObserverSource = "precise" | "cf" | "tz" | "default";

export interface ResolvedObserver {
  lat: number;
  lon: number;
  city: string;
  source: ObserverSource;
}

export interface CityByTz {
  [tz: string]: { name: string; lat: number; lon: number };
}

export interface ChainInputs {
  precise?: { lat: number; lon: number } | null;
  server?: { lat: number; lon: number; city: string | null; timezone?: string | null } | null;
  timezone?: string | null;
  cityByTz?: CityByTz | null;
}

export const DEFAULT_OBSERVER: ResolvedObserver = {
  lat: DEFAULT_PLACE.lat,
  lon: DEFAULT_PLACE.lon,
  city: DEFAULT_PLACE.city,
  source: "default",
};

const valid = (lat: unknown, lon: unknown): lat is number =>
  typeof lat === "number" &&
  typeof lon === "number" &&
  Number.isFinite(lat) &&
  Number.isFinite(lon) &&
  Math.abs(lat) <= 90 &&
  Math.abs(lon) <= 180;

/** Pure resolution, unit-tested. `city` for precise falls back to server/tz city names. */
export function resolveObserver(i: ChainInputs): ResolvedObserver {
  const tzCity = i.timezone && i.cityByTz ? i.cityByTz[i.timezone] : undefined;
  const fallbackCity = i.server?.city ?? tzCity?.name ?? "HERE";
  if (i.precise && valid(i.precise.lat, i.precise.lon)) {
    return { lat: i.precise.lat, lon: i.precise.lon, city: fallbackCity, source: "precise" };
  }
  if (i.server && valid(i.server.lat, i.server.lon)) {
    return {
      lat: i.server.lat,
      lon: i.server.lon,
      city: i.server.city ?? tzCity?.name ?? "HERE",
      source: "cf",
    };
  }
  if (tzCity && valid(tzCity.lat, tzCity.lon)) {
    return { lat: tzCity.lat, lon: tzCity.lon, city: tzCity.name, source: "tz" };
  }
  return { ...DEFAULT_OBSERVER };
}

const SESSION_KEY = "sky.precise";

export function roundForStorage(v: number): number {
  return Math.round(v * 10) / 10;
}

/** Browser glue: gather inputs and resolve. city-by-tz is fetched only when needed. */
export async function loadObserver(): Promise<ResolvedObserver> {
  let server: ChainInputs["server"] = null;
  try {
    const el = document.getElementById("obs");
    if (el?.textContent) server = JSON.parse(el.textContent);
  } catch {}
  let precise: ChainInputs["precise"] = memoryPrecise;
  if (!precise) {
    try {
      const s = sessionStorage.getItem(SESSION_KEY);
      if (s) precise = JSON.parse(s);
    } catch {}
  }
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone ?? null;
  let cityByTz: CityByTz | null = null;
  if (!precise && !(server && valid(server.lat, server.lon))) {
    try {
      cityByTz = await (await fetch("/data/city-by-tz.json")).json();
    } catch {}
  }
  return resolveObserver({ precise, server, timezone, cityByTz });
}

let memoryPrecise: { lat: number; lon: number } | null = null;

/** User-initiated only (HUD button). Resolves with full-precision coords kept in memory. */
export function requestPreciseLocation(): Promise<{ lat: number; lon: number }> {
  return new Promise((resolve, reject) => {
    if (!("geolocation" in navigator)) return reject(new Error("unsupported"));
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        memoryPrecise = { lat: pos.coords.latitude, lon: pos.coords.longitude };
        try {
          sessionStorage.setItem(
            SESSION_KEY,
            JSON.stringify({
              lat: roundForStorage(memoryPrecise.lat),
              lon: roundForStorage(memoryPrecise.lon),
            }),
          );
        } catch {}
        resolve(memoryPrecise);
      },
      reject,
      { enableHighAccuracy: false, maximumAge: 600_000, timeout: 15_000 },
    );
  });
}
