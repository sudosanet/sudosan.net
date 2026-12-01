import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COMETS_KEY, type FeedMeta, satKey } from "../../src/lib/feeds/merge.ts";
import {
  CRON_COMETS,
  CRON_SATS,
  getText,
  RETRY_DELAY_MS,
  refreshComets,
  refreshSats,
  runScheduled,
} from "../../src/lib/feeds/refresh.ts";
import { SAT_GROUPS } from "../../src/lib/feeds/types.ts";

const fixture = (name: string) =>
  readFileSync(new URL(`../fixtures/feeds/${name}`, import.meta.url), "utf8");

/** In-memory KV with the subset of the API the refresh uses. */
function fakeKv(initial: Record<string, { value: string; meta: FeedMeta }> = {}) {
  const store = new Map(Object.entries(initial));
  const kv = {
    async list() {
      return {
        keys: [...store].map(([name, v]) => ({ name, metadata: v.meta })),
        list_complete: true,
      };
    },
    async put(key: string, value: string, opts: { metadata: FeedMeta }) {
      store.set(key, { value, meta: opts.metadata });
    },
  };
  return { kv: kv as unknown as KVNamespace, store };
}

const NOW = Date.parse("2026-12-02T00:00:00Z");
const ok = (body: string) => new Response(body, { status: 200 });

/** Route CelesTrak group URLs and the MPC URL to fixtures/statuses. */
function fakeFetch(route: (url: string) => Response | Error) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const r = route(String(input));
    if (r instanceof Error) throw r;
    return r;
  }) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
}

const celestrak = (url: string): Response => {
  const g = new URL(url).searchParams.get("GROUP");
  if (g === "stations" || g === "visual") return ok(fixture("celestrak-stations.json"));
  if (g === "starlink") {
    // RAW group: needs ≥ 100 records; repeat the station records.
    const one = JSON.parse(fixture("celestrak-stations.json"))[0];
    return ok(
      JSON.stringify(Array.from({ length: 120 }, (_, i) => ({ ...one, NORAD_CAT_ID: i + 1 }))),
    );
  }
  if (g === "geo") return ok(fixture("celestrak-geo.json"));
  return ok(fixture("celestrak-gnss.json"));
};

const sleep = vi.fn(async () => {});

beforeEach(() => {
  sleep.mockClear();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("refreshSats", () => {
  it("stores every group with fetchedAt metadata", async () => {
    const { kv, store } = fakeKv();
    const failed = await refreshSats({ kv, fetch: fakeFetch(celestrak), sleep }, NOW);
    expect(failed).toBe(0);
    for (const g of SAT_GROUPS) {
      const rec = store.get(satKey(g));
      expect(rec?.meta.fetchedAt).toBe(new Date(NOW).toISOString());
      expect(rec?.value.startsWith(`{"group":"${g}","fetchedAt":"`)).toBe(true);
    }
  });

  it("skips groups fetched within the refetch interval", async () => {
    const fresh = {
      value: "x",
      meta: { fetchedAt: new Date(NOW - 60_000).toISOString(), count: 1 },
    };
    const { kv } = fakeKv(Object.fromEntries(SAT_GROUPS.map((g) => [satKey(g), fresh])));
    const f = fakeFetch(celestrak);
    expect(await refreshSats({ kv, fetch: f, sleep }, NOW)).toBe(0);
    expect(f).not.toHaveBeenCalled();
  });

  it("keeps the last good value and stops the run on 403", async () => {
    const old = { value: "old", meta: { fetchedAt: "2026-11-01T00:00:00Z", count: 1 } };
    const { kv, store } = fakeKv({ [satKey("stations")]: old });
    const f = fakeFetch(() => new Response("blocked", { status: 403 }));
    expect(await refreshSats({ kv, fetch: f, sleep }, NOW)).toBe(1);
    expect(f).toHaveBeenCalledTimes(1); // no retry, no further groups
    expect(sleep).not.toHaveBeenCalled();
    expect(store.get(satKey("stations"))).toBe(old);
  });

  it("keeps the last good value when the body is invalid", async () => {
    const { kv, store } = fakeKv();
    const f = fakeFetch(() => ok("GP data has not updated"));
    expect(await refreshSats({ kv, fetch: f, sleep }, NOW)).toBe(SAT_GROUPS.length);
    expect(store.size).toBe(0);
  });
});

describe("getText", () => {
  it("retries a 5xx once after a delay", async () => {
    let n = 0;
    const f = fakeFetch(() => (n++ === 0 ? new Response("", { status: 503 }) : ok("body")));
    expect(await getText("https://x.test/", { fetch: f, sleep })).toBe("body");
    expect(f).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledWith(RETRY_DELAY_MS);
  });

  it("retries a network error / timeout once, then gives up", async () => {
    const f = fakeFetch(() => new DOMException("timed out", "TimeoutError"));
    await expect(getText("https://x.test/", { fetch: f, sleep })).rejects.toThrow(/timed out/);
    expect(f).toHaveBeenCalledTimes(2);
  });

  it("passes an abort signal (timeout) and the User-Agent", async () => {
    const f = fakeFetch(() => ok("body"));
    await getText("https://x.test/", { fetch: f, sleep });
    const init = f.mock.calls[0]?.[1] as RequestInit;
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(new Headers(init.headers).get("User-Agent")).toMatch(/sudosan\.net/);
  });
});

describe("refreshComets / runScheduled", () => {
  it("stores comets", async () => {
    const { kv, store } = fakeKv();
    const f = fakeFetch(() => ok(fixture("CometEls.txt")));
    expect(await refreshComets({ kv, fetch: f, sleep }, NOW)).toBe(0);
    const rec = JSON.parse(store.get(COMETS_KEY)?.value ?? "{}");
    expect(rec.comets.length).toBeGreaterThan(0);
  });

  it("rejects (cron shows as failed) when a source failed", async () => {
    const { kv } = fakeKv();
    const f = fakeFetch(() => new Response("", { status: 404 }));
    await expect(runScheduled(CRON_COMETS, { kv, fetch: f, sleep }, NOW)).rejects.toThrow(
      /1 source/,
    );
    await expect(runScheduled(CRON_SATS, { kv, fetch: f, sleep }, NOW)).rejects.toThrow();
    await expect(runScheduled("* * * * *", { kv, fetch: f, sleep }, NOW)).rejects.toThrow(
      /unknown cron/,
    );
  });
});
