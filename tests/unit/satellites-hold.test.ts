import { describe, expect, it } from "vitest";
import type { Omm, SatGroup } from "../../src/lib/feeds/types";
import {
  belowHorizonHoldMs,
  observeSat,
  obsInstant,
  type SatInfo,
  satInfoFromOmm,
} from "../../src/sky/astro/satellites";

const omm = (
  over: Partial<Omm> & Pick<Omm, "MEAN_MOTION" | "ECCENTRICITY" | "INCLINATION">,
  group: SatGroup = "visual",
): Omm & { group: SatGroup } => ({
  OBJECT_NAME: "TEST",
  OBJECT_ID: "2000-000A",
  EPOCH: "2027-01-10T12:00:00.000000",
  RA_OF_ASC_NODE: 120,
  ARG_OF_PERICENTER: 270,
  MEAN_ANOMALY: 10,
  EPHEMERIS_TYPE: 0,
  CLASSIFICATION_TYPE: "U",
  NORAD_CAT_ID: 90000,
  ELEMENT_SET_NO: 999,
  REV_AT_EPOCH: 1,
  BSTAR: 0.0002,
  MEAN_MOTION_DOT: 0.0001,
  MEAN_MOTION_DDOT: 0,
  ...over,
  group,
});

const CASES: [string, Omm & { group: SatGroup }][] = [
  ["ISS-like 420 km", omm({ MEAN_MOTION: 15.5, ECCENTRICITY: 0.0005, INCLINATION: 51.64 })],
  [
    "fresh Starlink train 300 km",
    omm({ MEAN_MOTION: 16.0, ECCENTRICITY: 0.001, INCLINATION: 43 }, "starlink"),
  ],
  ["Starlink shell 550 km", omm({ MEAN_MOTION: 15.06, ECCENTRICITY: 0.0001, INCLINATION: 53 })],
  ["sun-synchronous 800 km", omm({ MEAN_MOTION: 14.2, ECCENTRICITY: 0.001, INCLINATION: 98.6 })],
  ["Molniya", omm({ MEAN_MOTION: 2.006, ECCENTRICITY: 0.72, INCLINATION: 63.4 })],
  ["GTO-like", omm({ MEAN_MOTION: 2.3, ECCENTRICITY: 0.73, INCLINATION: 27, BSTAR: 0 })],
];
const OBSERVERS = [
  { lat: 35.86, lon: 139.65, elevation: 0 }, // Saitama
  { lat: 69.65, lon: 18.96, elevation: 0 }, // Tromsø
  { lat: -33.87, lon: 151.21, elevation: 0 }, // Sydney
];
const T0 = Date.parse("2027-01-10T12:00:00Z");

/** Geometric altitude (deg; observeSat's fast path returns it without refraction). */
const geoAlt = (s: SatInfo, ms: number, obs: (typeof OBSERVERS)[number]) =>
  observeSat(s, obsInstant(new Date(ms), obs), Number.POSITIVE_INFINITY)?.alt ?? Number.NaN;

describe("belowHorizonHoldMs", () => {
  for (const [name, o] of CASES) {
    it(`${name}: stays below the −1° cut for the whole hold window`, () => {
      const s = satInfoFromOmm(o);
      if (!s) throw new Error("satrec");
      let below = 0;
      let held = 0;
      for (const obs of OBSERVERS) {
        // One start every 7 min over 12 h; inside each hold window, check every 5 s.
        for (let t = T0; t < T0 + 12 * 3600_000; t += 7 * 60_000) {
          const r = observeSat(s, obsInstant(new Date(t), obs), -1);
          if (!r) continue;
          const hold = belowHorizonHoldMs(s, r.alt, r.rangeKm);
          if (r.alt < -1) below++;
          else expect(hold).toBe(0);
          if (hold <= 0) continue;
          held++;
          for (let u = t - hold; u <= t + hold; u += 5000) {
            expect(geoAlt(s, u, obs)).toBeLessThan(-1);
          }
        }
      }
      // Effective: most below-horizon instants get a hold.
      expect(held / below).toBeGreaterThan(0.6);
    });
  }

  it("returns 0 near the horizon and above it", () => {
    const s = satInfoFromOmm(CASES[0][1]);
    if (!s) throw new Error("satrec");
    expect(belowHorizonHoldMs(s, 10, 800)).toBe(0);
    expect(belowHorizonHoldMs(s, -0.5, 2300)).toBe(0);
    expect(belowHorizonHoldMs(s, -2, Number.NaN)).toBe(0);
  });
});
