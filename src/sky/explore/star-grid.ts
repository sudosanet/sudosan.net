/**
 * Picking spatial grid (SPEC §5.6, §9): unit vectors hashed into a uniform 3-D cell grid so a
 * click only tests the stars in the few cells around the ray. Pure; no three.js.
 */
const CELL = 0.04; // ≈ 2.3° on the unit sphere

const keyOf = (i: number, j: number, k: number) => `${i},${j},${k}`;

export class SphereGrid {
  private cells = new Map<string, number[]>();
  constructor(private readonly xyz: Float32Array) {
    const n = xyz.length / 3;
    for (let s = 0; s < n; s++) {
      const key = keyOf(
        Math.floor(xyz[s * 3] / CELL),
        Math.floor(xyz[s * 3 + 1] / CELL),
        Math.floor(xyz[s * 3 + 2] / CELL),
      );
      let c = this.cells.get(key);
      if (!c) {
        c = [];
        this.cells.set(key, c);
      }
      c.push(s);
    }
  }

  /**
   * Best index within `maxAngle` (rad) of unit vector (x, y, z), or −1. `score` ranks the
   * candidates (lower wins; default = angle); `accept` filters (e.g. magnitude limit).
   */
  nearest(
    x: number,
    y: number,
    z: number,
    maxAngle: number,
    accept: (i: number) => boolean = () => true,
    score: (i: number, angle: number) => number = (_, a) => a,
  ): { index: number; angle: number } {
    const r = Math.ceil((2 * Math.sin(Math.min(maxAngle, Math.PI) / 2)) / CELL);
    const ci = Math.floor(x / CELL);
    const cj = Math.floor(y / CELL);
    const ck = Math.floor(z / CELL);
    const cosMax = Math.cos(maxAngle);
    let best = -1;
    let bestAngle = Number.POSITIVE_INFINITY;
    let bestScore = Number.POSITIVE_INFINITY;
    for (let i = ci - r; i <= ci + r; i++) {
      for (let j = cj - r; j <= cj + r; j++) {
        for (let k = ck - r; k <= ck + r; k++) {
          const c = this.cells.get(keyOf(i, j, k));
          if (!c) continue;
          for (const s of c) {
            const d = this.xyz[s * 3] * x + this.xyz[s * 3 + 1] * y + this.xyz[s * 3 + 2] * z;
            if (d < cosMax || !accept(s)) continue;
            const angle = Math.acos(Math.min(1, d));
            const sc = score(s, angle);
            if (sc < bestScore) {
              bestScore = sc;
              bestAngle = angle;
              best = s;
            }
          }
        }
      }
    }
    return { index: best, angle: bestAngle };
  }
}
