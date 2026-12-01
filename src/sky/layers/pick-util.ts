/** Shared helpers for explore-mode picking (SPEC §5.6). */
import { Matrix4, Vector3 } from "three/webgpu";
import { DEG } from "../astro/coords";
import { apparentRefractionDeg } from "../astro/refraction";
import type { SkyFrame } from "../astro/types";

const m4 = new Matrix4();

/** Apparent (refracted) horizontal ray → geometric horizontal (refraction removed). */
export function unrefract(ray: Vector3, out = new Vector3()): Vector3 {
  const alt = Math.asin(Math.max(-1, Math.min(1, ray.y))) / DEG;
  const geo = (alt - apparentRefractionDeg(alt)) * DEG;
  const h = Math.hypot(ray.x, ray.z) || 1;
  return out.set((ray.x / h) * Math.cos(geo), Math.sin(geo), (ray.z / h) * Math.cos(geo));
}

/** Apparent horizontal ray → J2000 (EQJ) unit vector (inverse of eqjToHor; no aberration). */
export function rayToEqj(ray: Vector3, frame: SkyFrame, out = new Vector3()): Vector3 {
  m4.fromArray(frame.eqjToHor);
  // eqjToHor is a pure rotation: inverse = transpose.
  return unrefract(ray, out).applyMatrix4(m4.transpose()).normalize();
}

export const angleBetween = (a: Vector3, d: readonly [number, number, number]): number =>
  Math.acos(Math.max(-1, Math.min(1, a.x * d[0] + a.y * d[1] + a.z * d[2])));
