/**
 * Coarse geocentric ephemeris shared by the conjunction and occultation finders:
 * Moon hourly, Mercury..Saturn daily (linearly interpolated to the hour). EQJ unit vectors.
 * Geocentric only — the finders refine topocentrically with astronomy-engine around candidates.
 */
import * as Astronomy from "astronomy-engine";
import { DAY_MS, HOUR_MS, type V3 } from "./geom";

export const EVENT_PLANETS = ["Mercury", "Venus", "Mars", "Jupiter", "Saturn"] as const;
export type EventPlanet = (typeof EVENT_PLANETS)[number];

export interface CoarseEphemeris {
  startMs: number;
  /** Number of hourly samples. */
  hours: number;
  /** Moon, hourly, xyz interleaved (unit vectors). */
  moon: Float64Array;
  /** Planets, daily, xyz interleaved (unit vectors); `days + 1` samples. */
  planets: Record<EventPlanet, Float64Array>;
  days: number;
}

function unit(v: Astronomy.Vector, out: Float64Array, i: number) {
  const l = Math.hypot(v.x, v.y, v.z);
  out[i * 3] = v.x / l;
  out[i * 3 + 1] = v.y / l;
  out[i * 3 + 2] = v.z / l;
}

export function buildEphemeris(startMs: number, days: number): CoarseEphemeris {
  const hours = days * 24 + 1;
  const moon = new Float64Array(hours * 3);
  for (let h = 0; h < hours; h++) {
    unit(Astronomy.GeoMoon(new Date(startMs + h * HOUR_MS)), moon, h);
  }
  const planets = {} as Record<EventPlanet, Float64Array>;
  for (const p of EVENT_PLANETS) {
    const arr = new Float64Array((days + 1) * 3);
    for (let d = 0; d <= days; d++) {
      unit(Astronomy.GeoVector(Astronomy.Body[p], new Date(startMs + d * DAY_MS), true), arr, d);
    }
    planets[p] = arr;
  }
  return { startMs, hours, moon, planets, days };
}

export function moonAt(e: CoarseEphemeris, h: number): V3 {
  return { x: e.moon[h * 3], y: e.moon[h * 3 + 1], z: e.moon[h * 3 + 2] };
}

/** Planet direction at hour index `h` (linear interpolation between daily samples). */
export function planetAtHour(e: CoarseEphemeris, p: EventPlanet, h: number): V3 {
  const arr = e.planets[p];
  const d = Math.min(Math.floor(h / 24), e.days - 1);
  const f = (h - d * 24) / 24;
  const i = d * 3;
  return {
    x: arr[i] + f * (arr[i + 3] - arr[i]),
    y: arr[i + 1] + f * (arr[i + 4] - arr[i + 1]),
    z: arr[i + 2] + f * (arr[i + 5] - arr[i + 2]),
  };
}

export function planetAtDay(e: CoarseEphemeris, p: EventPlanet, d: number): V3 {
  const arr = e.planets[p];
  return { x: arr[d * 3], y: arr[d * 3 + 1], z: arr[d * 3 + 2] };
}
