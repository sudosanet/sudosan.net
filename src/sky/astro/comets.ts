/**
 * Comet positions from MPC-style osculating elements (src/lib/feeds/types.ts CometElements).
 *
 * astronomy-engine has no arbitrary-orbit propagator, so this file holds the only custom
 * orbital mechanics in the project (SPEC §9 "event search glue"): a two-body Kepler solve in
 * universal variables (one formulation for elliptic, near-parabolic and hyperbolic orbits, so
 * e ≈ 1 needs no special case), started at perihelion. Everything else — Earth's position,
 * frame rotations, horizontal coordinates, refraction — is astronomy-engine.
 *
 * Accuracy: two-body from elements near the current epoch; planetary perturbations and
 * non-gravitational forces are ignored, so expect arcminutes (worse far from the element epoch).
 * Output RA/Dec are ASTROMETRIC J2000 (EQJ): light-time corrected once, no aberration,
 * no nutation — the same quantity as JPL Horizons "astrometric RA/Dec (ICRF)".
 */
import * as Astronomy from "astronomy-engine";
import { type CometElements, cometMagnitude } from "../../lib/feeds/types";
import { toAeObserver } from "./bodies";
import type { Observer } from "./types";

/** Gaussian gravitational constant k (au^1.5 / day); μ☉ = k². */
const GAUSS_K = 0.01720209895;
const SQRT_MU = GAUSS_K;
const DEG = Math.PI / 180;
const J2000_MS = Date.UTC(2000, 0, 1, 12, 0, 0);

export interface CometState {
  /** Astrometric J2000 right ascension, hours [0, 24). */
  ra: number;
  /** Astrometric J2000 declination, deg. */
  dec: number;
  /** Heliocentric distance at emission time, au. */
  r: number;
  /** Geocentric (or topocentric when `obs` is given) distance, au. */
  delta: number;
  /** Total visual magnitude (MPC H/K model, cometMagnitude). */
  mag: number;
  /** Unit vector toward the comet, EQJ (geocentric, or topocentric with `obs`). */
  dirEqj: [number, number, number];
  /** Apparent altitude (normal refraction) / azimuth (N→E), deg — only with `obs`. */
  alt?: number;
  az?: number;
}

/** Stumpff functions C(z), S(z); series near 0 to avoid cancellation. */
function stumpff(z: number): { c: number; s: number } {
  if (Math.abs(z) < 0.1) {
    // c = Σ (−z)^k / (2k+2)!, s = Σ (−z)^k / (2k+3)!
    let c = 0;
    let s = 0;
    let termC = 1 / 2;
    let termS = 1 / 6;
    for (let k = 0; k < 8; k++) {
      c += termC;
      s += termS;
      termC *= -z / ((2 * k + 3) * (2 * k + 4));
      termS *= -z / ((2 * k + 4) * (2 * k + 5));
    }
    return { c, s };
  }
  if (z > 0) {
    const sz = Math.sqrt(z);
    return { c: (1 - Math.cos(sz)) / z, s: (sz - Math.sin(sz)) / (z * sz) };
  }
  const sz = Math.sqrt(-z);
  return { c: (Math.cosh(sz) - 1) / -z, s: (Math.sinh(sz) - sz) / (-z * sz) };
}

/**
 * Perifocal position (x toward perihelion, y along motion at perihelion), au, at Δt days
 * after perihelion. Universal Kepler equation with r0 = q, ṙ0 = 0 (Curtis §3.7):
 *   √μ·Δt = e·χ³·S(αχ²) + q·χ,   α = (1 − e)/q,   F'(χ) = r > 0 (monotonic)
 * solved by Newton with a bisection safeguard; then Lagrange f, g.
 */
export function perifocalPosition(q: number, e: number, dtDays: number): [number, number] {
  const alpha = (1 - e) / q;
  let dt = dtDays;
  if (alpha > 0) {
    // Elliptic: reduce to within ± half a period of perihelion.
    const period = (2 * Math.PI) / (SQRT_MU * alpha ** 1.5);
    dt -= period * Math.round(dt / period);
  }
  const sign = dt < 0 ? -1 : 1;
  const target = SQRT_MU * Math.abs(dt);
  const F = (x: number) => {
    const z = alpha * x * x;
    const { c, s } = stumpff(z);
    return { f: e * x * x * x * s + q * x - target, r: x * x * c + q * (1 - z * c), c, s };
  };
  // Bracket [lo, hi] with F(lo) ≤ 0 ≤ F(hi).
  let lo = 0;
  let hi = Math.max(target / q, 1e-6);
  while (F(hi).f < 0) {
    lo = hi;
    hi *= 2;
  }
  // Initial guess: parabolic-ish cube-root or linear, whichever is smaller.
  let x = Math.min(target / q, Math.cbrt((6 * target) / Math.max(e, 1e-9)), hi);
  for (let i = 0; i < 100; i++) {
    const v = F(x);
    if (v.f > 0) hi = x;
    else lo = x;
    let next = x - v.f / v.r;
    if (!(next > lo && next < hi)) next = (lo + hi) / 2;
    if (Math.abs(next - x) <= 1e-14 * Math.max(1, Math.abs(x))) {
      x = next;
      break;
    }
    x = next;
  }
  const chi = sign * x;
  const z = alpha * chi * chi;
  const { c, s } = stumpff(z);
  const f = 1 - ((chi * chi) / q) * c;
  const g = dt - (chi * chi * chi * s) / SQRT_MU;
  const v0 = SQRT_MU * Math.sqrt((1 + e) / q);
  return [f * q, g * v0];
}

/** Days (TT) since J2000 for the element set's perihelion time (ISO string read as TT). */
function perihelionTt(c: CometElements): number {
  const iso = /[zZ]|[+-]\d\d:?\d\d$/.test(c.perihelion) ? c.perihelion : `${c.perihelion}Z`;
  return (Date.parse(iso) - J2000_MS) / 86_400_000;
}

const ECL_EQJ = Astronomy.Rotation_ECL_EQJ();

/** Heliocentric EQJ position (au) at TT `tt` (days since J2000). */
export function cometHelioEqj(c: CometElements, tt: number): Astronomy.Vector {
  const [px, py] = perifocalPosition(c.q, c.e, tt - perihelionTt(c));
  const w = c.peri * DEG;
  const o = c.node * DEG;
  const i = c.incl * DEG;
  const cw = Math.cos(w);
  const sw = Math.sin(w);
  const co = Math.cos(o);
  const so = Math.sin(o);
  const ci = Math.cos(i);
  const si = Math.sin(i);
  // Perifocal → J2000 ecliptic (R3(−Ω) R1(−i) R3(−ω)).
  const x = (co * cw - so * sw * ci) * px + (-co * sw - so * cw * ci) * py;
  const y = (so * cw + co * sw * ci) * px + (-so * sw + co * cw * ci) * py;
  const z = sw * si * px + cw * si * py;
  const time = Astronomy.AstroTime.FromTerrestrialTime(tt);
  return Astronomy.RotateVector(ECL_EQJ, new Astronomy.Vector(x, y, z, time));
}

/**
 * Observer-relative state of a comet. `earthHelio` lets batch callers (daily sampling)
 * reuse Earth's heliocentric EQJ vector for the same instant.
 */
export function cometState(
  c: CometElements,
  date: Date,
  obs?: Observer,
  earthHelio?: Astronomy.Vector,
): CometState {
  const time = Astronomy.MakeTime(date);
  const earth = earthHelio ?? Astronomy.HelioVector(Astronomy.Body.Earth, time);
  let ox = earth.x;
  let oy = earth.y;
  let oz = earth.z;
  const aeObs = obs ? toAeObserver(obs) : undefined;
  if (aeObs) {
    const ov = Astronomy.ObserverVector(time, aeObs, false);
    ox += ov.x;
    oy += ov.y;
    oz += ov.z;
  }
  let p = cometHelioEqj(c, time.tt);
  let dx = p.x - ox;
  let dy = p.y - oy;
  let dz = p.z - oz;
  // One light-time iteration (≲ 0.1″ residual for comets).
  const lt = Math.hypot(dx, dy, dz) / Astronomy.C_AUDAY;
  p = cometHelioEqj(c, time.tt - lt);
  dx = p.x - ox;
  dy = p.y - oy;
  dz = p.z - oz;
  const delta = Math.hypot(dx, dy, dz);
  const r = Math.hypot(p.x, p.y, p.z);
  const dir: [number, number, number] = [dx / delta, dy / delta, dz / delta];
  let ra = (Math.atan2(dir[1], dir[0]) / DEG / 15) % 24;
  if (ra < 0) ra += 24;
  const state: CometState = {
    ra,
    dec: Math.asin(Math.max(-1, Math.min(1, dir[2]))) / DEG,
    r,
    delta,
    mag: cometMagnitude(c, r, delta),
    dirEqj: dir,
  };
  if (aeObs) {
    const hor = Astronomy.HorizonFromVector(
      Astronomy.RotateVector(
        Astronomy.Rotation_EQJ_HOR(time, aeObs),
        new Astronomy.Vector(dir[0], dir[1], dir[2], time),
      ),
      "normal",
    );
    state.alt = hor.lat;
    state.az = hor.lon;
  }
  return state;
}
