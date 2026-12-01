/**
 * Initial background direction (user request 2026-12-01): instead of a fixed south view, face the
 * azimuth whose view (alt 35°, the background camera) holds the most to look at — bright stars,
 * the Milky Way (weighted toward the galactic centre), planets and the Moon. Evaluated once per
 * observer/time on the first frame; cheap (24 azimuths × the ~1.6 k stars brighter than 5).
 */

import { DEG } from "./astro/coords";
import type { DecodedStars } from "./data/stars-format";

/** J2000 equatorial → galactic rotation (rows: galactic x, y, z in EQJ). */
const G: readonly [number, number, number][] = [
  [-0.0548755604, -0.8734370902, -0.4838350155],
  [0.4941094279, -0.44482963, 0.7469822445],
  [-0.867666149, -0.1980763734, 0.4559837762],
];

export interface ViewTarget {
  /** World unit vector (x east, y up, z south). */
  dir: readonly [number, number, number];
  weight: number;
}

/**
 * Best azimuth (deg, 0 = north, clockwise) for a camera at `altDeg` with half-FOVs `halfV`/`halfH`
 * (deg). `eqjToHor` is the frame's column-major EQJ→world matrix.
 */
export function bestAzimuth(
  stars: DecodedStars,
  eqjToHor: ArrayLike<number>,
  extras: ViewTarget[],
  altDeg = 35,
  halfV = 35,
  halfH = 50,
): number {
  const m = eqjToHor;
  const toWorld = (x: number, y: number, z: number): [number, number, number] => [
    m[0] * x + m[4] * y + m[8] * z,
    m[1] * x + m[5] * y + m[9] * z,
    m[2] * x + m[6] * y + m[10] * z,
  ];
  // Bright stars in world coordinates (once).
  const pts: { w: [number, number, number]; k: number }[] = [];
  for (let i = 0; i < stars.count; i++) {
    const mag = stars.mag[i];
    if (mag > 5) continue;
    const p = stars.positions;
    const w = toWorld(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]);
    if (w[1] < Math.sin(5 * DEG)) continue;
    pts.push({ w, k: Math.min(3, 10 ** (-0.4 * (mag - 1))) });
  }
  // World → EQJ is the transpose (pure rotation).
  const toEqj = (x: number, y: number, z: number): [number, number, number] => [
    m[0] * x + m[1] * y + m[2] * z,
    m[4] * x + m[5] * y + m[6] * z,
    m[8] * x + m[9] * y + m[10] * z,
  ];
  const milkyWay = (w: [number, number, number]): number => {
    const e = toEqj(w[0], w[1], w[2]);
    const gx = G[0][0] * e[0] + G[0][1] * e[1] + G[0][2] * e[2];
    const gy = G[1][0] * e[0] + G[1][1] * e[1] + G[1][2] * e[2];
    const gz = G[2][0] * e[0] + G[2][1] * e[1] + G[2][2] * e[2];
    const b = Math.asin(Math.max(-1, Math.min(1, gz))) / DEG;
    const l = Math.atan2(gy, gx);
    const core = 0.5 + 0.5 * Math.cos(l / 2) ** 2; // brighter toward l = 0 (Sagittarius)
    return Math.exp(-((b / 14) ** 2)) * core;
  };

  let best = 180;
  let bestScore = -1;
  for (let az = 0; az < 360; az += 15) {
    const a = altDeg * DEG;
    const z = az * DEG;
    // Camera basis: forward f, right r (horizontal), up u.
    const f: [number, number, number] = [
      Math.cos(a) * Math.sin(z),
      Math.sin(a),
      -Math.cos(a) * Math.cos(z),
    ];
    const r: [number, number, number] = [Math.cos(z), 0, Math.sin(z)];
    const u: [number, number, number] = [
      r[1] * f[2] - r[2] * f[1],
      r[2] * f[0] - r[0] * f[2],
      r[0] * f[1] - r[1] * f[0],
    ];
    /** 0 outside the view, else 1 at the centre falling to 0.4 at the edges. */
    const inView = (w: readonly [number, number, number]): number => {
      const df = w[0] * f[0] + w[1] * f[1] + w[2] * f[2];
      if (df <= 0) return 0;
      const h = Math.atan2(w[0] * r[0] + w[1] * r[1] + w[2] * r[2], df) / DEG / halfH;
      const v = Math.atan2(w[0] * u[0] + w[1] * u[1] + w[2] * u[2], df) / DEG / halfV;
      if (Math.abs(h) >= 1 || Math.abs(v) >= 1) return 0;
      return 1 - 0.6 * (0.6 * h * h + 0.4 * v * v);
    };
    let score = 0;
    for (const p of pts) if (inView(p.w) > 0) score += p.k;
    // Milky Way: sample a 9 × 5 grid across the view.
    let mw = 0;
    for (let i = -4; i <= 4; i++)
      for (let j = -2; j <= 2; j++) {
        const h = (i / 4) * halfH * 0.9 * DEG;
        const v = (j / 2) * halfV * 0.9 * DEG;
        const w: [number, number, number] = [
          f[0] + Math.tan(h) * r[0] + Math.tan(v) * u[0],
          f[1] + Math.tan(h) * r[1] + Math.tan(v) * u[1],
          f[2] + Math.tan(h) * r[2] + Math.tan(v) * u[2],
        ];
        const n = Math.hypot(w[0], w[1], w[2]);
        if (w[1] / n < Math.sin(3 * DEG)) continue;
        mw += milkyWay([w[0] / n, w[1] / n, w[2] / n]);
      }
    score += mw * 2.5;
    // Moon / planets: worth more the nearer they are to the centre of the view.
    for (const x of extras) if (x.dir[1] > Math.sin(5 * DEG)) score += x.weight * inView(x.dir);
    if (score > bestScore) {
      bestScore = score;
      best = az;
    }
  }
  return best;
}
