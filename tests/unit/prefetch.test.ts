import { gzipSync } from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";

const bytes = new Uint8Array([1, 2, 3, 4, 250, 251, 252, 253]);

async function load() {
  vi.resetModules();
  return import("../../src/sky/prefetch");
}

afterEach(() => vi.unstubAllGlobals());

describe("sky prefetch", () => {
  it("decompresses the gzip copy", async () => {
    const fetch = vi.fn(async () => new Response(new Uint8Array(gzipSync(bytes))));
    vi.stubGlobal("fetch", fetch);
    const { fetchStarBinary } = await load();
    const buf = await fetchStarBinary("/a.bin", "/a.bin.gz");
    expect(new Uint8Array(buf)).toEqual(bytes);
    expect(fetch).toHaveBeenCalledWith("/a.bin.gz");
  });

  it("falls back to the plain file when the gzip copy is not gzip", async () => {
    // e.g. a server that already decoded it: the stream throws, the raw file is used.
    const fetch = vi.fn(async (url: string) =>
      url.endsWith(".gz") ? new Response(new Uint8Array([9, 9, 9])) : new Response(bytes),
    );
    vi.stubGlobal("fetch", fetch);
    const { fetchStarBinary } = await load();
    expect(new Uint8Array(await fetchStarBinary("/a.bin", "/a.bin.gz"))).toEqual(bytes);
  });

  it("reuses a prefetched response once, then fetches again", async () => {
    const fetch = vi.fn(async () => new Response("x"));
    vi.stubGlobal("fetch", fetch);
    const { prefetchSkyData, take, MOON_URL } = await load();
    prefetchSkyData(true);
    const n = fetch.mock.calls.length;
    await take(MOON_URL);
    expect(fetch.mock.calls.length).toBe(n);
    await take(MOON_URL);
    expect(fetch.mock.calls.length).toBe(n + 1);
  });

  it("prefetches the Milky Way map the starting tier uses", async () => {
    const fetch = vi.fn(async () => new Response("x"));
    vi.stubGlobal("fetch", fetch);
    const m = await load();
    m.prefetchSkyData(false);
    const urls = fetch.mock.calls.map((c) => (c as unknown[])[0]);
    expect(urls).toContain(m.MILKY_WAY_LO_URL);
    expect(urls).not.toContain(m.MILKY_WAY_HI_URL);
    expect(urls).toContain(m.STARS_GZ_URL);
  });
});
