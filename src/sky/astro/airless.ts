/**
 * "Airless" daytime sky (user decision 2026-12-01, replaces SPEC §1 "render the actual daytime
 * sky"): while the Sun is up, the sky is drawn as if Earth had no atmosphere — black sky, the
 * Sun as a bare disc, stars/planets/Moon visible, no scattering, airglow or meteors. Twilight
 * (Sun below AIRLESS_ALT: just after sunset / before sunrise) stays real.
 *
 * The switch happens at one Sun altitude (AIRLESS_ALT) with a short real-time crossfade
 * (AIRLESS_FADE_S), not a blend over a range of altitudes: a half-faded atmosphere is a murky
 * grey sky that is neither day nor night (no stars, yet too bright for the dark page styling),
 * and with the Sun climbing ≈ 0.15°/min that state lasted the better part of an hour. The
 * rendered real sky with the Sun up (even at +5°) is itself a dull, starless grey-blue, so the
 * switch sits just below the horizon: whenever the Sun is up the sky is airless.
 * Positions are unchanged; only sky brightness inputs are overridden.
 */
import type { SkyFrame } from "./types";

/** Sun altitude (deg, geometric) above which the airless sky is shown. */
export const AIRLESS_ALT = -1;
/** Real-time crossfade when the Sun crosses AIRLESS_ALT (s). */
export const AIRLESS_FADE_S = 1.5;
const NIGHT_LIMIT = 6.5;

/** Target state for a Sun altitude: 1 = airless, 0 = real atmosphere. */
export function airlessTarget(sunAltDeg: number): 0 | 1 {
  return sunAltDeg >= AIRLESS_ALT ? 1 : 0;
}

/** Ease the shown factor toward the target (linear in time; instant when `instant`). */
export function stepAirless(shown: number, target: number, dtSec: number, instant = false): number {
  if (instant) return target;
  const k = Math.max(0, dtSec) / AIRLESS_FADE_S;
  return shown < target ? Math.min(target, shown + k) : Math.max(target, shown - k);
}

/** Smoothstep of the linear crossfade, for a soft start and end. */
function ease(a: number): number {
  const t = Math.min(1, Math.max(0, a));
  return t * t * (3 - 2 * t);
}

/**
 * Frame with darkness/limiting magnitude pushed toward night by the airless factor
 * (default: the target for the frame's Sun altitude, i.e. no fade).
 */
export function applyAirless(
  frame: SkyFrame,
  factor: number = airlessTarget(frame.sun.altGeometric),
): SkyFrame {
  const a = ease(factor);
  if (a === 0) return frame.airless === 0 ? frame : { ...frame, airless: 0 };
  return {
    ...frame,
    airless: a,
    darkness: frame.darkness + (1 - frame.darkness) * a,
    limitingMag: frame.limitingMag + (NIGHT_LIMIT - frame.limitingMag) * a,
  };
}
