/**
 * Visible ISS / Tiangong passes (SPEC §5.8), the "pass finder loop around satellite.js"
 * (SPEC §9). Propagation, look angles, shadow and magnitude come from astro/satellites.ts.
 *
 * Method, per satellite, for [start, start + 10 d):
 *   1. Coarse scan every 30 s (an ISS pass above 20° lasts ≥ ~4 min) for samples above the
 *      horizon; group consecutive samples into passes.
 *   2. Max altitude: 1-s steps over ±30 s around the highest coarse sample.
 *   3. Rise/set: 1-s bisection of the altitude-0 crossings between coarse samples.
 *   4. If the satellite is in Earth's shadow at max (passes that enter/leave shadow mid-sky),
 *      scan the pass every 5 s for the highest SUNLIT moment, refined to 1 s.
 *   Included ⇔ that visible max ≥ 20°, Sun ≤ −6° for the observer then.
 *   time = highest visible moment; start/end = rise/set; alt/az = the satellite then.
 *   Checked 2026-12-01 against Heavens-Above (Tokyo, CelesTrak elements of 11-30): highest
 *   points agree within 1 s for ISS 12-01/12-03/12-10 and CSS 12-01/12-02.
 */
import * as Astronomy from "astronomy-engine";
import type { SatsResponse } from "../../lib/feeds/types";
import { toAeObserver } from "../astro/bodies";
import { observeSat, obsInstant, type SatInfo, satInfoFromOmm } from "../astro/satellites";
import { compassPoint } from "../astro/summary";
import type { Observer } from "../astro/types";
import { bisect, DARK_SUN_ALT, DAY_MS, eventId, fmtMag, sunAlt } from "./geom";
import type { SkyEvent } from "./types";

export const PASS_DAYS = 10;
export const MIN_MAX_ALT = 20;
const COARSE_MS = 30_000;
const FINE_MS = 1000;

const SAT_NAMES: Record<number, { ja: string; en: string }> = {
  25544: { ja: "ISS", en: "ISS" },
  48274: { ja: "Tiangong (CSS)", en: "Tiangong (CSS)" },
};
/** HUD labels (the event kind is an icon there). */
const SAT_SHORT: Record<number, { ja: string; en: string }> = {
  25544: { ja: "ISS", en: "ISS" },
  48274: { ja: "天宮", en: "Tiangong" },
};

export function findSatPasses(
  sats: SatsResponse,
  observer: Observer,
  startMs: number,
  endMs: number,
): SkyEvent[] {
  const stop = Math.min(endMs, startMs + PASS_DAYS * DAY_MS);
  const infos: SatInfo[] = [];
  for (const o of sats.sats) {
    if (!(o.NORAD_CAT_ID in SAT_NAMES)) continue;
    const s = satInfoFromOmm(o);
    if (s) infos.push(s);
  }
  if (!infos.length) return [];
  const aeObs = toAeObserver(observer);
  const alt = (s: SatInfo, ms: number) =>
    observeSat(s, obsInstant(new Date(ms), observer), -90)?.alt ?? -90;

  // Coarse scan shares one ObsInstant (Sun, GMST) per step across satellites.
  const n = Math.ceil((stop - startMs) / COARSE_MS) + 1;
  const coarse = infos.map(() => new Float32Array(n));
  for (let i = 0; i < n; i++) {
    const inst = obsInstant(new Date(startMs + i * COARSE_MS), observer);
    for (let k = 0; k < infos.length; k++) {
      // Fast path: below −1° nothing else is computed.
      coarse[k][i] = observeSat(infos[k], inst, -1)?.alt ?? -90;
    }
  }

  const out: SkyEvent[] = [];
  infos.forEach((s, k) => {
    const c = coarse[k];
    let i = 0;
    while (i < n) {
      if (c[i] <= 0) {
        i++;
        continue;
      }
      const first = i;
      let top = i;
      while (i < n && c[i] > 0) {
        if (c[i] > c[top]) top = i;
        i++;
      }
      const last = i - 1;
      if (c[top] < MIN_MAX_ALT - 3) continue; // coarse max can't be > ~1° low; 3° margin
      // Fine max: 1-s steps around the best coarse sample.
      const t0 = startMs + top * COARSE_MS;
      let maxMs = t0;
      let maxAlt = Number.NEGATIVE_INFINITY;
      for (let ms = t0 - COARSE_MS; ms <= t0 + COARSE_MS; ms += FINE_MS) {
        const a = alt(s, ms);
        if (a > maxAlt) {
          maxAlt = a;
          maxMs = ms;
        }
      }
      if (maxAlt < MIN_MAX_ALT) continue;
      let atMax = observeSat(s, obsInstant(new Date(maxMs), observer));
      if (!atMax?.sunlit) {
        // Highest sunlit moment of the pass (5-s scan, then 1-s refine).
        const lit = (ms: number) => {
          const o = observeSat(s, obsInstant(new Date(ms), observer));
          return o?.sunlit ? o.alt : Number.NEGATIVE_INFINITY;
        };
        const a0 = startMs + first * COARSE_MS;
        const a1 = startMs + last * COARSE_MS;
        let best = Number.NEGATIVE_INFINITY;
        let bestMs = a0;
        for (let ms = a0; ms <= a1; ms += 5000) {
          const a = lit(ms);
          if (a > best) {
            best = a;
            bestMs = ms;
          }
        }
        if (best < MIN_MAX_ALT) continue;
        for (let ms = bestMs - 5000; ms <= bestMs + 5000; ms += FINE_MS) {
          const a = lit(ms);
          if (a > best) {
            best = a;
            bestMs = ms;
          }
        }
        maxMs = bestMs;
        maxAlt = best;
        atMax = observeSat(s, obsInstant(new Date(maxMs), observer));
        if (!atMax?.sunlit) continue;
      }
      if (sunAlt(Astronomy.MakeTime(new Date(maxMs)), aeObs) > DARK_SUN_ALT) continue;
      const f = (ms: number) => alt(s, ms);
      const riseMs =
        first > 0
          ? bisect(f, startMs + (first - 1) * COARSE_MS, startMs + first * COARSE_MS, FINE_MS)
          : startMs;
      const setMs =
        last < n - 1
          ? bisect(f, startMs + last * COARSE_MS, startMs + (last + 1) * COARSE_MS, FINE_MS)
          : stop;
      const rise = observeSat(s, obsInstant(new Date(riseMs), observer));
      const set = observeSat(s, obsInstant(new Date(setMs), observer));
      const from = compassPoint(rise?.az ?? 0);
      const to = compassPoint(set?.az ?? 0);
      const name = SAT_NAMES[s.norad];
      const maxA = Math.round(maxAlt);
      const mins = Math.max(1, Math.round((setMs - riseMs) / 60_000));
      const mag = Number.isFinite(atMax.mag) ? atMax.mag : undefined;
      const magJa = mag === undefined ? "" : ` · ${fmtMag(mag)}等`;
      const magEn = mag === undefined ? "" : ` · mag ${fmtMag(mag)}`;
      out.push({
        id: eventId("sat-pass", String(s.norad), maxMs),
        kind: "sat-pass",
        time: new Date(maxMs).toISOString(),
        start: new Date(Math.round(riseMs / 1000) * 1000).toISOString(),
        end: new Date(Math.round(setMs / 1000) * 1000).toISOString(),
        name: {
          ja: `${name.ja} 通過 (最大高度 ${maxA}°)`,
          en: `${name.en} pass (max alt ${maxA}°)`,
        },
        short: SAT_SHORT[s.norad] ?? name,
        detail: {
          ja: `${from.ja}から${to.ja}へ · ${mins}分${magJa}`,
          en: `${from.en} → ${to.en} · ${mins} min${magEn}`,
        },
        visible: true,
        alt: maxAlt,
        az: atMax.az,
        mag,
      });
    }
  });
  return out;
}
