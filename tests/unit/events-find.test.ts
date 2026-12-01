import { readFileSync } from "node:fs";
import * as Astronomy from "astronomy-engine";
import { beforeAll, describe, expect, it } from "vitest";
import type { CometElements } from "../../src/lib/feeds/types";
import namesJa from "../../src/sky/data/names-ja.json";
import { decodeStars, type StarNameEntry } from "../../src/sky/data/stars-format";
import { eventsCacheKey, roundCoord } from "../../src/sky/events/client";
import { findComets } from "../../src/sky/events/comets";
import { findEvents, type MeteorShowersFile, type SkyEvent } from "../../src/sky/events/index";
import { bayerLabel, brightStarsFromCatalog } from "../../src/sky/events/stars";
import cometsFx from "../fixtures/events/comets-horizons.json";

// Expected 2027 eclipses (NASA GSFC, Espenak; checked 2026-12-01):
//   https://eclipse.gsfc.nasa.gov/SEdecade/SEdecade2021.html
//     2027-02-06 Annular 16:00:47 TD — "S. America, Antarctica, w & s Africa"
//     2027-08-02 Total   10:07:49 TD — "Africa, Europe, Mid East, w & s Asia"   (not Japan)
//   https://eclipse.gsfc.nasa.gov/LEdecade/LEdecade2021.html
//     2027-02-20 Penumbral 23:14:06 TD — "Americas, Europe, Africa, Asia"  (Moon set in Japan)
//     2027-07-18 Penumbral 16:04:09 TD — "e Africa, Asia, Australia, Pacific"
//     2027-08-17 Penumbral 07:14:59 TD — "Pacific, Americas"
// Venus–Mars 2027-11-25: closest approach 00:39 UT per derekscope.co.uk/2027-mars-events-2
//   (cross-checked against astronomy-engine below).
const SAITAMA = { lat: 35.86, lon: 139.65, elevation: 0 };
const TD_UT_MS = 69_000;

function readStars() {
  const buf = readFileSync("public/data/stars.v1.bin");
  const stars = decodeStars(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  const names = JSON.parse(
    readFileSync("public/data/starnames.v1.json", "utf8"),
  ) as StarNameEntry[];
  return { stars, names };
}

const meteorShowers = JSON.parse(
  readFileSync("public/data/meteor-showers.json", "utf8"),
) as MeteorShowersFile;

let events: SkyEvent[] = [];
const byKind = (k: SkyEvent["kind"]) => events.filter((e) => e.kind === k);
const near = (iso: string, tdIso: string, tolMin: number) =>
  Math.abs(Date.parse(iso) - (Date.parse(tdIso) - TD_UT_MS)) < tolMin * 60_000;

beforeAll(() => {
  const { stars, names } = readStars();
  const start = new Date("2027-01-01T00:00:00Z");
  const brightStars = brightStarsFromCatalog(stars, names, namesJa, start);
  const t0 = performance.now();
  events = findEvents({ observer: SAITAMA, start, days: 365, meteorShowers, brightStars });
  const ms = performance.now() - t0;
  console.log(`findEvents 2027 Saitama: ${events.length} events in ${ms.toFixed(0)} ms`);
  for (const e of events.slice(0, 20)) {
    console.log(`  ${e.time} ${e.visible ? "✓" : "·"} ${e.name.en} — ${e.detail?.en ?? ""}`);
  }
  expect(ms).toBeLessThan(5000); // target < 2 s in the worker
}, 30_000);

describe("findEvents — 2027, Saitama", () => {
  it("is sorted by time with unique ids, all inside the window", () => {
    for (let i = 1; i < events.length; i++) {
      expect(Date.parse(events[i].time)).toBeGreaterThanOrEqual(Date.parse(events[i - 1].time));
    }
    expect(new Set(events.map((e) => e.id)).size).toBe(events.length);
    for (const e of events) {
      expect(e.time >= "2027-01-01").toBe(true);
      expect(e.time < "2028-01-01").toBe(true);
      expect(Number.isFinite(e.alt) && Number.isFinite(e.az)).toBe(true);
      expect(e.name.ja.length && e.name.en.length).toBeTruthy();
    }
  });

  it("solar eclipses: both global ones, neither visible from Japan", () => {
    const s = byKind("solar-eclipse");
    expect(s).toHaveLength(2);
    expect(s[0].name.en).toBe("Annular solar eclipse");
    expect(near(s[0].time, "2027-02-06T16:00:47Z", 10)).toBe(true);
    expect(s[1].name.en).toBe("Total solar eclipse");
    expect(near(s[1].time, "2027-08-02T10:07:49Z", 10)).toBe(true);
    expect(s.every((e) => !e.visible && e.detail?.en === "not visible here")).toBe(true);
  });

  it("solar eclipse 2027-08-02 is total and visible from Luxor (on the path of totality)", () => {
    const luxor = { lat: 25.69, lon: 32.64, elevation: 0 };
    const ev = findEvents({
      observer: luxor,
      start: new Date("2027-07-01T00:00:00Z"),
      days: 60,
      meteorShowers: { showers: [] },
      brightStars: [],
    }).filter((e) => e.kind === "solar-eclipse");
    expect(ev).toHaveLength(1);
    expect(ev[0].visible).toBe(true);
    expect(ev[0].name.ja).toBe("皆既日食");
    expect(ev[0].alt).toBeGreaterThan(60);
  });

  it("lunar eclipses: three penumbral; only 2027-07-18 visible here", () => {
    const l = byKind("lunar-eclipse");
    expect(l.map((e) => e.name.en)).toEqual(Array(3).fill("Penumbral lunar eclipse"));
    expect(near(l[0].time, "2027-02-20T23:14:06Z", 10)).toBe(true);
    expect(near(l[1].time, "2027-07-18T16:04:09Z", 10)).toBe(true);
    expect(near(l[2].time, "2027-08-17T07:14:59Z", 10)).toBe(true);
    expect(l.map((e) => e.visible)).toEqual([false, true, false]);
    expect(l[1].alt).toBeGreaterThan(10);
  });

  it("Perseids 2027: peak 2027-08-13 08:19 UT, visible, time = best dark moment", () => {
    const p = byKind("meteor").find((e) => e.id.startsWith("meteor:PER:"));
    expect(p).toBeDefined();
    if (!p) return;
    expect(p.id).toBe("meteor:PER:2027-08-13T08:19Z");
    expect(p.name).toEqual({ ja: "ペルセウス座流星群 極大", en: "Perseids peak" });
    expect(p.visible).toBe(true);
    const t = Date.parse(p.time);
    expect(Math.abs(t - Date.parse("2027-08-13T08:19:00Z"))).toBeLessThanOrEqual(18 * 3_600_000);
    const o = new Astronomy.Observer(SAITAMA.lat, SAITAMA.lon, 0);
    const sun = Astronomy.Equator(Astronomy.Body.Sun, new Date(t), o, true, true);
    expect(Astronomy.Horizon(new Date(t), o, sun.ra, sun.dec).altitude).toBeLessThanOrEqual(-12);
    expect(p.alt).toBeGreaterThanOrEqual(20);
  });

  it("meteor showers: ZHR ≥ 10 only", () => {
    const codes = byKind("meteor").map((e) => e.id.split(":")[1]);
    expect(codes).toEqual(["QUA", "LYR", "ETA", "SDA", "PER", "ORI", "LEO", "GEM", "URS"]);
  });

  it("Venus–Mars 2027-11-25: found, < 0.5°, consistent with astronomy-engine", () => {
    const c = byKind("conjunction").find((e) => e.id.startsWith("conjunction:Venus-Mars:"));
    expect(c).toBeDefined();
    if (!c) return;
    expect(c.time.slice(0, 10)).toBe("2027-11-25");
    expect(c.visible).toBe(true);
    // Geocentric minimum from astronomy-engine directly.
    const sep = (t: Astronomy.AstroTime) =>
      Astronomy.AngleBetween(
        Astronomy.GeoVector(Astronomy.Body.Venus, t, true),
        Astronomy.GeoVector(Astronomy.Body.Mars, t, true),
      );
    const t0 = Astronomy.MakeTime(new Date("2027-11-24T12:00:00Z"));
    const tMin = Astronomy.Search(
      (t) => {
        const h = 1 / 1440;
        return sep(t.AddDays(h)) - sep(t.AddDays(-h));
      },
      t0,
      t0.AddDays(1),
    );
    expect(tMin).not.toBeNull();
    if (!tMin) return;
    expect(Math.abs(tMin.date.getTime() - Date.parse("2027-11-25T00:39:00Z"))).toBeLessThan(
      90 * 60_000,
    );
    const atEvent = sep(Astronomy.MakeTime(new Date(c.time)));
    expect(atEvent).toBeLessThan(0.5);
    expect(c.name.en).toMatch(/^Venus–Mars conjunction \(0\.\d°\)$/);
  });

  it("conjunctions satisfy the rules (< 2°, both ≥ 10°, Sun ≤ −6°) at `time`", () => {
    const o = new Astronomy.Observer(SAITAMA.lat, SAITAMA.lon, 0);
    const conj = byKind("conjunction");
    expect(conj.length).toBeGreaterThan(0);
    for (const c of conj) {
      const [a, b] = c.id.split(":")[1].split("-") as [Astronomy.Body, Astronomy.Body];
      const t = Astronomy.MakeTime(new Date(c.time));
      const ea = Astronomy.Equator(a, t, o, true, true);
      const eb = Astronomy.Equator(b, t, o, true, true);
      expect(Astronomy.AngleBetween(ea.vec, eb.vec)).toBeLessThan(2);
      expect(Astronomy.Horizon(t, o, ea.ra, ea.dec, "normal").altitude).toBeGreaterThanOrEqual(10);
      expect(Astronomy.Horizon(t, o, eb.ra, eb.dec, "normal").altitude).toBeGreaterThanOrEqual(10);
      const s = Astronomy.Equator(Astronomy.Body.Sun, t, o, true, true);
      expect(Astronomy.Horizon(t, o, s.ra, s.dec).altitude).toBeLessThanOrEqual(-6);
    }
  });

  it("occultations: Pleiades series — Alcyone on 2027-11-14, geometry consistent", () => {
    const occ = byKind("occultation");
    const alc = occ.find((e) => e.id.startsWith("occultation:Alcyone:2027-11-14"));
    expect(alc).toBeDefined();
    const o = new Astronomy.Observer(SAITAMA.lat, SAITAMA.lon, 0);
    const { stars, names } = readStars();
    const bright = brightStarsFromCatalog(stars, names, namesJa, new Date("2027-01-01"));
    for (const e of occ) {
      if (!e.start || !e.end) throw new Error("occultation without contacts");
      const key = e.id.split(":")[1];
      const star = bright.find((s) => s.name.en.replace(/\s+/g, "_") === key);
      const margin = (iso: string) => {
        const t = Astronomy.MakeTime(new Date(iso));
        const m = Astronomy.Equator(Astronomy.Body.Moon, t, o, false, false);
        const semi = (Math.asin(1737.4 / (m.dist * Astronomy.KM_PER_AU)) * 180) / Math.PI;
        const target = star
          ? (() => {
              const r = (star.ra * Math.PI) / 180;
              const d = (star.dec * Math.PI) / 180;
              return new Astronomy.Vector(
                Math.cos(d) * Math.cos(r),
                Math.cos(d) * Math.sin(r),
                Math.sin(d),
                t,
              );
            })()
          : Astronomy.Equator(key as Astronomy.Body, t, o, false, false).vec;
        return Astronomy.AngleBetween(m.vec, target) - semi;
      };
      expect(margin(e.time)).toBeLessThan(0);
      expect(Math.abs(margin(e.start))).toBeLessThan(0.01);
      expect(Math.abs(margin(e.end))).toBeLessThan(0.01);
      expect(e.alt).toBeGreaterThanOrEqual(2);
    }
  });
});

describe("comets", () => {
  it("C/2023 A3: brightest in October 2024, ≤ 8 mag, visible from Saitama", () => {
    const c = cometsFx.comets[0].elements as CometElements;
    const ev = findComets(
      { fetchedAt: "", comets: [c, { ...c, designation: "X/faint", name: "faint", H: 20 }] },
      SAITAMA,
      Date.parse("2024-09-01T00:00:00Z"),
      Date.parse("2024-11-30T00:00:00Z"),
    );
    expect(ev).toHaveLength(1);
    const e = ev[0];
    expect(e.kind).toBe("comet");
    expect(e.mag).toBeLessThanOrEqual(8);
    expect(e.time > "2024-09-20" && e.time < "2024-10-20").toBe(true);
    expect(e.name.en).toBe("C/2023 A3 (Tsuchinshan-ATLAS) at its brightest");
  });
});

describe("helpers", () => {
  it("bayerLabel", () => {
    expect(bayerLabel("16Alp Boo")).toBe("α Boo");
    expect(bayerLabel("Alp1Cen")).toBe("α1 Cen");
    expect(bayerLabel("9 Tau")).toBe("9 Tau");
  });

  it("brightStarsFromCatalog: mag ≤ 3.5 with names", () => {
    const { stars, names } = readStars();
    const b = brightStarsFromCatalog(stars, names, namesJa, new Date("2027-01-01"));
    expect(b.length).toBeGreaterThan(200);
    expect(b.every((s) => s.mag <= 3.5)).toBe(true);
    const reg = b.find((s) => s.name.en === "Regulus");
    expect(reg?.name.ja).toBe("レグルス");
    expect(reg?.ra).toBeCloseTo(152.09, 1);
  });

  it("cache key uses 0.1°-rounded coordinates only", () => {
    const k = eventsCacheKey({ lat: 35.86123, lon: 139.64987 }, new Date("2027-01-01T05:00Z"), {
      sats: {},
    });
    expect(k).toBe("sky-events:v2:35.9,139.6:2027-01-01:s");
    expect(k).not.toContain("35.86");
    expect(roundCoord(-0.04)).toBeCloseTo(0, 10);
  });
});
