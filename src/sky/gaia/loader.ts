/**
 * HiPS tile loader (SPEC §5.7): LRU of parsed tiles (200), at most `maxConcurrent` fetches,
 * AbortController per request (requests whose tile left the view are aborted), retry back-off
 * and a circuit breaker so an unreachable CDS server costs nothing after a few failures.
 *
 * Fetched directly by the browser: the CDS HiPS catalogue service is CORS-enabled (Aladin Lite
 * fetches it cross-origin) and the HiPS is `unclonable`, so it is not mirrored in R2. Requests
 * carry no credentials and no personal data; the browser HTTP cache keeps tiles between visits.
 */

import { GAIA_HIPS_URL, type TileRef, tileKey, tileUrl } from "./hips";
import { LRU } from "./lru";
import { emptyTile, type GaiaTile, parseHipsTsv } from "./parse";

export const TILE_CACHE_SIZE = 200;
export const MAX_CONCURRENT = 6;
const RETRY_MS = 30_000;
const BREAKER_FAILS = 6;
const BREAKER_MS = 120_000;

export interface LoaderOptions {
  baseUrl?: string;
  capacity?: number;
  maxConcurrent?: number;
  fetch?: typeof fetch;
  /** Julian year positions are propagated to (read when a tile arrives). */
  epoch?: () => number;
  /** Called after a tile is added to the cache. */
  onLoad?: (tile: GaiaTile) => void;
  /** Called when a tile leaves the cache (free derived GPU data here). */
  onEvict?: (tile: GaiaTile) => void;
  now?: () => number;
}

export class GaiaTileLoader {
  readonly cache: LRU<string, GaiaTile>;
  private readonly inflight = new Map<string, AbortController>();
  private readonly failedAt = new Map<string, number>();
  private queue: TileRef[] = [];
  private consecutiveFails = 0;
  private pausedUntil = 0;
  private readonly base: string;
  private readonly max: number;
  private readonly doFetch: typeof fetch;
  private readonly now: () => number;

  constructor(private readonly opts: LoaderOptions = {}) {
    this.base = opts.baseUrl ?? GAIA_HIPS_URL;
    this.max = opts.maxConcurrent ?? MAX_CONCURRENT;
    this.doFetch = opts.fetch ?? ((...a) => fetch(...a));
    this.now = opts.now ?? (() => performance.now());
    this.cache = new LRU(opts.capacity ?? TILE_CACHE_SIZE, (_k, t) => opts.onEvict?.(t));
  }

  get pending(): number {
    return this.inflight.size;
  }

  /** Loaded tile, without touching recency. */
  peek(order: number, npix: number): GaiaTile | undefined {
    return this.cache.peek(tileKey(order, npix));
  }

  /** Loaded tile, marked as recently used. */
  get(order: number, npix: number): GaiaTile | undefined {
    return this.cache.get(tileKey(order, npix));
  }

  /**
   * Declare the tiles the view wants (priority order). In-flight requests for other tiles are
   * aborted; missing ones are queued.
   */
  request(wanted: readonly TileRef[]): void {
    const keys = new Set(wanted.map((t) => tileKey(t.order, t.npix)));
    for (const [k, ac] of this.inflight) {
      if (!keys.has(k)) {
        ac.abort();
        this.inflight.delete(k);
      }
    }
    const t = this.now();
    this.queue = wanted.filter((r) => {
      const k = tileKey(r.order, r.npix);
      if (this.cache.has(k) || this.inflight.has(k)) return false;
      const f = this.failedAt.get(k);
      return f === undefined || t - f > RETRY_MS;
    });
    this.pump();
  }

  private pump(): void {
    if (this.now() < this.pausedUntil) return;
    while (this.inflight.size < this.max && this.queue.length > 0) {
      const ref = this.queue.shift() as TileRef;
      const k = tileKey(ref.order, ref.npix);
      if (this.cache.has(k) || this.inflight.has(k)) continue;
      const ac = new AbortController();
      this.inflight.set(k, ac);
      void this.load(ref, k, ac);
    }
  }

  private async load(ref: TileRef, key: string, ac: AbortController): Promise<void> {
    try {
      const res = await this.doFetch(tileUrl(this.base, ref.order, ref.npix), {
        signal: ac.signal,
        mode: "cors",
        credentials: "omit",
        cache: "force-cache",
      });
      let tile: GaiaTile;
      if (res.status === 404) {
        // HiPS: a missing tile has no sources (and no descendants).
        tile = emptyTile(ref.order, ref.npix);
      } else if (res.ok) {
        const text = await res.text();
        tile = parseHipsTsv(text, ref.order, ref.npix, { epoch: this.opts.epoch?.() });
      } else {
        throw new Error(`HTTP ${res.status}`);
      }
      if (ac.signal.aborted) return;
      this.consecutiveFails = 0;
      this.failedAt.delete(key);
      this.cache.set(key, tile);
      this.opts.onLoad?.(tile);
    } catch (err) {
      if (ac.signal.aborted) return;
      this.failedAt.set(key, this.now());
      if (++this.consecutiveFails >= BREAKER_FAILS) {
        this.pausedUntil = this.now() + BREAKER_MS;
        this.consecutiveFails = 0;
        console.info("[sky] gaia tiles unavailable, pausing", err);
      }
    } finally {
      if (this.inflight.get(key) === ac) this.inflight.delete(key);
      this.pump();
    }
  }

  /** Abort everything in flight and forget the queue (cache kept). */
  cancel(): void {
    for (const ac of this.inflight.values()) ac.abort();
    this.inflight.clear();
    this.queue = [];
  }

  dispose(): void {
    this.cancel();
    this.cache.clear();
    this.failedAt.clear();
  }
}
