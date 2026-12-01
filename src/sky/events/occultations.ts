/**
 * Lunar occultations (SPEC §5.8) of Mercury..Saturn and bright stars (mag ≤ 3.5).
 *
 * Method:
 *   1. Stars are pre-filtered to the Moon's reach: |ecliptic latitude| ≤ 6.6°
 *      (orbital inclination 5.15° + parallax 0.95° + semi-diameter 0.28° + margin).
 *   2. Coarse: hourly geocentric separation (shared ephemeris); candidates are local minima
 *      < 1.8° (topocentric occultation needs geocentric sep < parallax + radius ≈ 1.25°; plus
 *      up to ~0.3° lost to hourly sampling of a 0.55°/h Moon).
 *   3. Refine: golden-section minimum of the TOPOCENTRIC separation over ±2 h (30 s tol).
 *      Occultation ⇔ min separation < the Moon's topocentric semi-diameter. Disappearance /
 *      reappearance by bisection (1 s) → start/end. time = mid-occultation (minimum).
 *   Positions are astrometric J2000 for both Moon and target (no aberration on either; the
 *   differential effect is negligible), stars with proper motion already applied.
 *
 * Visibility at mid-occultation: the Moon's apparent altitude ≥ 2° (horizon haze) AND
 *   either the Sun ≤ −6° (dark sky), or — for a bright target (planet or star, mag ≤ 1) —
 *   any Sun altitude as long as the Moon is ≥ 20° from the Sun (outside the glare; daytime
 *   occultations of Venus/Jupiter etc. are routinely observed with binoculars).
 *   Only visible occultations are returned ("include if visible").
 */
import * as Astronomy from "astronomy-engine";
import { BODY_RADIUS_KM, toAeObserver } from "../astro/bodies";
import { PLANET_NAMES } from "../astro/summary";
import type { Observer } from "../astro/types";
import { type CoarseEphemeris, EVENT_PLANETS, moonAt, planetAtHour } from "./ephem";
import {
  bisect,
  bodyAltAz,
  DARK_SUN_ALT,
  DEG,
  eventId,
  fmtMag,
  goldenMin,
  HOUR_MS,
  radecToVec,
  sepDeg,
  sunAlt,
  type V3,
} from "./geom";
import type { BrightStar, SkyEvent } from "./types";

const MAX_ECL_LAT = 6.6;
const COARSE_MAX_SEP = 1.8;
const REFINE_HALF_MS = 2 * HOUR_MS;
const MIN_MOON_ALT = 2;
const BRIGHT_MAG = 1;
const MIN_SUN_ELONGATION = 20;

interface Target {
  key: string;
  name: { ja: string; en: string };
  /** EQJ direction at a time: fixed for stars, Equator() for planets (topocentric). */
  topo: (t: Astronomy.AstroTime, obs: Astronomy.Observer) => V3;
  coarse: (h: number) => V3;
  mag: (t: Astronomy.AstroTime) => number;
  planet: boolean;
}

const ECL_LAT_POLE = (() => {
  // Ecliptic north pole in EQJ.
  const v = Astronomy.RotateVector(
    Astronomy.Rotation_ECL_EQJ(),
    new Astronomy.Vector(0, 0, 1, Astronomy.MakeTime(new Date(Date.UTC(2000, 0, 1, 12)))),
  );
  return { x: v.x, y: v.y, z: v.z };
})();

function eclipticLatitude(v: V3): number {
  return 90 - sepDeg(v, ECL_LAT_POLE);
}

function moonTopo(t: Astronomy.AstroTime, obs: Astronomy.Observer) {
  const eq = Astronomy.Equator(Astronomy.Body.Moon, t, obs, false, false);
  const semi = Math.asin(BODY_RADIUS_KM.Moon / (eq.dist * Astronomy.KM_PER_AU)) / DEG;
  return { vec: eq.vec, semi };
}

export function findOccultations(
  eph: CoarseEphemeris,
  observer: Observer,
  stars: readonly BrightStar[],
  startMs: number,
  endMs: number,
): SkyEvent[] {
  const obs = toAeObserver(observer);
  const targets: Target[] = [];
  for (const p of EVENT_PLANETS) {
    const body = Astronomy.Body[p];
    targets.push({
      key: p,
      name: PLANET_NAMES[p],
      topo: (t, o) => Astronomy.Equator(body, t, o, false, false).vec,
      coarse: (h) => planetAtHour(eph, p, h),
      mag: (t) => Astronomy.Illumination(body, t).mag,
      planet: true,
    });
  }
  for (const s of stars) {
    const v = radecToVec(s.ra, s.dec);
    if (Math.abs(eclipticLatitude(v)) > MAX_ECL_LAT) continue;
    targets.push({
      key: s.name.en.replace(/\s+/g, "_"),
      name: s.name,
      topo: () => v,
      coarse: () => v,
      mag: () => s.mag,
      planet: false,
    });
  }

  const out: SkyEvent[] = [];
  for (const tg of targets) {
    let prev = Number.POSITIVE_INFINITY;
    let cur = sepDeg(moonAt(eph, 0), tg.coarse(0));
    for (let h = 0; h < eph.hours - 1; h++) {
      const next = sepDeg(moonAt(eph, h + 1), tg.coarse(h + 1));
      if (cur < COARSE_MAX_SEP && cur <= prev && cur < next) {
        const ev = refine(tg, eph.startMs + h * HOUR_MS, obs, startMs, endMs);
        if (ev) out.push(ev);
      }
      prev = cur;
      cur = next;
    }
  }
  return out;
}

function refine(
  tg: Target,
  centerMs: number,
  obs: Astronomy.Observer,
  startMs: number,
  endMs: number,
): SkyEvent | null {
  // margin(ms) = topocentric separation − Moon semi-diameter (< 0 ⇔ occulted).
  const margin = (ms: number) => {
    const t = Astronomy.MakeTime(new Date(ms));
    const m = moonTopo(t, obs);
    return sepDeg(m.vec, tg.topo(t, obs)) - m.semi;
  };
  const lo = centerMs - REFINE_HALF_MS;
  const hi = centerMs + REFINE_HALF_MS;
  const min = goldenMin(margin, lo, hi, 30_000);
  if (min.v >= 0 || min.t < startMs || min.t >= endMs) return null;
  const midMs = min.t;
  const t = Astronomy.MakeTime(new Date(midMs));
  const moon = bodyAltAz(Astronomy.Body.Moon, t, obs);
  if (moon.alt < MIN_MOON_ALT) return null;
  const mag = tg.mag(t);
  const sun = sunAlt(t, obs);
  if (sun > DARK_SUN_ALT) {
    if (mag > BRIGHT_MAG) return null;
    const elong = Astronomy.AngleFromSun(Astronomy.Body.Moon, t);
    if (elong < MIN_SUN_ELONGATION) return null;
  }
  const begin = margin(lo) > 0 ? bisect(margin, lo, midMs, 1000) : lo;
  const end = margin(hi) > 0 ? bisect(margin, midMs, hi, 1000) : hi;
  const mins = Math.round((end - begin) / 60_000);
  const daylight = sun > DARK_SUN_ALT;
  return {
    id: eventId("occultation", tg.key, midMs),
    kind: "occultation",
    time: new Date(midMs).toISOString(),
    start: new Date(begin).toISOString(),
    end: new Date(end).toISOString(),
    name: { ja: `${tg.name.ja}食`, en: `Lunar occultation of ${tg.name.en}` },
    detail: {
      ja: `${fmtMag(mag)}等 · ${mins}分間 · 月の高度 ${Math.round(moon.alt)}°${daylight ? " · 昼間" : ""}`,
      en: `mag ${fmtMag(mag)} · ${mins} min · Moon alt ${Math.round(moon.alt)}°${daylight ? " · daylight" : ""}`,
    },
    visible: true,
    alt: moon.alt,
    az: moon.az,
    mag,
  };
}
