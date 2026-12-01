/**
 * Satellite observation glue around satellite.js (SGP4/SDP4). No custom propagation here —
 * only look-angle / sunlit / magnitude bookkeeping (SPEC §9: "pass finder loop around satellite.js").
 * Pure: no DOM, no three.js. Used by workers/sgp4.worker.ts and the events pass finder.
 */
import {
  degreesToRadians,
  ecfToLookAngles,
  eciToEcf,
  eciToGeodetic,
  gstime,
  jday,
  json2satrec,
  type OMMJsonObject,
  propagate,
  type SatRec,
  shadowFraction,
  sunPos,
} from "satellite.js";
import type { Omm, SatGroup } from "../../lib/feeds/types";
import { bennettRefractionDeg } from "./refraction";
import type { Observer } from "./types";

export { bennettRefractionDeg };

const RAD = 180 / Math.PI;
const AU_KM = 149_597_870.7;
/** Phase function of a diffuse (Lambertian) sphere, normalised to 1 at phase angle 90°. */
const F90 = 1 / Math.PI;
/** Upper bound of the phase-angle dimming, mag. */
const MAX_PHASE_PENALTY = 2;

export interface SatInfo {
  norad: number;
  name: string;
  group: SatGroup;
  /** Standard magnitude: at 1000 km range, 90° phase angle. NaN → never naked-eye (GEO/GNSS). */
  stdMag: number;
  satrec: SatRec;
}

/** Well-known standard magnitudes (Heavens-Above-style intrinsic magnitudes, approximate). */
const STD_MAG: Record<number, number> = {
  25544: -1.8, // ISS (ZARYA)
  48274: -0.2, // CSS (TIANHE) — Tiangong core (tuned vs Heavens-Above, 2026-12)
};
const GROUP_STD_MAG: Record<SatGroup, number> = {
  stations: 3.5, // docked vehicles, small modules
  visual: 3.0, // CelesTrak "100 (or so) brightest"
  starlink: 5.5, // operational shell (V2 mini with mitigations)
  geo: Number.NaN,
  gnss: Number.NaN,
};
/** Starlink still raising orbit after launch ("fresh trains") are much brighter. */
const STARLINK_TRAIN_MAG = 2.5;
const STARLINK_TRAIN_MAX_HEIGHT_KM = 420;

export function satInfoFromOmm(o: Omm & { group: SatGroup }): SatInfo | null {
  try {
    const satrec = json2satrec(o as unknown as OMMJsonObject);
    if (satrec.error) return null;
    return {
      norad: o.NORAD_CAT_ID,
      name: o.OBJECT_NAME,
      group: o.group,
      stdMag: STD_MAG[o.NORAD_CAT_ID] ?? GROUP_STD_MAG[o.group],
      satrec,
    };
  } catch {
    return null;
  }
}

/** Observer-side precomputation for one instant (shared across all satellites). */
export interface ObsInstant {
  date: Date;
  gmst: number;
  /** Sun position in ECI (TEME-ish), au, from satellite.js. */
  sunEciAu: { x: number; y: number; z: number };
  geo: { latitude: number; longitude: number; height: number };
  /** Observer ECI position, km. */
  obsEci: { x: number; y: number; z: number };
}

export function obsInstant(date: Date, obs: Observer): ObsInstant {
  const gmst = gstime(date);
  const geo = {
    latitude: degreesToRadians(obs.lat),
    longitude: degreesToRadians(obs.lon),
    height: (obs.elevation ?? 0) / 1000,
  };
  // Observer ECI: geodetic → ECF (km) → ECI.
  const a = 6378.137;
  const f = 1 / 298.257223563;
  const e2 = f * (2 - f);
  const sl = Math.sin(geo.latitude);
  const N = a / Math.sqrt(1 - e2 * sl * sl);
  const cl = Math.cos(geo.latitude);
  const x = (N + geo.height) * cl * Math.cos(geo.longitude);
  const y = (N + geo.height) * cl * Math.sin(geo.longitude);
  const z = (N * (1 - e2) + geo.height) * sl;
  const cg = Math.cos(gmst);
  const sg = Math.sin(gmst);
  return {
    date,
    gmst,
    sunEciAu: sunPos(jday(date)).rsun,
    geo,
    obsEci: { x: x * cg - y * sg, y: x * sg + y * cg, z },
  };
}

export interface SatObservation {
  /** Apparent altitude (Bennett refraction applied above −1°), deg. */
  alt: number;
  /** Azimuth from North through East, deg. */
  az: number;
  rangeKm: number;
  heightKm: number;
  sunlit: boolean;
  /** Estimated visual magnitude if sunlit (NaN when stdMag is NaN). */
  mag: number;
}

/**
 * Observe one satellite. With `belowAltDeg`, satellites whose geometric altitude is lower
 * return early with `sunlit: false` and no magnitude (fast path for rendering thousands).
 */
export function observeSat(
  s: SatInfo,
  t: ObsInstant,
  belowAltDeg = Number.NEGATIVE_INFINITY,
): SatObservation | null {
  const pv = propagate(s.satrec, t.date);
  if (!pv || typeof pv.position !== "object") return null;
  const eci = pv.position;
  const ecf = eciToEcf(eci, t.gmst);
  const look = ecfToLookAngles(t.geo, ecf);
  const altGeo = look.elevation * RAD;
  if (altGeo < belowAltDeg) {
    return {
      alt: altGeo,
      az: (((look.azimuth * RAD) % 360) + 360) % 360,
      rangeKm: look.rangeSat,
      heightKm: Number.NaN,
      sunlit: false,
      mag: Number.NaN,
    };
  }
  const height = eciToGeodetic(eci, t.gmst).height;
  const sunlit = shadowFraction(t.sunEciAu, eci) < 0.5;
  let mag = Number.NaN;
  if (sunlit && Number.isFinite(s.stdMag)) {
    // Phase angle at the satellite between Sun and observer.
    const sx = t.sunEciAu.x * AU_KM - eci.x;
    const sy = t.sunEciAu.y * AU_KM - eci.y;
    const sz = t.sunEciAu.z * AU_KM - eci.z;
    const ox = t.obsEci.x - eci.x;
    const oy = t.obsEci.y - eci.y;
    const oz = t.obsEci.z - eci.z;
    const cos =
      (sx * ox + sy * oy + sz * oz) / (Math.hypot(sx, sy, sz) * Math.hypot(ox, oy, oz) || 1);
    const phi = Math.acos(Math.max(-1, Math.min(1, cos)));
    const F = (Math.sin(phi) + (Math.PI - phi) * Math.cos(phi)) / Math.PI;
    let std = s.stdMag;
    if (s.group === "starlink" && height < STARLINK_TRAIN_MAX_HEIGHT_KM) std = STARLINK_TRAIN_MAG;
    // Diffuse-sphere phase term, capped: real satellites have flat/specular panels and do not
    // fade as steeply as a Lambertian sphere at large phase angles.
    const phaseTerm = Math.min(-2.5 * Math.log10(Math.max(F, 1e-6) / F90), MAX_PHASE_PENALTY);
    mag = std + 5 * Math.log10(look.rangeSat / 1000) + phaseTerm;
  }
  return {
    alt: altGeo + bennettRefractionDeg(altGeo),
    az: (((look.azimuth * RAD) % 360) + 360) % 360,
    rangeKm: look.rangeSat,
    heightKm: height,
    sunlit,
    mag,
  };
}

/** Horizontal world-frame unit vector (+X E, +Y up, −Z N) for alt/az in degrees. */
export function horDir(altDeg: number, azDeg: number): [number, number, number] {
  const a = altDeg / RAD;
  const z = azDeg / RAD;
  return [Math.cos(a) * Math.sin(z), Math.sin(a), -Math.cos(a) * Math.cos(z)];
}

const EARTH_RADIUS_KM = 6378.137;
const EARTH_ROTATION_RAD_S = 7.2921159e-5;
/** Spare geocentric angle on top of the −1° cut: geodetic vs spherical Earth, J2 drift. */
const HOLD_MARGIN_RAD = 1 / RAD;
/** Re-propagate at least this often even when the bound would allow longer. */
const MAX_HOLD_MS = 10 * 60_000;

/**
 * How long (ms, either side of now) a satellite that is now below the −1° render cut provably
 * stays below it — so the renderer can skip propagating it until then; usually 96 % of the
 * catalogue at any instant. 0 when it is near or above the cut.
 *
 * Bound: it can only rise to −1° altitude once the geocentric angle ψ between observer and
 * satellite shrinks to the −1° circle of its highest possible orbit radius a·(1+e), and ψ
 * changes no faster than the satellite's peak (perigee) angular rate plus Earth's rotation.
 * Halved for safety. `altDeg` is the geometric altitude, `rangeKm` the slant range.
 */
export function belowHorizonHoldMs(s: SatInfo, altDeg: number, rangeKm: number): number {
  if (!(altDeg < -1) || !(rangeKm > 0)) return 0;
  const { a, ecco: e, no } = s.satrec;
  const rMax = a * (1 + e); // Earth radii
  if (!(rMax > 1 && e >= 0 && e < 1 && no > 0)) return 0;
  const el = altDeg / RAD;
  const psi = Math.atan2(rangeKm * Math.cos(el), EARTH_RADIUS_KM + rangeKm * Math.sin(el));
  const cut = 1 / RAD; // the −1° render cut
  const psiCut = Math.acos(Math.cos(cut) / rMax) + cut;
  const gap = psi - psiCut - HOLD_MARGIN_RAD;
  if (gap <= 0) return 0;
  const rate = ((no / 60) * (1 + e) ** 2) / (1 - e * e) ** 1.5 + EARTH_ROTATION_RAD_S; // rad/s
  return Math.min(MAX_HOLD_MS, (gap / rate) * 1000 * 0.5);
}
