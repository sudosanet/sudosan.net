/**
 * Lunar and solar eclipses (SPEC §5.8) — astronomy-engine searches; only labelling here.
 *
 * Lunar: every eclipse (penumbral/partial/total) with peak in the window.
 *   visible ⇔ Moon's apparent altitude > 0 at mid-eclipse. time = peak; start/end = penumbral
 *   contacts (peak ∓ sd_penum).
 * Solar: SearchLocalSolarEclipse for the observer → included as visible when the Sun's altitude
 *   at local maximum is > 0 and obscuration > 0 (local kind/obscuration in name/detail).
 *   Every global eclipse (SearchGlobalSolarEclipse) without such a local one within ±1 day is
 *   included with visible: false and "not visible here". time = local maximum (local) or
 *   greatest eclipse (global); alt/az = the Sun's position at that time.
 */
import * as Astronomy from "astronomy-engine";
import { toAeObserver } from "../astro/bodies";
import type { Observer } from "../astro/types";
import { bodyAltAz, DAY_MS, eventId, NOT_VISIBLE } from "./geom";
import type { SkyEvent } from "./types";

const LUNAR_NAME: Record<Astronomy.EclipseKind, { ja: string; en: string }> = {
  [Astronomy.EclipseKind.Penumbral]: { ja: "半影月食", en: "Penumbral lunar eclipse" },
  [Astronomy.EclipseKind.Partial]: { ja: "部分月食", en: "Partial lunar eclipse" },
  [Astronomy.EclipseKind.Total]: { ja: "皆既月食", en: "Total lunar eclipse" },
  [Astronomy.EclipseKind.Annular]: { ja: "月食", en: "Lunar eclipse" },
};

const SOLAR_NAME: Record<Astronomy.EclipseKind, { ja: string; en: string }> = {
  [Astronomy.EclipseKind.Partial]: { ja: "部分日食", en: "Partial solar eclipse" },
  [Astronomy.EclipseKind.Annular]: { ja: "金環日食", en: "Annular solar eclipse" },
  [Astronomy.EclipseKind.Total]: { ja: "皆既日食", en: "Total solar eclipse" },
  [Astronomy.EclipseKind.Penumbral]: { ja: "日食", en: "Solar eclipse" },
};

export function findLunarEclipses(observer: Observer, startMs: number, endMs: number): SkyEvent[] {
  const obs = toAeObserver(observer);
  const out: SkyEvent[] = [];
  let e = Astronomy.SearchLunarEclipse(new Date(startMs));
  while (e.peak.date.getTime() < endMs) {
    const peakMs = e.peak.date.getTime();
    const pos = bodyAltAz(Astronomy.Body.Moon, e.peak, obs);
    const visible = pos.alt > 0;
    const umbral = e.kind !== Astronomy.EclipseKind.Penumbral;
    out.push({
      id: eventId("lunar-eclipse", e.kind, peakMs),
      kind: "lunar-eclipse",
      time: e.peak.date.toISOString(),
      start: new Date(peakMs - e.sd_penum * 60_000).toISOString(),
      end: new Date(peakMs + e.sd_penum * 60_000).toISOString(),
      name: LUNAR_NAME[e.kind],
      detail: visible
        ? umbral
          ? {
              ja: `食の面積比 ${Math.round(e.obscuration * 100)}% · 月の高度 ${Math.round(pos.alt)}°`,
              en: `${Math.round(e.obscuration * 100)}% obscured · Moon alt ${Math.round(pos.alt)}°`,
            }
          : { ja: `月の高度 ${Math.round(pos.alt)}°`, en: `Moon alt ${Math.round(pos.alt)}°` }
        : NOT_VISIBLE,
      visible,
      alt: pos.alt,
      az: pos.az,
    });
    e = Astronomy.NextLunarEclipse(e.peak);
  }
  return out;
}

export function findSolarEclipses(observer: Observer, startMs: number, endMs: number): SkyEvent[] {
  const obs = toAeObserver(observer);
  const out: SkyEvent[] = [];
  const localPeaks: number[] = [];

  let l = Astronomy.SearchLocalSolarEclipse(new Date(startMs), obs);
  while (l.peak.time.date.getTime() < endMs) {
    const peakMs = l.peak.time.date.getTime();
    if (l.peak.altitude > 0 && l.obscuration > 0) {
      localPeaks.push(peakMs);
      const pos = bodyAltAz(Astronomy.Body.Sun, l.peak.time, obs);
      const pct = Math.max(1, Math.round(l.obscuration * 100));
      out.push({
        id: eventId("solar-eclipse", `local-${l.kind}`, peakMs),
        kind: "solar-eclipse",
        time: l.peak.time.date.toISOString(),
        start: l.partial_begin.time.date.toISOString(),
        end: l.partial_end.time.date.toISOString(),
        name: SOLAR_NAME[l.kind],
        detail: {
          ja: `食の面積比 ${pct}% · 太陽の高度 ${Math.round(l.peak.altitude)}°`,
          en: `${pct}% obscured · Sun alt ${Math.round(l.peak.altitude)}°`,
        },
        visible: true,
        alt: pos.alt,
        az: pos.az,
      });
    }
    l = Astronomy.NextLocalSolarEclipse(l.peak.time, obs);
  }

  let g = Astronomy.SearchGlobalSolarEclipse(new Date(startMs));
  while (g.peak.date.getTime() < endMs) {
    const peakMs = g.peak.date.getTime();
    if (!localPeaks.some((t) => Math.abs(t - peakMs) < DAY_MS)) {
      const pos = bodyAltAz(Astronomy.Body.Sun, g.peak, obs);
      out.push({
        id: eventId("solar-eclipse", g.kind, peakMs),
        kind: "solar-eclipse",
        time: g.peak.date.toISOString(),
        name: SOLAR_NAME[g.kind],
        detail: NOT_VISIBLE,
        visible: false,
        alt: pos.alt,
        az: pos.az,
      });
    }
    g = Astronomy.NextGlobalSolarEclipse(g.peak);
  }
  return out;
}
