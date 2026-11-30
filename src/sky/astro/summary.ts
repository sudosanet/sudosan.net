/**
 * Text summaries for the footer and server-side rendering (ja + en).
 */

import * as Astronomy from "astronomy-engine";
import { MEAN_SYNODIC_MONTH, moonAgeDays, PLANETS, type PlanetId, toAeObserver } from "./bodies";
import type { Observer } from "./types";

export interface Bilingual {
  ja: string;
  en: string;
}

export const PLANET_NAMES: Record<PlanetId, Bilingual> = {
  Mercury: { ja: "水星", en: "Mercury" },
  Venus: { ja: "金星", en: "Venus" },
  Mars: { ja: "火星", en: "Mars" },
  Jupiter: { ja: "木星", en: "Jupiter" },
  Saturn: { ja: "土星", en: "Saturn" },
  Uranus: { ja: "天王星", en: "Uranus" },
  Neptune: { ja: "海王星", en: "Neptune" },
};

// biome-ignore format: compass table
const COMPASS16_EN = [
  "N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE",
  "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW",
] as const;
// biome-ignore format: compass table
const COMPASS16_JA = [
  "北", "北北東", "北東", "東北東", "東", "東南東", "南東", "南南東",
  "南", "南南西", "南西", "西南西", "西", "西北西", "北西", "北北西",
] as const;

/** Compass point for an azimuth (deg from North through East), 8 or 16 points. */
export function compassPoint(azDeg: number, points: 8 | 16 = 8): Bilingual {
  const step = 360 / points;
  const i = Math.round((((azDeg % 360) + 360) % 360) / step) % points;
  const j = i * (16 / points);
  return { ja: COMPASS16_JA[j], en: COMPASS16_EN[j] };
}

export interface PlanetSighting {
  id: PlanetId;
  name: Bilingual;
  /** Apparent altitude / azimuth (deg) at `at`. */
  alt: number;
  az: number;
  compass: Bilingual;
  mag: number;
  /** "now": the query time; "tonight": time of the planet's highest dark-sky altitude. */
  at: Date;
}

export interface PlanetsSummary {
  /** "now" if the sun is ≤ −6° (dark enough), otherwise "tonight". */
  mode: "now" | "tonight";
  sunAlt: number;
  /** Dark window sampled in "tonight" mode (undefined if the sun never gets low enough). */
  night?: { start: Date; end: Date; sunAltLimit: number };
  /** Brightest first. */
  planets: PlanetSighting[];
  text: Bilingual;
}

export interface PlanetsSummaryOptions {
  /** Compass resolution. Default 8. */
  points?: 8 | 16;
  /** Faintest magnitude listed. Default 6 (naked eye; includes Uranus near opposition). */
  maxMag?: number;
  /** "now": minimum altitude (default 0°). "tonight": minimum peak altitude (default 10°). */
  minAlt?: number;
  /** IANA zone for times in "tonight" text. Default "UTC". */
  timeZone?: string;
  /** Sampling step for the night, minutes. Default 20. */
  stepMinutes?: number;
}

function apparent(id: Astronomy.Body, t: Astronomy.AstroTime, o: Astronomy.Observer) {
  const eq = Astronomy.Equator(id, t, o, true, true);
  return Astronomy.Horizon(t, o, eq.ra, eq.dec, "normal");
}

function fmtTime(d: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone,
  }).format(d);
}

/** Find the next dark window after `date`: sun below −12° (nautical), else −6°. */
function nextNight(date: Date, o: Astronomy.Observer): PlanetsSummary["night"] {
  for (const limit of [-12, -6]) {
    const start = Astronomy.SearchAltitude(Astronomy.Body.Sun, o, -1, date, 1, limit);
    if (!start) continue;
    const end = Astronomy.SearchAltitude(Astronomy.Body.Sun, o, +1, start, 1.5, limit);
    return {
      start: start.date,
      end: end ? end.date : new Date(start.date.getTime() + 12 * 3600e3),
      sunAltLimit: limit,
    };
  }
  return undefined;
}

/**
 * Planets visible now (if the sun is at or below −6°), or — in daylight/bright twilight —
 * the planets that will be up during the coming night. "Tonight" samples the window
 * between the next nautical dusk and dawn (civil if the sun never reaches −12°) every
 * `stepMinutes` and reports each planet at its highest point.
 */
export function planetsSummary(
  date: Date,
  obs: Observer,
  options: PlanetsSummaryOptions = {},
): PlanetsSummary {
  const points = options.points ?? 8;
  const maxMag = options.maxMag ?? 6;
  const tz = options.timeZone ?? "UTC";
  const o = toAeObserver(obs);
  const t = Astronomy.MakeTime(date);
  const sunAlt = apparent(Astronomy.Body.Sun, t, o).altitude;

  const sighting = (
    id: PlanetId,
    at: Astronomy.AstroTime,
    alt: number,
    az: number,
  ): PlanetSighting => ({
    id,
    name: PLANET_NAMES[id],
    alt,
    az,
    compass: compassPoint(az, points),
    mag: Astronomy.Illumination(id as Astronomy.Body, at).mag,
    at: at.date,
  });
  const fmt = (p: PlanetSighting, lang: "ja" | "en"): string =>
    `${p.name[lang]} ${p.compass[lang]} ${Math.round(p.alt)}°`;

  if (sunAlt <= -6) {
    const minAlt = options.minAlt ?? 0;
    const planets: PlanetSighting[] = [];
    for (const id of PLANETS) {
      const h = apparent(id as Astronomy.Body, t, o);
      if (h.altitude <= minAlt) continue;
      const s = sighting(id, t, h.altitude, h.azimuth);
      if (s.mag <= maxMag) planets.push(s);
    }
    planets.sort((a, b) => a.mag - b.mag);
    return {
      mode: "now",
      sunAlt,
      planets,
      text: planets.length
        ? {
            ja: planets.map((p) => fmt(p, "ja")).join("、"),
            en: planets.map((p) => fmt(p, "en")).join(", "),
          }
        : { ja: "見える惑星なし", en: "No planets up" },
    };
  }

  const night = nextNight(date, o);
  const planets: PlanetSighting[] = [];
  if (night) {
    const minAlt = options.minAlt ?? 10;
    const stepMs = (options.stepMinutes ?? 20) * 60000;
    const best = new Map<PlanetId, { t: Astronomy.AstroTime; alt: number; az: number }>();
    for (let ms = night.start.getTime(); ms <= night.end.getTime(); ms += stepMs) {
      const ts = Astronomy.MakeTime(new Date(ms));
      for (const id of PLANETS) {
        const h = apparent(id as Astronomy.Body, ts, o);
        const prev = best.get(id);
        if (!prev || h.altitude > prev.alt) best.set(id, { t: ts, alt: h.altitude, az: h.azimuth });
      }
    }
    for (const [id, b] of best) {
      if (b.alt < minAlt) continue;
      const s = sighting(id, b.t, b.alt, b.az);
      if (s.mag <= maxMag) planets.push(s);
    }
    planets.sort((a, b) => a.mag - b.mag);
  }
  const list = (lang: "ja" | "en") =>
    planets
      .map((p) =>
        lang === "ja"
          ? `${fmt(p, lang)}（${fmtTime(p.at, tz)}）`
          : `${fmt(p, lang)} (${fmtTime(p.at, tz)})`,
      )
      .join(lang === "ja" ? "、" : ", ");
  return {
    mode: "tonight",
    sunAlt,
    night,
    planets,
    text: planets.length
      ? { ja: `今夜: ${list("ja")}`, en: `Tonight: ${list("en")}` }
      : { ja: "今夜見える惑星なし", en: "No planets tonight" },
  };
}

/**
 * Eight conventional phases, each 45° of MoonPhase (ecliptic elongation) centred on the
 * principal phases. Japanese names are the common traditional ones used by NAOJ-style
 * calendars: 新月 (new), 三日月 (waxing crescent), 上弦の月 (first quarter), 十三夜月
 * (waxing gibbous), 満月 (full), 寝待月 (waning gibbous, the ~19-day moon, used for the
 * whole waning-gibbous span), 下弦の月 (last quarter), 有明月 (waning crescent, the
 * pre-dawn "morning moon").
 */
export const MOON_PHASES: readonly Bilingual[] = [
  { ja: "新月", en: "New Moon" },
  { ja: "三日月", en: "Waxing Crescent" },
  { ja: "上弦の月", en: "First Quarter" },
  { ja: "十三夜月", en: "Waxing Gibbous" },
  { ja: "満月", en: "Full Moon" },
  { ja: "寝待月", en: "Waning Gibbous" },
  { ja: "下弦の月", en: "Last Quarter" },
  { ja: "有明月", en: "Waning Crescent" },
];

export interface MoonSummary {
  /** MoonPhase 0..360 (0 new, 90 first quarter, 180 full, 270 last quarter). */
  phase: number;
  /** Index into {@link MOON_PHASES}. */
  phaseIndex: number;
  phaseName: Bilingual;
  /** Illuminated fraction, percent, rounded to an integer. */
  illuminationPct: number;
  /** Days since the previous new moon, rounded to 0.1. */
  ageDays: number;
}

export function moonPhaseIndex(phaseDeg: number): number {
  return Math.floor(((((phaseDeg + 22.5) % 360) + 360) % 360) / 45) % 8;
}

export function moonSummary(date: Date): MoonSummary {
  const phase = Astronomy.MoonPhase(date);
  const phaseIndex = moonPhaseIndex(phase);
  const ill = Astronomy.Illumination(Astronomy.Body.Moon, date);
  const age = moonAgeDays(date);
  return {
    phase,
    phaseIndex,
    phaseName: MOON_PHASES[phaseIndex],
    illuminationPct: Math.round(ill.phase_fraction * 100),
    ageDays: Math.round(Math.min(age, MEAN_SYNODIC_MONTH + 1) * 10) / 10,
  };
}
