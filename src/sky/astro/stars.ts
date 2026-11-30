/**
 * CPU reference pipeline for ONE star — mirrors what the star vertex shader does, used by
 * tests and picking. The renderer must not call this per star per frame (SPEC §5.3).
 *
 * Shader-portable description (GLSL/TSL; all inputs from SkyFrame + star attributes):
 *
 *   // attributes: u0 (EQJ unit vector, J2000), pmRa = μα·cosδ, pmDec (mas/yr)
 *   // uniforms:   years (SkyFrame.yearsSinceJ2000), beta (SkyFrame.aberrationBeta),
 *   //             M (SkyFrame.eqjToHor, mat4/mat3)
 *   const float MAS = 4.84813681109536e-9;           // rad per mas
 *   float rho  = max(length(u0.xy), 1e-9);
 *   vec3  eRa  = vec3(-u0.y, u0.x, 0.0) / rho;        // unit toward +RA
 *   vec3  eDec = vec3(-u0.z * u0.x / rho, -u0.z * u0.y / rho, rho); // unit toward +Dec
 *   vec3  u    = normalize(u0 + years * MAS * (pmRa * eRa + pmDec * eDec));  // proper motion
 *   u          = normalize(u + beta);                 // annual aberration (first order)
 *   vec3  w    = (M * vec4(u, 0.0)).xyz;              // world: x=E, y=up, z=S (geometric)
 *   // refraction (see bennettRefractionDeg): lift the altitude, keep the azimuth
 *   float h    = degrees(asin(clamp(w.y, -1.0, 1.0)));
 *   float hc   = max(h, -1.0);
 *   float R    = (1.02 / tan(radians(hc + 10.3 / (hc + 5.11)))) / 60.0;   // deg
 *   if (h < -1.0) R *= (h + 90.0) / 89.0;
 *   float ha   = radians(h + R);
 *   vec2  hz   = normalize(w.xz);                     // horizontal direction (guard at zenith)
 *   vec3  wApp = vec3(cos(ha) * hz.x, sin(ha), cos(ha) * hz.y);
 */

import { applyMat4, DEG, normalize, RAD, type Vec3, worldToAltAz } from "./coords";
import type { SkyFrame } from "./types";

export { applyMat4 } from "./coords";

/** Radians per milliarcsecond. */
export const MAS_TO_RAD = DEG / 3.6e6;

/**
 * Atmospheric refraction in degrees, to be ADDED to a geometric (true, airless) altitude.
 *
 * This is the true→apparent form of Bennett's refraction formula as given by Sæmundsson
 * (Sky & Tel. 72, 70, 1986; Meeus, Astronomical Algorithms 2nd ed. eq. 16.4), i.e. the
 * inverse of G. G. Bennett (1982) J. Navigation 35, 255 to ≲ 0.1′, normalised to
 * 1010 hPa and 10 °C:
 *
 *   R[′] = 1.02 / tan(h + 10.3 / (h + 5.11))    (h in degrees, argument of tan in degrees)
 *
 * It matches astronomy-engine `Refraction("normal", h)` exactly, including its handling
 * below the horizon: h is clamped at −1° for the formula, and for h < −1° the result is
 * scaled by (h + 90) / 89 so it fades to 0 at the nadir. Bodies (via Horizon(…,"normal"))
 * and stars (shader) therefore refract identically. ≈ 29′ at 0°, 1.7′ at 30°, −0.1″ at 90° (formula artefact, kept for parity).
 */
export function bennettRefractionDeg(altDeg: number): number {
  if (altDeg < -90 || altDeg > 90) return 0;
  const h = Math.max(altDeg, -1);
  let r = 1.02 / Math.tan((h + 10.3 / (h + 5.11)) * DEG) / 60;
  if (altDeg < -1) r *= (altDeg + 90) / 89;
  return r;
}

/** Apply refraction to a WORLD unit vector: altitude lifted, azimuth unchanged. */
export function refractWorldDir(w: Vec3): Vec3 {
  const h = Math.asin(Math.max(-1, Math.min(1, w[1]))) * RAD;
  const ha = (h + bennettRefractionDeg(h)) * DEG;
  const l = Math.hypot(w[0], w[2]);
  if (l < 1e-12) return [w[0], w[1], w[2]];
  return [(Math.cos(ha) * w[0]) / l, Math.sin(ha), (Math.cos(ha) * w[2]) / l];
}

/** Apply linear proper motion to a J2000 unit vector. pmRa = μα·cosδ, pmDec = μδ (mas/yr). */
export function applyProperMotion(u0: Vec3, pmRa: number, pmDec: number, years: number): Vec3 {
  const rho = Math.max(Math.hypot(u0[0], u0[1]), 1e-9);
  const k = years * MAS_TO_RAD;
  const eRa: Vec3 = [-u0[1] / rho, u0[0] / rho, 0];
  const eDec: Vec3 = [(-u0[2] * u0[0]) / rho, (-u0[2] * u0[1]) / rho, rho];
  return normalize([
    u0[0] + k * (pmRa * eRa[0] + pmDec * eDec[0]),
    u0[1] + k * (pmRa * eRa[1] + pmDec * eDec[1]),
    u0[2] + k * (pmRa * eRa[2] + pmDec * eDec[2]),
  ]);
}

/** First-order annual aberration: u' = normalize(u + β). */
export function applyAberration(u: Vec3, beta: readonly [number, number, number]): Vec3 {
  return normalize([u[0] + beta[0], u[1] + beta[1], u[2] + beta[2]]);
}

export interface StarApparent {
  /** Apparent (refracted) altitude / azimuth, deg. */
  alt: number;
  az: number;
  /** Geometric (unrefracted) altitude, deg. Azimuth is the same. */
  altGeometric: number;
  /** Refracted WORLD unit vector. */
  dir: Vec3;
  /** Unrefracted WORLD unit vector. */
  dirGeometric: Vec3;
}

/** Full star pipeline: proper motion → aberration → eqjToHor → refraction. */
export function starApparent(
  u0: Vec3,
  pmRa: number,
  pmDec: number,
  frame: Pick<SkyFrame, "eqjToHor" | "aberrationBeta" | "yearsSinceJ2000">,
): StarApparent {
  const u = applyAberration(
    applyProperMotion(u0, pmRa, pmDec, frame.yearsSinceJ2000),
    frame.aberrationBeta,
  );
  const dirGeometric = normalize(applyMat4(frame.eqjToHor, u));
  const dir = refractWorldDir(dirGeometric);
  const geo = worldToAltAz(dirGeometric);
  const app = worldToAltAz(dir);
  return { alt: app.alt, az: geo.az, altGeometric: geo.alt, dir, dirGeometric };
}
