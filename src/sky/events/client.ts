/**
 * Main-thread entry for the events finder (SPEC §5.8): fetch static inputs, run the worker
 * once, cache in sessionStorage.
 *
 * Privacy: the observer is rounded to 0.1° (~11 km) BEFORE anything else — the worker computes
 * with the rounded position and only the rounded value appears in the cache key. Unrounded
 * coordinates are never stored.
 */
import { wrap } from "comlink";
import type { CometsResponse, SatsResponse } from "../../lib/feeds/types";
import type { Observer } from "../astro/types";
import type { DecodedStars, StarNameEntry } from "../data/stars-format";
import type { EventsWorkerApi } from "../workers/events.worker";
import { withWorker } from "../workers/guard";
import { brightStarsFromCatalog } from "./stars";
import type { MeteorShowersFile, SkyEvent } from "./types";

const WINDOW_DAYS = 365;
const CACHE_PREFIX = "sky-events:v2:"; // v2: SkyEvent.short

export function roundCoord(x: number): number {
  return Math.round(x * 10) / 10;
}

export function eventsCacheKey(
  observer: Pick<Observer, "lat" | "lon">,
  now: Date,
  feeds: { sats?: unknown; comets?: unknown },
): string {
  const lat = roundCoord(observer.lat).toFixed(1);
  const lon = roundCoord(observer.lon).toFixed(1);
  const day = now.toISOString().slice(0, 10);
  const f = `${feeds.sats ? "s" : ""}${feeds.comets ? "c" : ""}`;
  return `${CACHE_PREFIX}${lat},${lon}:${day}:${f}`;
}

function readCache(key: string): SkyEvent[] | null {
  try {
    const s = sessionStorage.getItem(key);
    return s ? (JSON.parse(s) as SkyEvent[]) : null;
  } catch {
    return null;
  }
}

function writeCache(key: string, events: SkyEvent[]) {
  try {
    // Keep only the current key (one observer/day per session is the norm).
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const k = sessionStorage.key(i);
      if (k?.startsWith(CACHE_PREFIX) && k !== key) sessionStorage.removeItem(k);
    }
    sessionStorage.setItem(key, JSON.stringify(events));
  } catch {}
}

/** Drop events that are already over (cache entries are per UTC day). */
function upcoming(events: SkyEvent[], now: Date): SkyEvent[] {
  const t = now.getTime();
  return events.filter((e) => Date.parse(e.end ?? e.time) >= t);
}

/** Static inputs the sky engine has already loaded (avoids fetching and decoding them twice). */
export interface EventsInputs {
  stars: DecodedStars;
  starNames: () => Promise<StarNameEntry[]>;
  showers: Promise<MeteorShowersFile | null>;
}

/** The events worker never answers if its module fails to load; give up after this. */
const WORKER_TIMEOUT_MS = 60_000;

export async function loadEvents(
  observer: Observer,
  now: Date,
  inputs: EventsInputs,
  feeds: { sats?: SatsResponse | null; comets?: CometsResponse | null } = {},
): Promise<SkyEvent[]> {
  const key = eventsCacheKey(observer, now, feeds);
  const cached = readCache(key);
  if (cached) return upcoming(cached, now);

  const rounded: Observer = {
    lat: roundCoord(observer.lat),
    lon: roundCoord(observer.lon),
    elevation: 0,
  };
  const [meteorShowers, names, namesJa] = await Promise.all([
    inputs.showers,
    inputs.starNames(),
    import("../data/names-ja.json").then((m) => m.default as Record<string, string>),
  ]);
  if (!meteorShowers) throw new Error("meteor-showers.json unavailable");
  const brightStars = brightStarsFromCatalog(inputs.stars, names, namesJa, now);

  const worker = new Worker(new URL("../workers/events.worker.ts", import.meta.url), {
    type: "module",
  });
  try {
    const api = wrap<EventsWorkerApi>(worker);
    const events = await withWorker(
      worker,
      WORKER_TIMEOUT_MS,
      api.findEvents({
        observer: rounded,
        start: now,
        days: WINDOW_DAYS,
        meteorShowers,
        brightStars,
        sats: feeds.sats ?? null,
        comets: feeds.comets ?? null,
      }),
    );
    writeCache(key, events);
    return events;
  } finally {
    worker.terminate();
  }
}
