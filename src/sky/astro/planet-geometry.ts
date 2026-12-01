/**
 * Orientation and lighting of the planets' discs, for telescopic zoom (layers/planet-discs.ts).
 * All from astronomy-engine: RotationAxis (IAU WGCCRE 2015 pole + prime meridian), HelioVector /
 * GeoVector (light-time corrected), JupiterMoons. Pure: no DOM, no three.js. Vectors are unit
 * vectors in EQJ (J2000 equatorial); the layer rotates them to the world frame with eqjToHor.
 */
import * as Astronomy from "astronomy-engine";
import { BODY_RADIUS_KM, type PlanetId } from "./bodies";

export type Vec3 = [number, number, number];

/** Polar flattening (1 − b/a), IAU 2015 radii. */
export const FLATTENING: Record<PlanetId, number> = {
  Mercury: 0,
  Venus: 0,
  Mars: 0.00589,
  Jupiter: 0.06487,
  Saturn: 0.09796,
  Uranus: 0.02293,
  Neptune: 0.01708,
};

/** Saturn's main rings (C ring inner edge → A ring outer edge), in equatorial radii. */
export const SATURN_RING_INNER = 74658 / 60268;
export const SATURN_RING_OUTER = 136775 / 60268;

export interface PlanetGeometry {
  id: PlanetId;
  /** North pole (IAU), EQJ unit vector. */
  pole: Vec3;
  /** Body-fixed prime meridian (longitude 0°) on the equator, EQJ unit vector. */
  meridian: Vec3;
  /** From the planet toward the Sun, EQJ unit vector (at the light's emission time). */
  sun: Vec3;
  /** From the planet toward the observer (Earth's centre), EQJ unit vector. */
  observer: Vec3;
  flattening: number;
  /** One-way light time, days. */
  lightTimeDays: number;
}

const norm = (v: Vec3): Vec3 => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const vec = (v: { x: number; y: number; z: number }): Vec3 => [v.x, v.y, v.z];

/**
 * Pole, prime meridian, Sun and observer directions for one planet as seen at `date`. The
 * rotation and the Sun direction are taken at the time the light left the planet (Jupiter turns
 * ≈ 25° during the ≈ 40 min light time).
 */
export function planetGeometry(id: PlanetId, date: Date): PlanetGeometry {
  const t = Astronomy.MakeTime(date);
  const geo = Astronomy.GeoVector(id as Astronomy.Body, t, true);
  const dist = Math.hypot(geo.x, geo.y, geo.z);
  const lightTimeDays = dist / Astronomy.C_AUDAY;
  const te = t.AddDays(-lightTimeDays);
  const axis = Astronomy.RotationAxis(id as Astronomy.Body, te);
  const pole = norm(vec(axis.north));
  // IAU: W is measured eastward along the body's equator from its ascending node on the ICRF
  // equator, Q = ẑ × pole.
  const q = norm(cross([0, 0, 1], pole));
  const w = (axis.spin * Math.PI) / 180;
  const pq = cross(pole, q);
  const meridian = norm([
    q[0] * Math.cos(w) + pq[0] * Math.sin(w),
    q[1] * Math.cos(w) + pq[1] * Math.sin(w),
    q[2] * Math.cos(w) + pq[2] * Math.sin(w),
  ]);
  const helio = Astronomy.HelioVector(id as Astronomy.Body, te);
  return {
    id,
    pole,
    meridian,
    sun: norm([-helio.x, -helio.y, -helio.z]),
    observer: norm([-geo.x, -geo.y, -geo.z]),
    flattening: FLATTENING[id],
    lightTimeDays,
  };
}

export interface GalileanMoon {
  name: "Io" | "Europa" | "Ganymede" | "Callisto";
  /** Jovicentric position at the light's emission time, in Jupiter equatorial radii (EQJ). */
  offset: Vec3;
  /** Mean opposition magnitude (V). */
  mag: number;
  radiusKm: number;
}

const MOONS = [
  ["Io", "io", 5.0, 1821.6],
  ["Europa", "europa", 5.3, 1560.8],
  ["Ganymede", "ganymede", 4.6, 2634.1],
  ["Callisto", "callisto", 5.7, 2410.3],
] as const;

/** Jupiter's four large moons, positioned for the same emission time as Jupiter's disc. */
export function galileanMoons(date: Date, lightTimeDays: number): GalileanMoon[] {
  const te = Astronomy.MakeTime(date).AddDays(-lightTimeDays);
  const info = Astronomy.JupiterMoons(te);
  const kmToR = Astronomy.KM_PER_AU / BODY_RADIUS_KM.Jupiter;
  return MOONS.map(([name, key, mag, radiusKm]) => {
    const p = info[key];
    return {
      name,
      offset: [p.x * kmToR, p.y * kmToR, p.z * kmToR] as Vec3,
      mag,
      radiusKm,
    };
  });
}

/** Sub-observer latitude (deg, planetocentric): + when the north pole is tipped toward us. */
export function subObserverLatitude(g: PlanetGeometry): number {
  const d = g.pole[0] * g.observer[0] + g.pole[1] * g.observer[1] + g.pole[2] * g.observer[2];
  return (Math.asin(Math.max(-1, Math.min(1, d))) * 180) / Math.PI;
}

/** Phase angle Sun–planet–observer, deg. */
export function phaseAngle(g: PlanetGeometry): number {
  const d = g.sun[0] * g.observer[0] + g.sun[1] * g.observer[1] + g.sun[2] * g.observer[2];
  return (Math.acos(Math.max(-1, Math.min(1, d))) * 180) / Math.PI;
}
