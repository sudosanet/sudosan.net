/**
 * Meteor-shower maxima (SPEC §5.8): every `peaks[]` entry inside the window with ZHR ≥ 10.
 *
 * Visibility heuristic ("radiant altitude during the peak night darkness"):
 *   Sample [peak − 18 h, peak + 18 h] every 15 min. A sample counts only when the Sun is
 *   ≤ −12° (nautical night; fainter meteors need a dark sky). Each dark sample is scored
 *   sin(radiant alt) · 2^(−|t − peak| / 12 h) — the observed rate scales with sin(alt), and
 *   activity falls off away from the maximum (IMO profiles have FWHM of ~1 day for the major
 *   showers). The best sample is the viewing moment.
 *   visible ⇔ that moment has radiant altitude ≥ 20°.
 *   time    = that best dark moment when visible (jumping to a daytime peak would show a blue
 *             sky); otherwise the catalogued peak. `id` always uses the catalogued peak.
 *   alt/az  = radiant at `time` (radiant drift applied from the catalogued peak).
 */
import * as Astronomy from "astronomy-engine";
import { toAeObserver } from "../astro/bodies";
import type { Observer } from "../astro/types";
import {
  DAY_MS,
  DEEP_DARK_SUN_ALT,
  eqjToAltAz,
  eventId,
  HOUR_MS,
  NOT_VISIBLE,
  radecToVec,
  sunAlt,
} from "./geom";
import type { MeteorShowersFile, SkyEvent } from "./types";

export const MIN_ZHR = 10;
export const MIN_RADIANT_ALT = 20;
const HALF_WINDOW_MS = 18 * HOUR_MS;
const STEP_MS = 15 * 60_000;
const HALF_LIFE_MS = 12 * HOUR_MS;

export function findMeteorShowers(
  file: MeteorShowersFile,
  observer: Observer,
  startMs: number,
  endMs: number,
): SkyEvent[] {
  const obs = toAeObserver(observer);
  const out: SkyEvent[] = [];
  for (const s of file.showers) {
    if (s.zhr < MIN_ZHR) continue;
    for (const p of s.peaks) {
      const peakMs = Date.parse(p.date);
      if (!(peakMs >= startMs && peakMs < endMs)) continue;
      const radiantAt = (ms: number) => {
        const days = (ms - peakMs) / DAY_MS;
        return radecToVec(
          s.radiant.ra + (s.drift?.ra ?? 0) * days,
          s.radiant.dec + (s.drift?.dec ?? 0) * days,
        );
      };
      let best: { ms: number; alt: number; az: number; score: number } | null = null;
      for (let ms = peakMs - HALF_WINDOW_MS; ms <= peakMs + HALF_WINDOW_MS; ms += STEP_MS) {
        const t = Astronomy.MakeTime(new Date(ms));
        if (sunAlt(t, obs) > DEEP_DARK_SUN_ALT) continue;
        const h = eqjToAltAz(radiantAt(ms), t, obs);
        if (h.alt <= 0) continue;
        const score =
          Math.sin((h.alt * Math.PI) / 180) * 2 ** (-Math.abs(ms - peakMs) / HALF_LIFE_MS);
        if (!best || score > best.score) best = { ms, ...h, score };
      }
      const visible = !!best && best.alt >= MIN_RADIANT_ALT;
      const timeMs = visible && best ? best.ms : peakMs;
      const pos =
        visible && best
          ? best
          : eqjToAltAz(radiantAt(peakMs), Astronomy.MakeTime(new Date(peakMs)), obs);
      out.push({
        id: eventId("meteor", s.code, peakMs),
        kind: "meteor",
        time: new Date(timeMs).toISOString(),
        name: { ja: `${s.name.ja} 極大`, en: `${s.name.en} peak` },
        short: s.name,
        detail: visible
          ? {
              ja: `ZHR ${s.zhr} · 放射点高度 ${Math.round(pos.alt)}°`,
              en: `ZHR ${s.zhr} · radiant alt ${Math.round(pos.alt)}°`,
            }
          : { ja: `ZHR ${s.zhr} · ${NOT_VISIBLE.ja}`, en: `ZHR ${s.zhr} · ${NOT_VISIBLE.en}` },
        visible,
        alt: pos.alt,
        az: pos.az,
      });
    }
  }
  return out;
}
