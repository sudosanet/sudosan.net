import { describe, expect, it } from "vitest";
import { SphereGrid } from "../../src/sky/explore/star-grid";

const unit = (ra: number, dec: number) => {
  const a = (ra * Math.PI) / 180;
  const d = (dec * Math.PI) / 180;
  return [Math.cos(d) * Math.cos(a), Math.cos(d) * Math.sin(a), Math.sin(d)];
};

describe("SphereGrid", () => {
  // 2000 pseudo-random points + brute force comparison.
  const n = 2000;
  const xyz = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const [x, y, z] = unit((i * 137.508) % 360, Math.asin(((i * 0.618034) % 1) * 2 - 1) * 57.2958);
    xyz.set([x, y, z], i * 3);
  }
  const grid = new SphereGrid(xyz);

  it("matches brute force for many query directions and radii", () => {
    for (let q = 0; q < 200; q++) {
      const [x, y, z] = unit((q * 47.3) % 360, ((q * 13.7) % 180) - 90);
      for (const maxDeg of [0.5, 2, 6]) {
        const max = (maxDeg * Math.PI) / 180;
        let bi = -1;
        let ba = Number.POSITIVE_INFINITY;
        for (let i = 0; i < n; i++) {
          const a = Math.acos(
            Math.min(1, xyz[i * 3] * x + xyz[i * 3 + 1] * y + xyz[i * 3 + 2] * z),
          );
          if (a <= max && a < ba) {
            ba = a;
            bi = i;
          }
        }
        expect(grid.nearest(x, y, z, max).index).toBe(bi);
      }
    }
  });

  it("applies accept and score", () => {
    const [x, y, z] = [xyz[0], xyz[1], xyz[2]];
    expect(grid.nearest(x, y, z, 0.01).index).toBe(0);
    expect(grid.nearest(x, y, z, 0.01, (i) => i !== 0).index).not.toBe(0);
  });
});
