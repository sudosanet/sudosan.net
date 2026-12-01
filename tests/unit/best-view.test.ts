import { describe, expect, it } from "vitest";
import { computeSkyFrame } from "../../src/sky/astro/frame";
import { bestAzimuth } from "../../src/sky/best-view";
import type { DecodedStars } from "../../src/sky/data/stars-format";

const empty: DecodedStars = {
  count: 0,
  positions: new Float32Array(0),
  mag: new Float32Array(0),
  bv: new Float32Array(0),
  pmRa: new Float32Array(0),
  pmDec: new Float32Array(0),
};
const dirAt = (az: number, alt: number): [number, number, number] => {
  const a = (alt * Math.PI) / 180;
  const z = (az * Math.PI) / 180;
  return [Math.cos(a) * Math.sin(z), Math.sin(a), -Math.cos(a) * Math.cos(z)];
};

describe("bestAzimuth", () => {
  const frame = computeSkyFrame(new Date("2027-01-10T13:00:00Z"), {
    lat: 35.86,
    lon: 139.65,
    elevation: 0,
  });
  it("faces a dominant target (e.g. a bright Moon) wherever it is", () => {
    for (const az of [45, 135, 270]) {
      const got = bestAzimuth(empty, frame.eqjToHor, [{ dir: dirAt(az, 35), weight: 1000 }]);
      expect(got).toBe(az);
    }
  });
  it("ignores targets below the horizon", () => {
    const got = bestAzimuth(empty, frame.eqjToHor, [{ dir: dirAt(90, -20), weight: 1000 }]);
    expect(got).not.toBe(90);
  });
});
