/**
 * Sun, Moon and planets for an observer — thin glue over astronomy-engine.
 */

import * as Astronomy from "astronomy-engine";
import {
  aeToRowMajor,
  altAzToWorld,
  cross,
  DEG,
  dot,
  horToWorld,
  normalize,
  RAD,
  type Vec3,
  wrap360,
} from "./coords";
import type { BodyId, BodyState, MoonState, Observer } from "./types";

export const PLANETS = [
  "Mercury",
  "Venus",
  "Mars",
  "Jupiter",
  "Saturn",
  "Uranus",
  "Neptune",
] as const;
export type PlanetId = (typeof PLANETS)[number];

/** Equatorial radii, km (IAU WGCCRE 2015; Moon mean radius). */
export const BODY_RADIUS_KM: Record<BodyId, number> = {
  Sun: 695700,
  Moon: 1737.4,
  Mercury: 2440.5,
  Venus: 6051.8,
  Mars: 3396.2,
  Jupiter: 71492,
  Saturn: 60268,
  Uranus: 25559,
  Neptune: 24764,
};

export const MEAN_SYNODIC_MONTH = 29.530588;

export function toAeObserver(obs: Observer): Astronomy.Observer {
  return new Astronomy.Observer(obs.lat, obs.lon, obs.elevation);
}

function bodyEnum(id: BodyId): Astronomy.Body {
  return id as Astronomy.Body;
}

interface Internal {
  state: BodyState;
  /** Topocentric EQD vector, AU (light-time + aberration corrected). */
  eqdVec: Vec3;
}

function computeBody(id: BodyId, time: Astronomy.AstroTime, obs: Astronomy.Observer): Internal {
  const body = bodyEnum(id);
  const eq = Astronomy.Equator(body, time, obs, true, true);
  const hor = Astronomy.Horizon(time, obs, eq.ra, eq.dec, "normal");
  const geo = Astronomy.Horizon(time, obs, eq.ra, eq.dec);
  const ill = Astronomy.Illumination(body, time);
  const distKm = eq.dist * Astronomy.KM_PER_AU;
  return {
    state: {
      id,
      alt: hor.altitude,
      az: hor.azimuth,
      altGeometric: geo.altitude,
      dir: altAzToWorld(hor.altitude, hor.azimuth),
      ra: eq.ra,
      dec: eq.dec,
      mag: ill.mag,
      distanceAu: eq.dist,
      angularDiameter: 2 * Math.asin(Math.min(1, BODY_RADIUS_KM[id] / distKm)) * RAD,
    },
    eqdVec: [eq.vec.x, eq.vec.y, eq.vec.z],
  };
}

/** Apparent topocentric state of the Sun or a planet. */
export function bodyState(id: Exclude<BodyId, "Moon">, date: Date, obs: Observer): BodyState {
  return computeBody(id, Astronomy.MakeTime(date), toAeObserver(obs)).state;
}

export function planetStates(date: Date, obs: Observer): BodyState[] {
  const t = Astronomy.MakeTime(date);
  const o = toAeObserver(obs);
  return PLANETS.map((p) => computeBody(p, t, o).state);
}

// Cache of the last new moon so per-second calls don't repeat the search.
let lastNewMoon: number | undefined;

/** Days since the previous new moon (SearchMoonPhase backward). */
export function moonAgeDays(date: Date): number {
  const ms = date.getTime();
  const phase = Astronomy.MoonPhase(date);
  const estimate = (phase / 360) * MEAN_SYNODIC_MONTH;
  if (lastNewMoon !== undefined) {
    const age = (ms - lastNewMoon) / 86400000;
    if (age >= 0 && Math.abs(age - estimate) < 2) return age;
  }
  const t = Astronomy.SearchMoonPhase(0, date, -(MEAN_SYNODIC_MONTH + 2));
  if (!t) return estimate;
  lastNewMoon = t.date.getTime();
  return (ms - lastNewMoon) / 86400000;
}

/**
 * Bright-limb angle in the observer's sky, degrees in [0, 360).
 *
 * Convention: the angle of the direction from the Moon's centre to the midpoint of its
 * bright limb, measured on the sky from the local vertical ("up" = the great circle toward
 * the zenith) COUNTER-CLOCKWISE as seen by the observer looking at the Moon.
 *   0   = bright limb on top (toward the zenith)
 *   90  = bright limb on the LEFT (facing south, that is toward the east)
 *   180 = bright limb at the bottom (toward the horizon)
 *   270 = bright limb on the RIGHT
 * This is the classical position angle χ of the bright limb (measured from celestial north
 * through east, Meeus ch. 48) minus the parallactic angle q (position angle of the zenith):
 * brightLimbAngle = χ − q. To orient a screen-space disc with "up" = zenith, rotate the lit
 * side by +brightLimbAngle counter-clockwise from screen-up.
 *
 * `moonDir` and `sunDirFromMoon` are WORLD vectors; the bright-limb direction is the sky
 * projection of the Moon→Sun vector at the Moon's position.
 */
export function brightLimbAngle(moonDir: Vec3, sunDirFromMoon: Vec3): number {
  const m = normalize(moonDir);
  const proj = (v: Vec3): Vec3 => {
    const d = dot(v, m);
    return normalize([v[0] - d * m[0], v[1] - d * m[1], v[2] - d * m[2]]);
  };
  const toSun = proj(sunDirFromMoon);
  // Up on the sky at m; at the zenith/nadir fall back to north (−Z) as "up".
  const up = Math.abs(m[1]) > 0.999999 ? proj([0, 0, -1]) : proj([0, 1, 0]);
  const left = cross(up, m);
  return wrap360(Math.atan2(dot(toSun, left), dot(toSun, up)) * RAD);
}

/** Sun + Moon + planets in one pass (shares the EQD→HOR rotation). */
export function computeBodies(
  date: Date,
  obs: Observer,
): { sun: BodyState; moon: MoonState; planets: BodyState[] } {
  const t = Astronomy.MakeTime(date);
  const o = toAeObserver(obs);
  const sun = computeBody("Sun", t, o);
  const moon = computeBody("Moon", t, o);
  const planets = PLANETS.map((p) => computeBody(p, t, o).state);

  const r = aeToRowMajor(Astronomy.Rotation_EQD_HOR(t, o));
  const toWorld = (v: Vec3): Vec3 => {
    const x = r[0][0] * v[0] + r[0][1] * v[1] + r[0][2] * v[2];
    const y = r[1][0] * v[0] + r[1][1] * v[1] + r[1][2] * v[2];
    const z = r[2][0] * v[0] + r[2][1] * v[1] + r[2][2] * v[2];
    return horToWorld(x, y, z);
  };
  const moonGeo = normalize(toWorld(moon.eqdVec));
  const sunDirFromMoon = normalize(
    toWorld([
      sun.eqdVec[0] - moon.eqdVec[0],
      sun.eqdVec[1] - moon.eqdVec[1],
      sun.eqdVec[2] - moon.eqdVec[2],
    ]),
  );
  const ill = Astronomy.Illumination(Astronomy.Body.Moon, t);
  const moonState: MoonState = {
    ...moon.state,
    id: "Moon",
    illumination: ill.phase_fraction,
    phaseAngle: ill.phase_angle,
    phase: Astronomy.MoonPhase(t),
    ageDays: moonAgeDays(date),
    brightLimbAngle: brightLimbAngle(moonGeo, sunDirFromMoon),
    sunDirFromMoon,
  };
  return { sun: sun.state, moon: moonState, planets };
}

/** Moon state only. */
export function moonState(date: Date, obs: Observer): MoonState {
  return computeBodies(date, obs).moon;
}

/** Unit-free helper: degrees between two WORLD directions. */
export function separationDeg(a: Vec3, b: Vec3): number {
  const c = dot(normalize(a), normalize(b));
  return Math.acos(Math.max(-1, Math.min(1, c))) / DEG;
}
