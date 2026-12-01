import { describe, expect, it } from "vitest";
import {
  BACKGROUND_TAGS,
  MAG_LIMIT_MAX,
  pickTagged,
  satSettings,
  tagVisible,
} from "../../src/sky/sat-settings";

describe("satellite tag settings", () => {
  it("tags by brightness only (Starlink or not)", () => {
    expect(tagVisible({ mag: -1.8 }, BACKGROUND_TAGS)).toBe(true); // ISS
    expect(tagVisible({ mag: 2.5 }, BACKGROUND_TAGS)).toBe(true);
    expect(tagVisible({ mag: 3 }, BACKGROUND_TAGS)).toBe(false);
    expect(tagVisible({ mag: 5.2 }, BACKGROUND_TAGS)).toBe(false); // typical Starlink
    expect(tagVisible({ mag: 5.2 }, { ...BACKGROUND_TAGS, magLimit: 6 })).toBe(true);
    expect(tagVisible({ mag: -3 }, { ...BACKGROUND_TAGS, tags: false })).toBe(false);
  });
  it("sanitizes stored values", () => {
    expect(satSettings.sanitize(null)).toEqual(BACKGROUND_TAGS);
    expect(satSettings.sanitize({ tags: "yes", names: false, magLimit: 99 })).toEqual({
      tags: true,
      names: false,
      magLimit: MAG_LIMIT_MAX,
      minTags: 5,
    });
  });
  it("tops up to 5 of the brightest when few pass the limit", () => {
    const sats = [4.8, 3.9, 6.1, 5.5, 4.2, 5.0, 5.9].map((mag, i) => ({ mag, i }));
    expect(pickTagged(sats, BACKGROUND_TAGS).map((s) => s.mag)).toEqual([3.9, 4.2, 4.8, 5.0, 5.5]);
    const busy = [-1, 0, 1, 2, 2.2, 2.4, 6].map((mag) => ({ mag }));
    expect(pickTagged(busy, BACKGROUND_TAGS)).toHaveLength(6); // all six that pass, no top-up
    expect(pickTagged(sats, { ...BACKGROUND_TAGS, tags: false })).toEqual([]);
    // Late night: nothing lit → the intrinsically brightest shadowed ones, lit ones first.
    const night = [
      { mag: -1.8, inShadow: true },
      { mag: 4.5, inShadow: true },
      { mag: 5.6 },
      { mag: 2.0, inShadow: true },
    ];
    expect(pickTagged(night, BACKGROUND_TAGS).map((s) => s.mag)).toEqual([5.6, -1.8, 2.0, 4.5]);
  });
});
