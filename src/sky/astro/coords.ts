/**
 * Small vector / matrix helpers and frame conversions shared by the astro module.
 * Pure math: no three.js, no DOM.
 *
 * Frames:
 *   EQJ   J2000 mean equator & equinox (astronomy-engine "EQJ"), x→RA 0h, z→north pole.
 *   EQD   true equator & equinox of date (precession + nutation applied).
 *   HOR   astronomy-engine horizontal: x = North, y = West, z = Zenith (right-handed).
 *   WORLD sky-engine horizontal (three.js, Y up): +X = East, +Y = Zenith, +Z = South.
 *         world = (−hor.y, hor.z, −hor.x). See types.ts.
 */

import type { RotationMatrix } from "astronomy-engine";
import type { Mat4 } from "./types";

export type Vec3 = [number, number, number];

export const DEG = Math.PI / 180;
export const RAD = 180 / Math.PI;

export function normalize(v: Vec3): Vec3 {
  const l = Math.hypot(v[0], v[1], v[2]);
  return l > 0 ? [v[0] / l, v[1] / l, v[2] / l] : [0, 0, 0];
}

export function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

/** Wrap an angle in degrees into [0, 360). */
export function wrap360(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

/** HOR (x=N, y=W, z=Zenith) → WORLD (x=E, y=Zenith, z=S). */
export function horToWorld(x: number, y: number, z: number): Vec3 {
  return [-y, z, -x];
}

/** Unit vector in WORLD for altitude/azimuth (deg; az from North through East). */
export function altAzToWorld(altDeg: number, azDeg: number): Vec3 {
  const a = altDeg * DEG;
  const z = azDeg * DEG;
  return [Math.cos(a) * Math.sin(z), Math.sin(a), -Math.cos(a) * Math.cos(z)];
}

/** WORLD vector (any length) → altitude/azimuth in degrees. */
export function worldToAltAz(v: Vec3): { alt: number; az: number } {
  const h = Math.hypot(v[0], v[2]);
  return { alt: Math.atan2(v[1], h) * RAD, az: wrap360(Math.atan2(v[0], -v[2]) * RAD) };
}

/**
 * astronomy-engine RotationMatrix → 3×3 row-major `r[row][col]` such that out = r·v.
 * (astronomy-engine stores `rot[col][row]`; see its RotateVector.)
 */
export function aeToRowMajor(m: RotationMatrix): number[][] {
  const r = m.rot;
  return [
    [r[0][0], r[1][0], r[2][0]],
    [r[0][1], r[1][1], r[2][1]],
    [r[0][2], r[1][2], r[2][2]],
  ];
}

/**
 * Row-major 3×3 (input frame → HOR) to a column-major 4×4 (input frame → WORLD).
 * three.js `Matrix4.fromArray` compatible: element (row, col) at index col*4 + row.
 */
export function horRowMajorToWorldMat4(r: number[][]): Mat4 {
  // WORLD rows: x = −HOR.y, y = HOR.z, z = −HOR.x
  const w = [
    [-r[1][0], -r[1][1], -r[1][2]],
    [r[2][0], r[2][1], r[2][2]],
    [-r[0][0], -r[0][1], -r[0][2]],
  ];
  const m = new Float32Array(16);
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 3; col++) m[col * 4 + row] = w[row][col];
  }
  m[15] = 1;
  return m;
}

/** Apply the 3×3 part of a column-major 4×4 to a direction (w = 0). */
export function applyMat4(m: ArrayLike<number>, v: Vec3): Vec3 {
  return [
    m[0] * v[0] + m[4] * v[1] + m[8] * v[2],
    m[1] * v[0] + m[5] * v[1] + m[9] * v[2],
    m[2] * v[0] + m[6] * v[1] + m[10] * v[2],
  ];
}
