import { describe, expect, it } from "vitest";
import type { Omm, SatGroup } from "../../src/lib/feeds/types";
import { apparentRefractionDeg, refractionDeg } from "../../src/sky/astro/refraction";
import { observeSat, obsInstant, satInfoFromOmm } from "../../src/sky/astro/satellites";

// ISS-like elements (shape of a CelesTrak OMM record); epoch close to the test instants.
const iss: Omm & { group: SatGroup } = {
  OBJECT_NAME: "ISS (ZARYA)",
  OBJECT_ID: "1998-067A",
  EPOCH: "2027-01-10T12:00:00.000000",
  MEAN_MOTION: 15.5,
  ECCENTRICITY: 0.0005,
  INCLINATION: 51.64,
  RA_OF_ASC_NODE: 120,
  ARG_OF_PERICENTER: 60,
  MEAN_ANOMALY: 300,
  EPHEMERIS_TYPE: 0,
  CLASSIFICATION_TYPE: "U",
  NORAD_CAT_ID: 25544,
  ELEMENT_SET_NO: 999,
  REV_AT_EPOCH: 1,
  BSTAR: 0.0002,
  MEAN_MOTION_DOT: 0.0001,
  MEAN_MOTION_DDOT: 0,
  group: "stations",
};
const saitama = { lat: 35.86, lon: 139.65, elevation: 0 };

describe("satellites", () => {
  it("builds a satrec and uses the ISS standard magnitude", () => {
    const s = satInfoFromOmm(iss);
    expect(s?.norad).toBe(25544);
    expect(s?.stdMag).toBe(-1.8);
  });

  it("geostationary/GNSS groups have no naked-eye magnitude", () => {
    expect(Number.isNaN(satInfoFromOmm({ ...iss, NORAD_CAT_ID: 1, group: "geo" })?.stdMag)).toBe(
      true,
    );
  });

  it("propagates to a plausible ISS orbit over a day of samples", () => {
    const s = satInfoFromOmm(iss);
    if (!s) throw new Error("no satrec");
    let maxAlt = -90;
    let sawSunlitUp = false;
    for (let k = 0; k < 24 * 60; k++) {
      const t = obsInstant(new Date(Date.parse("2027-01-10T12:00:00Z") + k * 60_000), saitama);
      const o = observeSat(s, t);
      if (!o) throw new Error("propagation failed");
      expect(o.heightKm).toBeGreaterThan(330);
      expect(o.heightKm).toBeLessThan(460);
      expect(o.az).toBeGreaterThanOrEqual(0);
      expect(o.az).toBeLessThan(360);
      maxAlt = Math.max(maxAlt, o.alt);
      if (o.alt > 10 && o.sunlit) {
        sawSunlitUp = true;
        // Range ≥ height; magnitude within the ISS's real span (≈ −4 … +3).
        expect(o.rangeKm).toBeGreaterThan(o.heightKm - 1);
        expect(o.mag).toBeGreaterThan(-4.5);
        expect(o.mag).toBeLessThan(3.5);
      }
    }
    // 51.6° orbit passes over 35.9° N daily.
    expect(maxAlt).toBeGreaterThan(30);
    expect(sawSunlitUp).toBe(true);
  });

  it("fast path skips work below the horizon", () => {
    const s = satInfoFromOmm(iss);
    if (!s) throw new Error("no satrec");
    const t = obsInstant(new Date("2027-01-10T12:00:00Z"), saitama);
    const full = observeSat(s, t);
    const fast = observeSat(s, t, 90);
    expect(fast?.sunlit).toBe(false);
    expect(fast?.alt).toBeCloseTo(full ? full.alt - refractionDeg(fast?.alt ?? 0) : 0, 0);
  });

  it("refracts a geometric altitude like the stars do (true → apparent)", () => {
    expect(refractionDeg(0) * 60).toBeCloseTo(28.9, 0);
    expect(Math.abs(refractionDeg(90))).toBeLessThan(0.001);
    // Inverse pair: apparent − apparentRefraction(apparent) ≈ true, to ≲ 0.1′.
    for (const h of [0, 5, 20, 60]) {
      const app = h + refractionDeg(h);
      expect(Math.abs(app - apparentRefractionDeg(app) - h) * 60).toBeLessThan(0.1);
    }
  });
});
