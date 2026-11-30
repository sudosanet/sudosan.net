import { describe, expect, it } from "vitest";
import {
  compassPoint,
  MOON_PHASES,
  moonPhaseIndex,
  moonSummary,
  planetsSummary,
} from "../../src/sky/astro/index.ts";

const saitama = { lat: 35.86, lon: 139.65, elevation: 0 };

describe("compassPoint", () => {
  it("8 and 16 points, both languages", () => {
    expect(compassPoint(0)).toEqual({ ja: "北", en: "N" });
    expect(compassPoint(359)).toEqual({ ja: "北", en: "N" });
    expect(compassPoint(135)).toEqual({ ja: "南東", en: "SE" });
    expect(compassPoint(200)).toEqual({ ja: "南", en: "S" });
    expect(compassPoint(200, 16)).toEqual({ ja: "南南西", en: "SSW" });
    expect(compassPoint(-90)).toEqual({ ja: "西", en: "W" });
  });
});

describe("planetsSummary", () => {
  it("night: lists planets currently above the horizon", () => {
    // 2026-12-20 23:00 JST — Jupiter is up (see astrometry fixture)
    const s = planetsSummary(new Date("2026-12-20T14:00:00Z"), saitama);
    expect(s.mode).toBe("now");
    expect(s.sunAlt).toBeLessThan(-6);
    const jup = s.planets.find((p) => p.id === "Jupiter");
    expect(jup).toBeDefined();
    expect(jup?.alt).toBeGreaterThan(0);
    expect(s.text.en).toMatch(/Jupiter (N|NE|E|SE|S|SW|W|NW) \d+°/);
    expect(s.text.ja).toContain("木星");
    for (const p of s.planets) expect(p.mag).toBeLessThanOrEqual(6);
    // brightest first
    for (let i = 1; i < s.planets.length; i++)
      expect(s.planets[i].mag).toBeGreaterThanOrEqual(s.planets[i - 1].mag);
  });

  it("day: lists planets up tonight with best time", () => {
    // 2026-12-20 12:00 JST
    const s = planetsSummary(new Date("2026-12-20T03:00:00Z"), saitama, { timeZone: "Asia/Tokyo" });
    expect(s.mode).toBe("tonight");
    expect(s.night).toBeDefined();
    expect(s.night?.start.getTime()).toBeGreaterThan(Date.UTC(2026, 11, 20, 3));
    expect(s.planets.length).toBeGreaterThan(0);
    for (const p of s.planets) {
      expect(p.alt).toBeGreaterThanOrEqual(10);
      expect(p.at.getTime()).toBeGreaterThanOrEqual(s.night?.start.getTime() ?? 0);
      expect(p.at.getTime()).toBeLessThanOrEqual(s.night?.end.getTime() ?? 0);
    }
    expect(s.text.en.startsWith("Tonight: ")).toBe(true);
    expect(s.text.ja.startsWith("今夜: ")).toBe(true);
    expect(s.text.en).toMatch(/\(\d\d:\d\d\)/);
  });

  it("polar day: no dark window → no planets, sane text", () => {
    const s = planetsSummary(new Date("2027-06-21T12:00:00Z"), {
      lat: 78.22,
      lon: 15.65,
      elevation: 0,
    });
    expect(s.mode).toBe("tonight");
    expect(s.night).toBeUndefined();
    expect(s.planets).toEqual([]);
    expect(s.text.en).toBe("No planets tonight");
  });
});

describe("moonSummary", () => {
  it("phase index boundaries", () => {
    expect(moonPhaseIndex(0)).toBe(0);
    expect(moonPhaseIndex(350)).toBe(0);
    expect(moonPhaseIndex(30)).toBe(1);
    expect(moonPhaseIndex(90)).toBe(2);
    expect(moonPhaseIndex(180)).toBe(4);
    expect(moonPhaseIndex(270)).toBe(6);
    expect(moonPhaseIndex(300)).toBe(7);
    expect(MOON_PHASES).toHaveLength(8);
  });

  it("full moon near 2027-04-20 01:00 UTC (fixture: 99 % lit)", () => {
    const m = moonSummary(new Date("2027-04-20T01:00:00Z"));
    expect(m.phaseName).toEqual({ ja: "満月", en: "Full Moon" });
    expect(m.illuminationPct).toBeGreaterThanOrEqual(97);
    expect(m.ageDays).toBeGreaterThan(12);
    expect(m.ageDays).toBeLessThan(16.5);
  });

  it("age resets after new moon and is consistent with phase", () => {
    for (let d = 0; d < 60; d += 1.7) {
      const date = new Date(Date.UTC(2027, 0, 1) + d * 86400000);
      const m = moonSummary(date);
      expect(m.ageDays).toBeGreaterThanOrEqual(0);
      expect(m.ageDays).toBeLessThan(30.6);
      expect(Math.abs(m.ageDays - (m.phase / 360) * 29.53)).toBeLessThan(1.5);
      expect(m.illuminationPct).toBeGreaterThanOrEqual(0);
      expect(m.illuminationPct).toBeLessThanOrEqual(100);
    }
  });
});
