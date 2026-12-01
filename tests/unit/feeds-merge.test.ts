import { describe, expect, it } from "vitest";
import { rawGroupRecordText } from "../../src/lib/feeds/celestrak.ts";
import {
  isFresh,
  jsonResponse,
  mergeSatGroups,
  parseGroupsParam,
  readComets,
  readSatsBundle,
  unavailableResponse,
} from "../../src/lib/feeds/merge.ts";
import type { Omm, SatGroupRecord, SatsBundle } from "../../src/sky/data/feeds.ts";
import { SAT_GROUPS } from "../../src/sky/data/feeds.ts";

const omm = (id: number, name = `SAT ${id}`): Omm => ({
  OBJECT_NAME: name,
  OBJECT_ID: "2000-001A",
  EPOCH: "2026-11-30T00:00:00.000000",
  MEAN_MOTION: 15,
  ECCENTRICITY: 0.001,
  INCLINATION: 51.6,
  RA_OF_ASC_NODE: 0,
  ARG_OF_PERICENTER: 0,
  MEAN_ANOMALY: 0,
  EPHEMERIS_TYPE: 0,
  CLASSIFICATION_TYPE: "U",
  NORAD_CAT_ID: id,
  ELEMENT_SET_NO: 999,
  REV_AT_EPOCH: 1,
  BSTAR: 0,
  MEAN_MOTION_DOT: 0,
  MEAN_MOTION_DDOT: 0,
});
const rec = (group: SatGroupRecord["group"], ids: number[]): SatGroupRecord => ({
  group,
  fetchedAt: `2026-12-01T0${SAT_GROUPS.indexOf(group)}:00:00.000Z`,
  omm: ids.map((i) => omm(i)),
});

describe("parseGroupsParam", () => {
  it("defaults to all groups", () => {
    expect(parseGroupsParam(null)).toEqual([...SAT_GROUPS]);
    expect(parseGroupsParam("")).toEqual([...SAT_GROUPS]);
  });
  it("validates and orders by SAT_GROUPS", () => {
    expect(parseGroupsParam("starlink, stations,stations")).toEqual(["stations", "starlink"]);
    expect(parseGroupsParam("GEO")).toEqual(["geo"]);
    expect(parseGroupsParam("stations,active")).toBeNull();
  });
});

describe("mergeSatGroups", () => {
  it("dedupes by NORAD_CAT_ID, first group wins", () => {
    const m = mergeSatGroups([
      rec("stations", [25544, 48274]),
      rec("visual", [25544, 20580]),
      null,
    ]);
    expect(m.sats.map((s) => [s.NORAD_CAT_ID, s.group])).toEqual([
      [25544, "stations"],
      [48274, "stations"],
      [20580, "visual"],
    ]);
    expect(Object.keys(m.fetchedAt)).toEqual(["stations", "visual"]);
  });
});

describe("KV readers", () => {
  const kv = (data: Record<string, unknown>) => async (k: string) =>
    k in data
      ? typeof data[k] === "string"
        ? (data[k] as string)
        : JSON.stringify(data[k])
      : null;

  it("readSats reads requested keys only and merges", async () => {
    const seen: string[] = [];
    const store = kv({
      "sats:stations": rec("stations", [1]),
      "sats:visual": rec("visual", [1, 2]),
    });
    const get = (k: string) => {
      seen.push(k);
      return store(k);
    };
    const text = await readSatsBundle(get, ["stations", "visual"]);
    expect(seen.sort()).toEqual(["sats:stations", "sats:visual"]);
    const bundle = JSON.parse(text ?? "null") as SatsBundle;
    expect(bundle.records.map((r) => r.group)).toEqual(["stations", "visual"]);
    expect(mergeSatGroups(bundle.records).sats).toHaveLength(2);
  });

  it("readSatsBundle → null when nothing usable; skips malformed records", async () => {
    expect(await readSatsBundle(kv({}), [...SAT_GROUPS])).toBeNull();
    expect(await readSatsBundle(kv({ "sats:geo": "not json" }), ["geo"])).toBeNull();
    const text = await readSatsBundle(
      kv({ "sats:geo": "{broken", "sats:gnss": rec("gnss", [7]) }),
      ["geo", "gnss"],
    );
    expect((JSON.parse(text ?? "null") as SatsBundle).records).toHaveLength(1);
  });

  it("raw (unparsed) Starlink records round-trip through the bundle", async () => {
    const body = JSON.stringify(
      Array.from({ length: 120 }, (_, i) => ({ ...omm(40000 + i), EXTRA: 1 })),
    );
    const raw = rawGroupRecordText(body, "starlink", "2026-12-01T00:00:00.000Z");
    expect(raw.count).toBe(120);
    const text = await readSatsBundle(
      kv({ "sats:stations": rec("stations", [25544]), "sats:starlink": raw.text }),
      ["stations", "starlink"],
    );
    const merged = mergeSatGroups((JSON.parse(text ?? "null") as SatsBundle).records);
    expect(merged.sats).toHaveLength(121);
    expect(merged.sats[1].group).toBe("starlink");
    expect(Object.keys(merged.fetchedAt)).toEqual(["stations", "starlink"]);
  });

  it("rawGroupRecordText rejects non-arrays, tiny or invalid payloads", () => {
    expect(() => rawGroupRecordText("<html>", "starlink", "x")).toThrow();
    expect(() => rawGroupRecordText(JSON.stringify([omm(1)]), "starlink", "x")).toThrow(/only 1/);
    const bad = JSON.stringify(Array.from({ length: 120 }, () => ({ NORAD_CAT_ID: "x" })));
    expect(() => rawGroupRecordText(bad, "starlink", "x")).toThrow(/usable/);
  });

  it("readComets validates shape and returns stored text", async () => {
    const body = { fetchedAt: "2026-12-01T03:17:00.000Z", comets: [] };
    expect(await readComets(kv({ comets: body }))).toBe(JSON.stringify(body));
    expect(await readComets(kv({ comets: { comets: [] } }))).toBeNull();
    expect(await readComets(kv({}))).toBeNull();
  });
});

describe("responses", () => {
  it("json + 503", async () => {
    const r = jsonResponse("{}", 200, "public, max-age=3600");
    expect(r.headers.get("content-type")).toMatch(/^application\/json/);
    expect(r.headers.get("cache-control")).toBe("public, max-age=3600");
    const u = unavailableResponse();
    expect(u.status).toBe(503);
    expect(u.headers.get("cache-control")).toBe("no-store");
    expect(await u.json()).toEqual({ error: "unavailable" });
  });
});

describe("isFresh", () => {
  const now = Date.parse("2026-12-01T02:00:00Z");
  it("respects the minimum age", () => {
    expect(isFresh("2026-12-01T01:00:00Z", now, 110 * 60_000)).toBe(true);
    expect(isFresh("2026-12-01T00:00:00Z", now, 110 * 60_000)).toBe(false);
    expect(isFresh(undefined, now, 1)).toBe(false);
    expect(isFresh("junk", now, 1)).toBe(false);
  });
});
