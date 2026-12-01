/**
 * "Airless" daytime sky (user decision 2026-12-01, replaces SPEC §1 "render the actual daytime
 * sky"): while the Sun is up, the sky is drawn as if Earth had no atmosphere — black sky, the
 * Sun as a bare disc, stars/planets/Moon visible, no scattering, airglow or meteors. Twilight
 * stays real: the atmosphere dissolves as the Sun climbs from AIRLESS_START to AIRLESS_FULL.
 * Positions are unchanged; only sky brightness inputs are overridden.
 */
import type { SkyFrame } from "./types";

export const AIRLESS_START = 4; // deg, Sun altitude where the atmosphere starts to fade
export const AIRLESS_FULL = 10; // deg, fully airless
const NIGHT_LIMIT = 6.5;

/** 0 (real atmosphere) … 1 (no atmosphere) from the geometric Sun altitude. */
export function airlessFactor(sunAltDeg: number): number {
  const t = Math.min(1, Math.max(0, (sunAltDeg - AIRLESS_START) / (AIRLESS_FULL - AIRLESS_START)));
  return t * t * (3 - 2 * t);
}

/** Frame with darkness/limiting magnitude pushed toward night by the airless factor. */
export function applyAirless(frame: SkyFrame): SkyFrame {
  const a = airlessFactor(frame.sun.altGeometric);
  if (a === 0) return frame.airless === 0 ? frame : { ...frame, airless: 0 };
  return {
    ...frame,
    airless: a,
    darkness: frame.darkness + (1 - frame.darkness) * a,
    limitingMag: frame.limitingMag + (NIGHT_LIMIT - frame.limitingMag) * a,
  };
}
