import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { ConstellationFile } from "../../src/sky/data/constellations";

const file = JSON.parse(
  readFileSync(new URL("../../public/data/constellations.v2.json", import.meta.url), "utf8"),
) as ConstellationFile;

describe("constellations.v2.json", () => {
  it("has all 88 IAU constellations (Serpens in two parts)", () => {
    expect(file.constellations).toHaveLength(89);
    expect(new Set(file.constellations.map((c) => c.id)).size).toBe(88);
  });
  it("has J2000 degrees in range and Japanese names", () => {
    for (const c of file.constellations) {
      expect(c.ja.length).toBeGreaterThan(0);
      for (const poly of c.lines)
        for (const [ra, dec] of poly) {
          expect(ra).toBeGreaterThanOrEqual(0);
          expect(ra).toBeLessThan(360);
          expect(Math.abs(dec)).toBeLessThanOrEqual(90);
        }
    }
    expect(file.constellations.find((c) => c.id === "Ori")?.ja).toBe("オリオン座");
  });
  it("has the IAU (Latin) names", () => {
    for (const c of file.constellations) expect(c.la.length).toBeGreaterThan(0);
    const mon = file.constellations.find((c) => c.id === "Mon");
    expect([mon?.la, mon?.en]).toEqual(["Monoceros", "Unicorn"]);
  });
});
