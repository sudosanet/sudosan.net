import { DEG } from "./coords";
/**
 * Atmospheric refraction on the CPU — the single implementation (the stars' TSL mirror is
 * `refractNode` in layers/stars.ts). Pure (coords.ts is pure too): the SGP4 worker uses it without
 * pulling in astronomy-engine.
 */

/**
 * Refraction in degrees, to be ADDED to a geometric (true, airless) altitude.
 *
 * The true→apparent form of Bennett's formula as given by Sæmundsson (Sky & Tel. 72, 70, 1986;
 * Meeus, Astronomical Algorithms 2nd ed. eq. 16.4), normalised to 1010 hPa and 10 °C:
 *
 *   R[′] = 1.02 / tan(h + 10.3 / (h + 5.11))    (h in degrees)
 *
 * Identical to astronomy-engine `Refraction("normal", h)` (tests/unit/refraction.test.ts),
 * including below the horizon: h is clamped at −1° for the formula, and for h < −1° the result
 * is scaled by (h + 90) / 89 so it fades to 0 at the nadir. Bodies (via Horizon(…,"normal")),
 * stars (shader) and satellites therefore refract identically. ≈ 29′ at 0°, 1.7′ at 30°.
 */
export function refractionDeg(trueAltDeg: number): number {
  if (trueAltDeg < -90 || trueAltDeg > 90) return 0;
  const h = Math.max(trueAltDeg, -1);
  let r = 1.02 / Math.tan((h + 10.3 / (h + 5.11)) * DEG) / 60;
  if (trueAltDeg < -1) r *= (trueAltDeg + 90) / 89;
  return r;
}

/**
 * Refraction in degrees for an APPARENT altitude, to be SUBTRACTED to get the geometric one:
 * Bennett (1982), J. Navigation 35, 255 (0 below −1°). The inverse of {@link refractionDeg} to
 * ≲ 0.1′.
 */
export function apparentRefractionDeg(apparentAltDeg: number): number {
  if (apparentAltDeg < -1) return 0;
  return 1 / Math.tan((apparentAltDeg + 7.31 / (apparentAltDeg + 4.4)) * DEG) / 60;
}

type Vec3 = [number, number, number];

/** Geometric WORLD unit vector (y up) → apparent: altitude lifted, azimuth unchanged. */
export function refractWorldDir(w: readonly [number, number, number]): Vec3 {
  const h = Math.asin(Math.max(-1, Math.min(1, w[1]))) / DEG;
  const ha = (h + refractionDeg(h)) * DEG;
  const l = Math.hypot(w[0], w[2]);
  if (l < 1e-12) return [w[0], w[1], w[2]];
  return [(Math.cos(ha) * w[0]) / l, Math.sin(ha), (Math.cos(ha) * w[2]) / l];
}
