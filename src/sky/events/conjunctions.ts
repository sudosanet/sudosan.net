/**
 * Close approaches (SPEC §5.8) between Moon–planet and planet–planet pairs, Mercury..Saturn
 * (Uranus/Neptune skipped: not naked-eye targets for a casual list).
 *
 * Method:
 *   1. Coarse geocentric minima of angular separation from the shared ephemeris: Moon pairs
 *      hourly, planet pairs daily. Candidates: local minimum < 2° + slack (3.2° for the Moon:
 *      up to ~1° of topocentric parallax; 2.2° for planets).
 *   2. Visibility scan over ±12 h of the coarse minimum in 20-min steps, TOPOCENTRIC
 *      (astronomy-engine Equator with the observer): a sample qualifies when the Sun is
 *      ≤ −6°, both bodies are ≥ 10° above the horizon and their separation is < 2°.
 *   3. The qualifying sample with the smallest separation is refined by golden section
 *      (±20 min, 30 s) under the same constraints.
 *   Included ⇔ any sample qualifies. time = that observable closest approach (not the
 *   geocentric minimum, which may be in daylight); alt/az = midpoint of the pair.
 *   visible is therefore always true. Moon–planet approaches that are occultations for the
 *   observer are dropped by index.ts in favour of the occultation event.
 */
import * as Astronomy from "astronomy-engine";
import { toAeObserver } from "../astro/bodies";
import { PLANET_NAMES } from "../astro/summary";
import type { Observer } from "../astro/types";
import {
  type CoarseEphemeris,
  EVENT_PLANETS,
  type EventPlanet,
  moonAt,
  planetAtDay,
  planetAtHour,
} from "./ephem";
import {
  DARK_SUN_ALT,
  DAY_MS,
  eqjToAltAz,
  eventId,
  fmtMag,
  goldenMin,
  HOUR_MS,
  round1,
  sepDeg,
  sunAlt,
  type V3,
} from "./geom";
import type { SkyEvent } from "./types";

export const MAX_SEP = 2;
export const MIN_ALT = 10;
const SCAN_HALF_MS = 12 * HOUR_MS;
const SCAN_STEP_MS = 20 * 60_000;

type Subject = "Moon" | EventPlanet;
const NAMES = { ...PLANET_NAMES, Moon: { ja: "月", en: "Moon" } };

interface Sample {
  ms: number;
  sep: number;
  a: { alt: number; az: number };
  b: { alt: number; az: number };
  va: V3;
  vb: V3;
}

/** Topocentric look at a pair; null when the Sun or either body fails the constraints. */
function observePair(
  a: Subject,
  b: Subject,
  ms: number,
  obs: Astronomy.Observer,
  checkSun = true,
): Sample | null {
  const t = Astronomy.MakeTime(new Date(ms));
  if (checkSun && sunAlt(t, obs) > DARK_SUN_ALT) return null;
  const va = Astronomy.Equator(Astronomy.Body[a], t, obs, false, true).vec;
  const ha = eqjToAltAz(va, t, obs);
  if (ha.alt < MIN_ALT) return null;
  const vb = Astronomy.Equator(Astronomy.Body[b], t, obs, false, true).vec;
  const hb = eqjToAltAz(vb, t, obs);
  if (hb.alt < MIN_ALT) return null;
  return { ms, sep: sepDeg(va, vb), a: ha, b: hb, va, vb };
}

function evaluateCandidate(
  a: Subject,
  b: Subject,
  centerMs: number,
  obs: Astronomy.Observer,
  startMs: number,
  endMs: number,
): { event: SkyEvent; sep: number } | null {
  let best: Sample | null = null;
  const lo = Math.max(startMs, centerMs - SCAN_HALF_MS);
  const hi = Math.min(endMs, centerMs + SCAN_HALF_MS);
  for (let ms = lo; ms <= hi; ms += SCAN_STEP_MS) {
    const s = observePair(a, b, ms, obs);
    if (s && s.sep < MAX_SEP && (!best || s.sep < best.sep)) best = s;
  }
  if (!best) return null;
  const b0 = best;
  const r = goldenMin(
    (ms) => observePair(a, b, ms, obs)?.sep ?? b0.sep + 1,
    Math.max(lo, b0.ms - SCAN_STEP_MS),
    Math.min(hi, b0.ms + SCAN_STEP_MS),
    30_000,
  );
  const refined = observePair(a, b, r.t, obs);
  if (refined && refined.sep <= b0.sep) best = refined;
  const la = Math.hypot(best.va.x, best.va.y, best.va.z);
  const lb = Math.hypot(best.vb.x, best.vb.y, best.vb.z);
  const mid = {
    x: best.va.x / la + best.vb.x / lb,
    y: best.va.y / la + best.vb.y / lb,
    z: best.va.z / la + best.vb.z / lb,
  };
  const t = Astronomy.MakeTime(new Date(best.ms));
  const pos = eqjToAltAz(mid, t, obs);
  const sep = round1(best.sep);
  // Brighter member's magnitude (Moon pairs: the planet's).
  const mags = [a, b]
    .filter((x): x is EventPlanet => x !== "Moon")
    .map((p) => Astronomy.Illumination(Astronomy.Body[p], t).mag);
  const mag = Math.min(...mags);
  const na = NAMES[a];
  const nb = NAMES[b];
  const event: SkyEvent = {
    id: eventId("conjunction", `${a}-${b}`, best.ms),
    kind: "conjunction",
    time: new Date(best.ms).toISOString(),
    name: {
      ja: `${na.ja}と${nb.ja}の接近 (${sep}°)`,
      en: `${na.en}–${nb.en} conjunction (${sep}°)`,
    },
    short: { ja: `${na.ja}と${nb.ja}`, en: `${na.en} & ${nb.en}` },
    detail: {
      ja: `離角 ${sep}° · 高度 ${Math.round(best.a.alt)}° / ${Math.round(best.b.alt)}° · ${fmtMag(mag)}等`,
      en: `separation ${sep}° · alt ${Math.round(best.a.alt)}° / ${Math.round(best.b.alt)}° · mag ${fmtMag(mag)}`,
    },
    visible: true,
    alt: pos.alt,
    az: pos.az,
    mag,
  };
  return { event, sep: best.sep };
}

/** Local minima of a sampled series below `max` (plateaus count once). */
function minima(n: number, sep: (i: number) => number, max: number): number[] {
  const out: number[] = [];
  let prev = sep(0);
  let cur = sep(1);
  for (let i = 1; i < n - 1; i++) {
    const next = sep(i + 1);
    if (cur < max && cur <= prev && cur < next) out.push(i);
    prev = cur;
    cur = next;
  }
  return out;
}

export function findConjunctions(
  eph: CoarseEphemeris,
  observer: Observer,
  startMs: number,
  endMs: number,
): SkyEvent[] {
  const obs = toAeObserver(observer);
  const out: SkyEvent[] = [];
  const push = (e: { event: SkyEvent } | null) => {
    if (e) out.push(e.event);
  };
  for (const p of EVENT_PLANETS) {
    for (const h of minima(
      eph.hours,
      (i) => sepDeg(moonAt(eph, i), planetAtHour(eph, p, i)),
      3.2,
    )) {
      push(evaluateCandidate("Moon", p, eph.startMs + h * HOUR_MS, obs, startMs, endMs));
    }
  }
  for (let i = 0; i < EVENT_PLANETS.length; i++) {
    for (let j = i + 1; j < EVENT_PLANETS.length; j++) {
      const a = EVENT_PLANETS[i];
      const b = EVENT_PLANETS[j];
      const ds = minima(
        eph.days + 1,
        (d) => sepDeg(planetAtDay(eph, a, d), planetAtDay(eph, b, d)),
        MAX_SEP + 0.2,
      );
      for (const d of ds) {
        // Planet minima are broad: evaluate the dark window nearest the daily minimum, and the
        // nights either side (the observable best may be a night away from the geometric one).
        const c = eph.startMs + d * DAY_MS;
        const evs = [c - DAY_MS, c, c + DAY_MS]
          .map((ms) => evaluateCandidate(a, b, ms, obs, startMs, endMs))
          .filter((e) => !!e);
        if (evs.length) push(evs.reduce((x, y) => (y.sep < x.sep ? y : x)));
      }
    }
  }
  return out;
}
