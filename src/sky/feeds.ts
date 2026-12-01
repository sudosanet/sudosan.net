/**
 * Memoised client fetches of the runtime feeds (SPEC §8). Failures resolve to `null`:
 * satellites/comets are optional decoration, the sky never waits on them.
 */
import {
  type CometsResponse,
  mergeSatGroups,
  type SatGroup,
  type SatsBundle,
  type SatsResponse,
} from "../lib/feeds/types";

const cache = new Map<string, Promise<unknown>>();

function getJson<T>(url: string): Promise<T | null> {
  let p = cache.get(url) as Promise<T | null> | undefined;
  if (!p) {
    p = fetch(url)
      .then((r) => (r.ok ? (r.json() as Promise<T>) : null))
      .catch((err) => {
        console.info("[sky] feed unavailable", url, err);
        return null;
      });
    cache.set(url, p);
  }
  return p;
}

export function satsUrl(groups: readonly SatGroup[]): string {
  return `/api/sats.json?groups=${[...groups].sort().join(",")}`;
}

/** Fetch a bundle and merge it (main thread; only for small group sets such as `stations`). */
export async function fetchSats(groups: readonly SatGroup[]): Promise<SatsResponse | null> {
  const b = await getJson<SatsBundle>(satsUrl(groups));
  return b && Array.isArray(b.records) ? mergeSatGroups(b.records) : null;
}

export function fetchComets(): Promise<CometsResponse | null> {
  return getJson<CometsResponse>("/api/comets.json");
}
