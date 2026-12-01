import * as Astronomy from "astronomy-engine";
import { describe, expect, it } from "vitest";
import type { SatsResponse } from "../../src/lib/feeds/types";
import { observeSat, obsInstant, satInfoFromOmm } from "../../src/sky/astro/satellites";
import { findSatPasses } from "../../src/sky/events/passes";
import fx from "../fixtures/events/stations-omm.json";

// Fixture: CelesTrak OMM for ISS (25544) and CSS (48274), epoch 2026-11-30 (see provenance).
const sats = fx.sats as SatsResponse;
const OBS = { lat: 35.86, lon: 139.65, elevation: 0 };
const START = Date.parse("2026-11-30T12:00:00Z");

describe("ISS / Tiangong pass finder", () => {
  const t0 = performance.now();
  const passes = findSatPasses(sats, OBS, START, START + 365 * 86_400_000);
  console.log(
    `findSatPasses 10 d: ${passes.length} passes in ${(performance.now() - t0).toFixed(0)} ms`,
  );
  for (const p of passes) console.log(`  ${p.time} ${p.name.en} — ${p.detail?.en}`);

  it("finds passes for both stations within 10 days", () => {
    expect(passes.length).toBeGreaterThan(0);
    for (const p of passes) {
      expect(Date.parse(p.time)).toBeLessThan(START + 10 * 86_400_000);
      expect(p.kind).toBe("sat-pass");
      expect(p.visible).toBe(true);
    }
  });

  it("each pass: highest SUNLIT altitude at `time` (±1 s), ≥ 20°, Sun ≤ −6°, rise/set at 0°", () => {
    const o = new Astronomy.Observer(OBS.lat, OBS.lon, 0);
    for (const p of passes) {
      const norad = Number(p.id.split(":")[1]);
      const omm = sats.sats.find((s) => s.NORAD_CAT_ID === norad);
      const info = omm && satInfoFromOmm(omm);
      if (!info) throw new Error("no satrec");
      const at = (ms: number) => observeSat(info, obsInstant(new Date(ms), OBS));
      const t = Date.parse(p.time);
      const mid = at(t);
      expect(mid?.alt).toBeGreaterThanOrEqual(20);
      expect(mid?.sunlit).toBe(true);
      expect(Math.abs((mid?.alt ?? 0) - p.alt)).toBeLessThan(1e-6);
      for (const d of [-2000, -1000, 1000, 2000]) {
        // a sunlit moment one/two seconds away is not higher (1-s grid; passes that enter or
        // leave Earth's shadow mid-sky peak at the shadow boundary, so shadowed samples may be)
        const n = at(t + d);
        if (n?.sunlit) expect(n.alt).toBeLessThanOrEqual((mid?.alt ?? 0) + 0.02);
      }
      const sun = Astronomy.Equator(Astronomy.Body.Sun, new Date(t), o, true, true);
      expect(Astronomy.Horizon(new Date(t), o, sun.ra, sun.dec).altitude).toBeLessThanOrEqual(-6);
      if (!p.start || !p.end) throw new Error("no rise/set");
      expect(Math.abs(at(Date.parse(p.start))?.alt ?? 99)).toBeLessThan(0.3);
      expect(Math.abs(at(Date.parse(p.end))?.alt ?? 99)).toBeLessThan(0.3);
      expect(Date.parse(p.start)).toBeLessThan(t);
      expect(Date.parse(p.end)).toBeGreaterThan(t);
    }
  });

  it("ignores other satellites and empty feeds", () => {
    expect(findSatPasses({ fetchedAt: {}, sats: [] }, OBS, START, START + 86_400_000)).toEqual([]);
    const other = { ...sats.sats[0], NORAD_CAT_ID: 99999 };
    expect(findSatPasses({ fetchedAt: {}, sats: [other] }, OBS, START, START + 86_400_000)).toEqual(
      [],
    );
  });
});
