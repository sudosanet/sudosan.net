import { describe, expect, it, vi } from "vitest";
import { GaiaTileLoader } from "../../src/sky/gaia/loader.ts";
import { LRU } from "../../src/sky/gaia/lru.ts";

describe("LRU", () => {
  it("evicts least recently used and calls onEvict", () => {
    const evicted: string[] = [];
    const l = new LRU<string, number>(3, (k) => evicted.push(k));
    l.set("a", 1);
    l.set("b", 2);
    l.set("c", 3);
    l.get("a"); // a is now most recent
    l.set("d", 4);
    expect(evicted).toEqual(["b"]);
    expect(l.peek("b")).toBeUndefined();
    l.peek("c"); // peek does not refresh
    l.set("e", 5);
    expect(evicted).toEqual(["b", "c"]);
    expect(l.size).toBe(3);
    l.clear();
    expect(evicted.length).toBe(5);
  });
});

const TSV = "# Completeness = 1/5\nsource_id\tra\tdec\tphot_g_mean_mag\tbp_rp\n1\t10\t20\t12\t1\n";

describe("GaiaTileLoader", () => {
  it("limits concurrency, aborts tiles that left the view, caches 404 as empty", async () => {
    const signals = new Map<string, AbortSignal>();
    const resolvers = new Map<string, (r: Response) => void>();
    const fetchMock = vi.fn((url: string, init?: RequestInit) => {
      signals.set(url, init?.signal as AbortSignal);
      return new Promise<Response>((res) => resolvers.set(url, res));
    });
    const evicted: string[] = [];
    const loader = new GaiaTileLoader({
      baseUrl: "https://h",
      maxConcurrent: 2,
      capacity: 2,
      fetch: fetchMock as unknown as typeof fetch,
      onEvict: (t) => evicted.push(`${t.order}/${t.npix}`),
    });
    const refs = [0, 1, 2].map((n) => ({ order: 1, npix: n }));
    loader.request(refs);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(loader.pending).toBe(2);

    // Tile 1 leaves the view → aborted; tile 2 starts.
    loader.request([refs[0], refs[2]]);
    expect(signals.get("https://h/Norder1/Dir0/Npix1.tsv")?.aborted).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(3);

    resolvers.get("https://h/Norder1/Dir0/Npix0.tsv")?.(new Response(TSV));
    resolvers.get("https://h/Norder1/Dir0/Npix2.tsv")?.(new Response("", { status: 404 }));
    await vi.waitFor(() => expect(loader.pending).toBe(0));
    expect(loader.peek(1, 0)?.count).toBe(1);
    expect(loader.peek(1, 2)?.count).toBe(0);
    expect(loader.peek(1, 2)?.complete).toBe(true);

    // Capacity 2: a third tile evicts the least recently used one.
    loader.get(1, 2);
    loader.request([{ order: 2, npix: 5 }]);
    resolvers.get("https://h/Norder2/Dir0/Npix5.tsv")?.(new Response(TSV));
    await vi.waitFor(() => expect(loader.peek(2, 5)).toBeDefined());
    expect(evicted).toEqual(["1/0"]);
    loader.dispose();
  });
});
