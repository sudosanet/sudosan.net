/**
 * Contract between the astrometry module (src/sky/astro/*) and the renderer.
 * Pure data; no three.js, no DOM.
 *
 * World/horizontal frame used everywhere in the sky engine (three.js convention, Y up):
 *   +X = East, +Y = Zenith, −Z = North, +Z = South.
 * A unit vector for (alt, az) with az measured from North through East:
 *   x = cos(alt)·sin(az), y = sin(alt), z = −cos(alt)·cos(az)
 */

export interface Observer {
  lat: number; // deg, +N
  lon: number; // deg, +E
  elevation: number; // m (always 0 for now)
}

/** Column-major 4×4 (three.js Matrix4.fromArray compatible). */
export type Mat4 = Float32Array;

export interface SkyFrame {
  date: Date;
  /** J2000 (EQJ) unit vector → horizontal world frame (geometric; no refraction). Includes
   *  precession + nutation (EQJ→EQD) and Earth rotation (sidereal time) and observer latitude. */
  eqjToHor: Mat4;
  /** Annual aberration: Earth's barycentric velocity / c, in EQJ. Apply per star as
   *  u' = normalize(u + beta) before eqjToHor (first-order, < 0.5″ error). */
  aberrationBeta: [number, number, number];
  /** Years since J2000.0 (for linear proper motion). */
  yearsSinceJ2000: number;
  lstHours: number;
  sun: BodyState;
  moon: MoonState;
  planets: BodyState[]; // Mercury..Neptune
  /** 0 = full daylight … 1 = astronomical night, from sun altitude (−18°…−6°…0°). */
  darkness: number;
  /** Naked-eye limiting magnitude at zenith for current sky brightness. */
  limitingMag: number;
  /** 0 = real atmosphere, 1 = drawn without atmosphere (daytime; see astro/airless.ts). */
  airless: number;
}

export type BodyId =
  | "Sun"
  | "Moon"
  | "Mercury"
  | "Venus"
  | "Mars"
  | "Jupiter"
  | "Saturn"
  | "Uranus"
  | "Neptune";

export interface BodyState {
  id: BodyId;
  /** Apparent topocentric, refraction applied. deg */
  alt: number;
  az: number;
  /** Geometric (unrefracted) altitude, deg. */
  altGeometric: number;
  /** Unit vector in horizontal world frame (refraction applied). */
  dir: [number, number, number];
  /** Apparent RA (hours) / Dec (deg) of date, topocentric. */
  ra: number;
  dec: number;
  mag: number;
  distanceAu: number;
  /** Angular diameter, deg. */
  angularDiameter: number;
}

export interface MoonState extends BodyState {
  id: "Moon";
  /** Illuminated fraction 0..1 */
  illumination: number;
  /** Phase angle (sun–moon–earth), deg */
  phaseAngle: number;
  /** Ecliptic elongation-based phase 0..360 (0 new, 180 full) */
  phase: number;
  /** Days since last new moon */
  ageDays: number;
  /** Position angle of bright limb midpoint, measured in the horizontal frame from
   *  the local "up" (towards zenith) counter-clockwise as seen by the observer (i.e.
   *  through east when facing south). Full convention: brightLimbAngle() in astro/bodies.ts. deg */
  brightLimbAngle: number;
  /** Unit vector toward the Sun as seen from the Moon, in horizontal world frame (for shading). */
  sunDirFromMoon: [number, number, number];
}
