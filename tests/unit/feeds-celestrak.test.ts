import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { celestrakUrl, parseCelestrakGroup, toOmm } from "../../src/lib/feeds/celestrak.ts";

const fixture = (name: string) =>
  readFileSync(new URL(`../fixtures/feeds/${name}`, import.meta.url), "utf8");

describe("CelesTrak GP JSON", () => {
  it("builds the GP query URL", () => {
    expect(celestrakUrl("stations")).toBe(
      "https://celestrak.org/NORAD/elements/gp.php?GROUP=stations&FORMAT=json",
    );
  });

  it("parses stations (ISS + CSS) and strips extra fields", () => {
    const raw = JSON.parse(fixture("celestrak-stations.json"));
    raw[0].EXTRA_FIELD = 1;
    const omm = parseCelestrakGroup(JSON.stringify(raw), "stations");
    expect(omm.map((o) => o.NORAD_CAT_ID)).toEqual(expect.arrayContaining([25544, 48274]));
    expect(omm[0]).not.toHaveProperty("EXTRA_FIELD");
    expect(Object.keys(omm[0] ?? {})).toHaveLength(17);
  });

  it("keeps only Himawari from geo and QZSS from gnss", () => {
    const geo = parseCelestrakGroup(fixture("celestrak-geo.json"), "geo");
    expect(geo.length).toBeGreaterThan(0);
    expect(geo.every((o) => o.OBJECT_NAME.includes("HIMAWARI"))).toBe(true);
    const gnss = parseCelestrakGroup(fixture("celestrak-gnss.json"), "gnss");
    expect(gnss.length).toBeGreaterThan(0);
    expect(gnss.every((o) => /QZS/.test(o.OBJECT_NAME))).toBe(true);
    expect(JSON.parse(fixture("celestrak-gnss.json")).length).toBeGreaterThan(gnss.length);
  });

  it("rejects invalid records and bodies", () => {
    const [iss] = JSON.parse(fixture("celestrak-stations.json"));
    expect(toOmm(iss)).not.toBeNull();
    expect(toOmm({ ...iss, MEAN_MOTION: "15.5" })).toBeNull();
    expect(toOmm({ ...iss, NORAD_CAT_ID: null })).toBeNull();
    expect(toOmm({ ...iss, EPOCH: "yesterday" })).toBeNull();
    expect(toOmm({ ...iss, OBJECT_ID: null })?.OBJECT_ID).toBe("");
    expect(() => parseCelestrakGroup("GP data has not updated", "starlink")).toThrow(/not JSON/);
    expect(() => parseCelestrakGroup("{}", "visual")).toThrow(/not an array/);
    expect(() => parseCelestrakGroup("[]", "visual")).toThrow(/no valid/);
    expect(() => parseCelestrakGroup(JSON.stringify([{ ...iss, BSTAR: NaN }]), "visual")).toThrow();
  });
});
