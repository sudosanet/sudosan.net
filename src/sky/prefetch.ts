/**
 * Early data fetches. SkyBoot starts them as soon as the GPU check passes, so they download
 * alongside three.js instead of after the renderer is up (they used to start ≈ 0.5 s later, one
 * after another). The loaders then take the response over with `take()`; any URL that was not
 * prefetched (or whose early request failed) is simply fetched then. Tiny and dependency-free:
 * it ships in the initial bundle with SkyBoot.
 */
const early = new Map<string, Promise<Response>>();

export const STARS_URL = "/data/stars.v1.bin";
/** gzip copy of stars.v1.bin: application/octet-stream is not compressed by the CDN. */
export const STARS_GZ_URL = "/data/stars.v1.bin.gz";
export const FAINT_URL = "/data/stars-faint.v1.bin";
export const FAINT_GZ_URL = "/data/stars-faint.v1.bin.gz";
export const MOON_URL = "/data/moon.v1.webp";
export const CONST_URL = "/data/constellations.v2.json";
export const SHOWERS_URL = "/data/meteor-showers.json";
export const MILKY_WAY_HI_URL = "/data/milkyway.v2.webp";
export const MILKY_WAY_LO_URL = "/data/milkyway-lo.v2.webp";

const canGunzip = (): boolean => typeof DecompressionStream !== "undefined";

/** Start the first frame's downloads now. `likelyHigh`: the device will start on the high tier. */
export function prefetchSkyData(likelyHigh: boolean): void {
  const start = (url: string, priority: RequestPriority = "auto") => {
    if (!early.has(url)) early.set(url, fetch(url, { priority }));
  };
  // Stars gate the first frame; the rest fade in during the intro.
  start(canGunzip() ? STARS_GZ_URL : STARS_URL, "high");
  start(MOON_URL, "low");
  start(likelyHigh ? MILKY_WAY_HI_URL : MILKY_WAY_LO_URL, "low");
  start(CONST_URL, "low");
  start(SHOWERS_URL, "low");
}

/** The prefetched response for `url` (once), else a fresh fetch. */
export function take(url: string): Promise<Response> {
  const p = early.get(url);
  if (!p) return fetch(url);
  early.delete(url);
  return p.catch(() => fetch(url));
}

/**
 * A star binary: its gzip copy decompressed in the browser where DecompressionStream exists
 * (≈ 20–25 % smaller), else — or if that fails for any reason — the plain file.
 */
export async function fetchStarBinary(url: string, gzUrl: string): Promise<ArrayBuffer> {
  if (canGunzip()) {
    try {
      const res = await take(gzUrl);
      if (res.ok && res.body) {
        return await new Response(
          res.body.pipeThrough(new DecompressionStream("gzip")),
        ).arrayBuffer();
      }
    } catch {
      // fall through to the plain file
    }
  }
  const res = await take(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.arrayBuffer();
}
