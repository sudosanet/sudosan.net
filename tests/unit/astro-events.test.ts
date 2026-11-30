import * as Astronomy from "astronomy-engine";
import { describe, expect, it } from "vitest";

// Expected values: NASA GSFC eclipse catalogue (Espenak), times of greatest eclipse in TD:
//   https://eclipse.gsfc.nasa.gov/SEdecade/SEdecade2021.html
//   https://eclipse.gsfc.nasa.gov/LEdecade/LEdecade2021.html
// (checked 2026-12-01). TD − UT ≈ 69 s; tolerance 10 min.
const TD_UT_MS = 69_000;
const TOL_MS = 10 * 60_000;

function near(actual: Date, tdIso: string) {
  const expected = new Date(tdIso).getTime() - TD_UT_MS;
  expect(Math.abs(actual.getTime() - expected)).toBeLessThan(TOL_MS);
}

describe("2027 eclipses from astronomy-engine (SPEC §11)", () => {
  it("solar: 2027-02-06 annular, 2027-08-02 total", () => {
    const e1 = Astronomy.SearchGlobalSolarEclipse(new Date("2027-01-01T00:00:00Z"));
    expect(e1.kind).toBe(Astronomy.EclipseKind.Annular);
    near(e1.peak.date, "2027-02-06T16:00:47Z");
    const e2 = Astronomy.NextGlobalSolarEclipse(e1.peak);
    expect(e2.kind).toBe(Astronomy.EclipseKind.Total);
    near(e2.peak.date, "2027-08-02T10:07:49Z");
    const e3 = Astronomy.NextGlobalSolarEclipse(e2.peak);
    expect(e3.peak.date.getTime()).toBeGreaterThan(Date.UTC(2028, 0, 1));
  });

  it("lunar: 2027-02-20, 2027-07-18, 2027-08-17 — all penumbral", () => {
    const expected = ["2027-02-20T23:14:06Z", "2027-07-18T16:04:09Z", "2027-08-17T07:14:59Z"];
    let e = Astronomy.SearchLunarEclipse(new Date("2027-01-01T00:00:00Z"));
    for (const td of expected) {
      expect(e.kind).toBe(Astronomy.EclipseKind.Penumbral);
      near(e.peak.date, td);
      e = Astronomy.NextLunarEclipse(e.peak);
    }
    expect(e.peak.date.getTime()).toBeGreaterThan(Date.UTC(2028, 0, 1));
  });
});
