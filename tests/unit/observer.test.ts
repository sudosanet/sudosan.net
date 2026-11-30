import { describe, expect, it } from "vitest";
import { DEFAULT_OBSERVER, resolveObserver, roundForStorage } from "../../src/sky/observer";

const cityByTz = { "Asia/Tokyo": { name: "Tokyo", lat: 35.65, lon: 139.74 } };

describe("resolveObserver", () => {
  it("precise wins", () => {
    const r = resolveObserver({
      precise: { lat: 35.9, lon: 139.6 },
      server: { lat: 35.78, lon: 139.9, city: "Matsudo" },
      timezone: "Asia/Tokyo",
      cityByTz,
    });
    expect(r).toEqual({ lat: 35.9, lon: 139.6, city: "Matsudo", source: "precise" });
  });
  it("cf next", () => {
    const r = resolveObserver({
      server: { lat: 1, lon: 2, city: "X" },
      timezone: "Asia/Tokyo",
      cityByTz,
    });
    expect(r.source).toBe("cf");
    expect(r.city).toBe("X");
  });
  it("cf without city borrows tz city", () => {
    expect(
      resolveObserver({ server: { lat: 1, lon: 2, city: null }, timezone: "Asia/Tokyo", cityByTz })
        .city,
    ).toBe("Tokyo");
  });
  it("tz next", () => {
    const r = resolveObserver({ server: null, timezone: "Asia/Tokyo", cityByTz });
    expect(r).toEqual({ lat: 35.65, lon: 139.74, city: "Tokyo", source: "tz" });
  });
  it("invalid inputs fall through to default", () => {
    expect(
      resolveObserver({
        precise: { lat: Number.NaN, lon: 0 },
        server: { lat: 200, lon: 0, city: "Bad" },
        timezone: "Mars/Base",
        cityByTz,
      }),
    ).toEqual(DEFAULT_OBSERVER);
    expect(resolveObserver({})).toEqual(DEFAULT_OBSERVER);
  });
  it("rounds stored precise to 0.1°", () => {
    expect(roundForStorage(35.8612)).toBe(35.9);
    expect(roundForStorage(-139.6449)).toBe(-139.6);
  });
});
