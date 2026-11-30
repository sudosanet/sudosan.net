/**
 * Sky darkness, naked-eye limiting magnitude and atmospheric extinction.
 * Deliberately simple, monotonic curves for rendering decisions (SPEC §5.4) — not a
 * photometric sky model.
 */

import { DEG } from "./coords";

function clamp01(x: number): number {
  return Math.min(1, Math.max(0, x));
}

function smoothstep01(t: number): number {
  const x = clamp01(t);
  return x * x * (3 - 2 * x);
}

/**
 * Darkness 0 (daylight, sun at/above the horizon) … 1 (astronomical night, sun ≤ −18°).
 *
 *   t = clamp(−sunAlt / 18°, 0, 1);   darkness = smoothstep(t)^1.4
 *
 * Values: 0° → 0, −6° (end of civil twilight) → 0.15, −12° → 0.66, −18° → 1.
 * C¹-continuous, strictly increasing between 0° and −18°, flat outside. The low value
 * at −6° keeps the day→twilight scattering dominant until civil dusk, and most of the
 * night-sky blend happens in nautical/astronomical twilight (SPEC §5.4: −6° → −18°).
 */
export function darknessFromSunAlt(sunAltDeg: number): number {
  return smoothstep01(-sunAltDeg / 18) ** 1.4;
}

/**
 * Zenith naked-eye limiting magnitude vs sun altitude (moonless, clear, dark site),
 * piecewise-linear in this table. Anchors:
 *  - daylight −4…−1: Venus (≈ −4) is a known daylight object; Jupiter/Sirius only near
 *    sunset/sunrise (Schaefer 1993, "Astronomy and the limits of vision", Vistas Astron. 36).
 *  - −6° (civil dusk) ≈ 2.5: first-magnitude stars and the brightest second-magnitude ones.
 *  - −12° (nautical dusk) ≈ 5.3, −18° (astronomical) ≈ 6.5: the classical dark-sky NELM.
 *  The twilight part follows the ~1 mag/arcsec² per degree darkening of the zenith sky
 *  between −4° and −14° (e.g. Patat et al. 2006, A&A 455, 385) mapped through the
 *  sky-brightness→NELM relation below.
 */
const NELM_TABLE: ReadonlyArray<readonly [number, number]> = [
  [30, -4.0],
  [10, -3.0],
  [0, -1.0],
  [-3, 0.6],
  [-6, 2.5],
  [-9, 4.1],
  [-12, 5.3],
  [-15, 6.1],
  [-18, 6.5],
];

/** NELM from zenith sky surface brightness b (mag/arcsec², V); Schaefer 1990 fit. */
export function nelmFromSkyBrightness(b: number): number {
  return 7.93 - 5 * Math.log10(10 ** (4.316 - b / 5) + 1);
}

/** Inverse of {@link nelmFromSkyBrightness}. */
export function skyBrightnessFromNelm(nelm: number): number {
  const l = Math.min(nelm, 7.9);
  return 5 * (4.316 - Math.log10(10 ** ((7.93 - l) / 5) - 1));
}

/** Zenith sky brightness added by a full Moon at the zenith, mag/arcsec² (≈ 19 V). */
const FULL_MOON_SKY = 19.0;

/**
 * Naked-eye limiting magnitude at the zenith.
 *
 * @param sunAltDeg sun altitude (deg).
 * @param moonIllum optional Moon illuminated fraction 0..1.
 * @param moonAltDeg optional Moon altitude (deg). Both must be given for a moon penalty.
 *
 * Sun term: {@link NELM_TABLE} (−4 at sun ≥ +30° … 6.5 at sun ≤ −18°), linear between anchors,
 * so it is continuous and non-increasing in sun altitude.
 * Moon term: the NELM is converted to an equivalent sky brightness, the Moon's scattered
 * light (full Moon at zenith ≈ 19 mag/arcsec², scaled by illum³ — a quarter Moon is
 * ≈ 1/10 of full — and √sin(alt)) is added as flux, and converted back. A high full Moon
 * therefore takes a dark sky from 6.5 to ≈ 4.7 and costs almost nothing in daylight.
 */
export function limitingMagnitude(
  sunAltDeg: number,
  moonIllum?: number,
  moonAltDeg?: number,
): number {
  let nelm: number;
  const first = NELM_TABLE[0];
  const last = NELM_TABLE[NELM_TABLE.length - 1];
  if (sunAltDeg >= first[0]) nelm = first[1];
  else if (sunAltDeg <= last[0]) nelm = last[1];
  else {
    nelm = last[1];
    for (let i = 0; i < NELM_TABLE.length - 1; i++) {
      const [a0, m0] = NELM_TABLE[i];
      const [a1, m1] = NELM_TABLE[i + 1];
      if (sunAltDeg <= a0 && sunAltDeg >= a1) {
        nelm = m0 + ((sunAltDeg - a0) / (a1 - a0)) * (m1 - m0);
        break;
      }
    }
  }
  if (moonIllum === undefined || moonAltDeg === undefined || moonAltDeg <= 0 || moonIllum <= 0) {
    return nelm;
  }
  const b = skyBrightnessFromNelm(nelm);
  const moonFlux =
    10 ** (-0.4 * FULL_MOON_SKY) * clamp01(moonIllum) ** 3 * Math.sqrt(Math.sin(moonAltDeg * DEG));
  const total = 10 ** (-0.4 * b) + moonFlux;
  return Math.min(nelm, nelmFromSkyBrightness(-2.5 * Math.log10(total)));
}

/**
 * Relative airmass, Kasten & Young (1989), Appl. Opt. 28, 4735:
 *   X = 1 / (sin h + 0.50572 · (h + 6.07995°)^−1.6364), h = altitude in degrees.
 * Altitude is clamped to ≥ 0° (X ≈ 37.9 at the horizon).
 */
export function airmass(altDeg: number): number {
  const h = Math.max(altDeg, 0);
  return 1 / (Math.sin(h * DEG) + 0.50572 * (h + 6.07995) ** -1.6364);
}

/** Atmospheric extinction in magnitudes: k · X(alt). k = 0.2 mag/airmass (V, good site). */
export function extinctionMag(altDeg: number, k = 0.2): number {
  return k * airmass(altDeg);
}
