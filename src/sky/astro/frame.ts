/**
 * Per-frame sky transform + full sky state (SPEC §5.3).
 *
 * eqjToHor = REMAP · R(EQD→HOR) · R(EQJ→EQD)
 *   R(EQJ→EQD): astronomy-engine Rotation_EQJ_EQD — IAU 2006 precession + IAU 2000B nutation.
 *   R(EQD→HOR): astronomy-engine Rotation_EQD_HOR — Greenwich apparent sidereal time,
 *               observer longitude/latitude. Output axes x = North, y = West, z = Zenith.
 *   REMAP:      HOR → WORLD (x = East = −West, y = Zenith, z = South = −North).
 * Time: the JS Date (UTC) is used as UT1 by astronomy-engine (|UT1−UTC| < 0.9 s ⇒ ≤ 13.5″).
 */

import * as Astronomy from "astronomy-engine";
import { computeBodies, toAeObserver } from "./bodies";
import { aeToRowMajor, horRowMajorToWorldMat4 } from "./coords";
import { darknessFromSunAlt, limitingMagnitude } from "./sky-brightness";
import type { Mat4, Observer, SkyFrame } from "./types";

const J2000_MS = Date.UTC(2000, 0, 1, 12, 0, 0);
const JULIAN_YEAR_DAYS = 365.25;

function mul3(a: number[][], b: number[][]): number[][] {
  const out = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      out[i][j] = a[i][0] * b[0][j] + a[i][1] * b[1][j] + a[i][2] * b[2][j];
    }
  }
  return out;
}

/** EQJ → WORLD rotation (geometric, no refraction) as a column-major Mat4. */
export function eqjToHorMatrix(date: Date, obs: Observer): Mat4 {
  const t = Astronomy.MakeTime(date);
  const eqjEqd = aeToRowMajor(Astronomy.Rotation_EQJ_EQD(t));
  const eqdHor = aeToRowMajor(Astronomy.Rotation_EQD_HOR(t, toAeObserver(obs)));
  return horRowMajorToWorldMat4(mul3(eqdHor, eqjEqd));
}

/**
 * Annual aberration vector β = v⊕/c in EQJ, from Earth's barycentric velocity
 * (astronomy-engine BaryState, EQJ, AU/day) divided by c (AU/day). |β| ≈ 1e-4 (≈ 20.5″).
 */
export function aberrationBeta(date: Date): [number, number, number] {
  const s = Astronomy.BaryState(Astronomy.Body.Earth, date);
  const c = Astronomy.C_AUDAY;
  return [s.vx / c, s.vy / c, s.vz / c];
}

/** Julian years (TT ≈ UT here; the 69 s difference is irrelevant for proper motion). */
export function yearsSinceJ2000(date: Date): number {
  return (date.getTime() - J2000_MS) / 86400000 / JULIAN_YEAR_DAYS;
}

/** Local apparent sidereal time, hours [0, 24). */
export function localSiderealHours(date: Date, lonDeg: number): number {
  return (((Astronomy.SiderealTime(date) + lonDeg / 15) % 24) + 24) % 24;
}

export type StarTransform = Pick<
  SkyFrame,
  "date" | "eqjToHor" | "aberrationBeta" | "yearsSinceJ2000" | "lstHours"
>;

/** Cheap subset of {@link computeSkyFrame} for every rendered frame (no bodies). */
export function computeStarTransform(date: Date, obs: Observer): StarTransform {
  return {
    date,
    eqjToHor: eqjToHorMatrix(date, obs),
    aberrationBeta: aberrationBeta(date),
    yearsSinceJ2000: yearsSinceJ2000(date),
    lstHours: localSiderealHours(date, obs.lon),
  };
}

/** Full sky state: transform + Sun/Moon/planets + darkness/limiting magnitude. */
export function computeSkyFrame(date: Date, obs: Observer): SkyFrame {
  const { sun, moon, planets } = computeBodies(date, obs);
  return {
    ...computeStarTransform(date, obs),
    sun,
    moon,
    planets,
    darkness: darknessFromSunAlt(sun.altGeometric),
    limitingMag: limitingMagnitude(sun.altGeometric, moon.illumination, moon.alt),
    airless: 0,
  };
}
