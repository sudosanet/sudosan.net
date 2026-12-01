/**
 * Comets at their brightest (SPEC §5.8): included ⇔ the estimated total magnitude
 * (astro/comets.ts two-body + MPC H/K) sampled daily over the window reaches ≤ 8.
 *
 * time: on the brightest day, the best dark moment — [day − 12 h, day + 12 h] in 20-min steps,
 *   Sun ≤ −12°, the comet's highest altitude. visible ⇔ that altitude ≥ 10°.
 *   Otherwise (never up in darkness) time = the brightest daily sample, visible: false.
 * alt/az: the comet at `time`; mag: the estimate at `time`.
 */
import * as Astronomy from "astronomy-engine";
import type { CometsResponse } from "../../lib/feeds/types";
import { toAeObserver } from "../astro/bodies";
import { cometState } from "../astro/comets";
import type { Observer } from "../astro/types";
import { DAY_MS, DEEP_DARK_SUN_ALT, eventId, fmtMag, HOUR_MS, NOT_VISIBLE, sunAlt } from "./geom";
import type { SkyEvent } from "./types";

export const MAX_COMET_MAG = 8;
const MIN_ALT = 10;
const STEP_MS = 20 * 60_000;

export function findComets(
  comets: CometsResponse,
  observer: Observer,
  startMs: number,
  endMs: number,
): SkyEvent[] {
  const days = Math.max(1, Math.ceil((endMs - startMs) / DAY_MS));
  const earth: Astronomy.Vector[] = [];
  for (let d = 0; d < days; d++) {
    earth.push(Astronomy.HelioVector(Astronomy.Body.Earth, new Date(startMs + d * DAY_MS)));
  }
  const aeObs = toAeObserver(observer);
  const out: SkyEvent[] = [];
  for (const c of comets.comets) {
    let bestDay = -1;
    let bestMag = Number.POSITIVE_INFINITY;
    for (let d = 0; d < days; d++) {
      const m = cometState(c, new Date(startMs + d * DAY_MS), undefined, earth[d]).mag;
      if (m < bestMag) {
        bestMag = m;
        bestDay = d;
      }
    }
    if (!(bestMag <= MAX_COMET_MAG)) continue;
    const dayMs = startMs + bestDay * DAY_MS;
    let best: { ms: number; alt: number; az: number; mag: number } | null = null;
    for (let ms = dayMs - 12 * HOUR_MS; ms <= dayMs + 12 * HOUR_MS; ms += STEP_MS) {
      if (ms < startMs || ms >= endMs) continue;
      if (sunAlt(Astronomy.MakeTime(new Date(ms)), aeObs) > DEEP_DARK_SUN_ALT) continue;
      const s = cometState(c, new Date(ms), observer);
      if (s.alt !== undefined && s.az !== undefined && (!best || s.alt > best.alt)) {
        best = { ms, alt: s.alt, az: s.az, mag: s.mag };
      }
    }
    const visible = !!best && best.alt >= MIN_ALT;
    const at =
      visible && best
        ? best
        : (() => {
            const s = cometState(c, new Date(dayMs), observer);
            return { ms: dayMs, alt: s.alt ?? 0, az: s.az ?? 0, mag: s.mag };
          })();
    const m = fmtMag(at.mag);
    out.push({
      id: eventId("comet", c.designation.replace(/\s+/g, "_"), dayMs),
      kind: "comet",
      time: new Date(at.ms).toISOString(),
      name: { ja: `${c.name} 最も明るい頃`, en: `${c.name} at its brightest` },
      short: { ja: c.name, en: c.name },
      detail: visible
        ? {
            ja: `推定 ${m}等 · 高度 ${Math.round(at.alt)}°`,
            en: `est. mag ${m} · alt ${Math.round(at.alt)}°`,
          }
        : { ja: `推定 ${m}等 · ${NOT_VISIBLE.ja}`, en: `est. mag ${m} · ${NOT_VISIBLE.en}` },
      visible,
      alt: at.alt,
      az: at.az,
      mag: at.mag,
    });
  }
  return out;
}
