import { describe, expect, it } from "vitest";
import {
  BACKGROUND_TAGS,
  MAG_LIMIT_MAX,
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
    });
  });
});
