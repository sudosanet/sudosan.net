/**
 * Shared helpers for the event finders: thin wrappers over astronomy-engine plus a
 * golden-section minimiser (the "refine" half of coarse-sample-then-refine).
 */
import * as Astronomy from "astronomy-engine";
import { DEG } from "../astro/coords";
import type { Bilingual } from "../astro/summary";
import type { EventKind } from "./types";

export { DEG } from "../astro/coords";
export const HOUR_MS = 3_600_000;
export const DAY_MS = 86_400_000;

/** Darkness threshold for "dark sky" in conjunction/occultation/pass rules (civil dusk). */
export const DARK_SUN_ALT = -6;
/** Stricter darkness for faint, diffuse targets (meteors, comets): nautical dusk. */
export const DEEP_DARK_SUN_ALT = -12;

export const NOT_VISIBLE: Bilingual = { ja: "この場所では見えません", en: "not visible here" };

export type V3 = { x: number; y: number; z: number };

export function sepDeg(a: V3, b: V3): number {
  const la = Math.hypot(a.x, a.y, a.z);
  const lb = Math.hypot(b.x, b.y, b.z);
  const c = (a.x * b.x + a.y * b.y + a.z * b.z) / (la * lb);
  return Math.acos(Math.max(-1, Math.min(1, c))) / DEG;
}

/** EQJ unit vector for J2000 RA/Dec in degrees. */
export function radecToVec(raDeg: number, decDeg: number): V3 {
  const a = raDeg * DEG;
  const d = decDeg * DEG;
  return { x: Math.cos(d) * Math.cos(a), y: Math.cos(d) * Math.sin(a), z: Math.sin(d) };
}

/** Apparent (normal refraction) alt/az of an EQJ direction for the observer. */
export function eqjToAltAz(
  v: V3,
  time: Astronomy.AstroTime,
  obs: Astronomy.Observer,
): { alt: number; az: number } {
  const h = Astronomy.HorizonFromVector(
    Astronomy.RotateVector(
      Astronomy.Rotation_EQJ_HOR(time, obs),
      new Astronomy.Vector(v.x, v.y, v.z, time),
    ),
    "normal",
  );
  return { alt: h.lat, az: h.lon };
}

/** Apparent topocentric alt/az of a body (refraction applied). */
export function bodyAltAz(
  body: Astronomy.Body,
  time: Astronomy.AstroTime,
  obs: Astronomy.Observer,
): { alt: number; az: number } {
  const eq = Astronomy.Equator(body, time, obs, true, true);
  const h = Astronomy.Horizon(time, obs, eq.ra, eq.dec, "normal");
  return { alt: h.altitude, az: h.azimuth };
}

/** Geometric (unrefracted) altitude of the Sun's centre, deg. */
export function sunAlt(time: Astronomy.AstroTime, obs: Astronomy.Observer): number {
  const eq = Astronomy.Equator(Astronomy.Body.Sun, time, obs, true, true);
  return Astronomy.Horizon(time, obs, eq.ra, eq.dec).altitude;
}

/** Golden-section minimum of a unimodal f on [a, b] (ms), to `tolMs`. */
export function goldenMin(
  f: (ms: number) => number,
  a: number,
  b: number,
  tolMs: number,
): { t: number; v: number } {
  const g = (Math.sqrt(5) - 1) / 2;
  let c = b - g * (b - a);
  let d = a + g * (b - a);
  let fc = f(c);
  let fd = f(d);
  while (b - a > tolMs) {
    if (fc < fd) {
      b = d;
      d = c;
      fd = fc;
      c = b - g * (b - a);
      fc = f(c);
    } else {
      a = c;
      c = d;
      fc = fd;
      d = a + g * (b - a);
      fd = f(d);
    }
  }
  const t = (a + b) / 2;
  return { t, v: f(t) };
}

/** Bisection for a sign change of f on [a, b] (f(a), f(b) of opposite sign), to `tolMs`. */
export function bisect(f: (ms: number) => number, a: number, b: number, tolMs: number): number {
  let fa = f(a);
  while (b - a > tolMs) {
    const m = (a + b) / 2;
    const fm = f(m);
    if (fa <= 0 === fm <= 0) {
      a = m;
      fa = fm;
    } else b = m;
  }
  return (a + b) / 2;
}

export function iso(ms: number): string {
  return new Date(Math.round(ms / 1000) * 1000).toISOString().replace(".000Z", "Z");
}

export function eventId(kind: EventKind, subject: string, ms: number): string {
  return `${kind}:${subject}:${new Date(ms).toISOString().slice(0, 16)}Z`;
}

export function round1(x: number): string {
  return (Math.round(x * 10) / 10).toFixed(1);
}

/** Magnitude with a proper minus sign, one decimal. */
export function fmtMag(m: number): string {
  return round1(m).replace("-", "−");
}
