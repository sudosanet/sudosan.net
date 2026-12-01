/**
 * SGP4 propagation worker (SPEC §5.4 Satellites): satellite.js off the main thread.
 * The main thread asks for one sample per integer sim second; the GPU interpolates.
 * Output per satellite: horizontal world unit vector (x, y, z) + estimated magnitude
 * (99 = not drawable: below the horizon, in Earth's shadow, or not naked-eye class).
 * Explore mode (SPEC §5.6) also uses it for GEO/QZSS markers and the satellite info panel.
 */
import { expose, transfer } from "comlink";
import { mergeSatGroups, type Omm, type SatGroup, type SatsBundle } from "../../lib/feeds/types";
import { DEG, RAD } from "../astro/coords";
import {
  belowHorizonHoldMs,
  type ObsInstant,
  observeSat,
  obsInstant,
  type SatInfo,
  satInfoFromOmm,
} from "../astro/satellites";

export const HIDDEN_MAG = 99;
/**
 * Above the horizon but in Earth's shadow: direction is written, magnitude = SHADOW_MAG +
 * intrinsic (standard) magnitude. Far beyond any limit, so the sprite never draws it; the tag
 * overlay may still track a few of them on a quiet night (sat-settings.ts pickTagged).
 */
export const SHADOW_MAG = 60;

let sats: SatInfo[] = [];
let markers: SatInfo[] = [];
/**
 * Per satellite: sim-time window (ms) in which it provably stays below the −1° cut
 * (belowHorizonHoldMs), so sample() skips propagating it — same output, ≈ 96 % less SGP4 work.
 * Reset when the catalogue or the observer changes.
 */
let holdFrom = new Float64Array(0);
let holdUntil = new Float64Array(0);
let holdObs = "";
const resetHolds = () => {
  holdFrom = new Float64Array(sats.length);
  holdUntil = new Float64Array(sats.length);
};

export interface SatIndex {
  norad: number[];
  group: SatGroup[];
  name: string[];
}

export interface MarkerSample {
  norad: number;
  name: string;
  group: SatGroup;
  alt: number;
  az: number;
}

export interface SatDescription {
  norad: number;
  name: string;
  group: SatGroup;
  alt: number;
  az: number;
  heightKm: number;
  rangeKm: number;
  sunlit: boolean;
  mag: number | null;
  /** Next visible pass (max alt ≥ 10°, sunlit, observer Sun ≤ −6°) within 3 days. */
  nextPass: { time: number; maxAlt: number } | null;
}

async function fetchBundle(url: string): Promise<(Omm & { group: SatGroup })[]> {
  const res = await fetch(url);
  if (!res.ok) return [];
  const bundle = (await res.json()) as SatsBundle;
  return mergeSatGroups(bundle.records ?? []).sats;
}

function build(omm: (Omm & { group: SatGroup })[]): SatInfo[] {
  const out: SatInfo[] = [];
  for (const o of omm) {
    const s = satInfoFromOmm(o);
    if (s) out.push(s);
  }
  return out;
}

const indexOf = (list: SatInfo[]): SatIndex => ({
  norad: list.map((s) => s.norad),
  group: list.map((s) => s.group),
  name: list.map((s) => s.name),
});

/** Sun altitude (deg) for the observer, from satellite.js' Sun vector (good to ~0.1°). */
function sunAltDeg(t: ObsInstant): number {
  const AU = 149_597_870.7;
  const sx = t.sunEciAu.x * AU - t.obsEci.x;
  const sy = t.sunEciAu.y * AU - t.obsEci.y;
  const sz = t.sunEciAu.z * AU - t.obsEci.z;
  // Local "up" ≈ geodetic normal: (cos φ cos(θ), cos φ sin(θ), sin φ) with θ = GMST + λ.
  const th = t.gmst + t.geo.longitude;
  const ux = Math.cos(t.geo.latitude) * Math.cos(th);
  const uy = Math.cos(t.geo.latitude) * Math.sin(th);
  const uz = Math.sin(t.geo.latitude);
  return Math.asin((sx * ux + sy * uy + sz * uz) / Math.hypot(sx, sy, sz)) * RAD;
}

const api = {
  /**
   * Fetch `/api/sats.json` here (not on the main thread: the Starlink payload is ~5 MB of
   * JSON) and build satrecs. Returns ids/names in buffer order; empty on any failure.
   */
  async load(url: string): Promise<SatIndex> {
    try {
      sats = build(await fetchBundle(url));
    } catch {
      sats = [];
    }
    resetHolds();
    return indexOf(sats);
  },
  /** Load GEO/QZSS (explore-mode markers; not naked-eye, drawn regardless of sunlight). */
  async loadMarkers(url: string): Promise<number> {
    try {
      markers = build(await fetchBundle(url));
    } catch {
      markers = [];
    }
    return markers.length;
  },
  init(omm: (Omm & { group: SatGroup })[]): SatIndex {
    sats = build(omm);
    resetHolds();
    return indexOf(sats);
  },
  /**
   * Sample all satellites at `timeMs` for the observer. Groups in `hide` are skipped
   * (tier: no Starlink in background on `low`).
   */
  sample(timeMs: number, lat: number, lon: number, hide: SatGroup[] = []): Float32Array {
    const out = new Float32Array(sats.length * 4);
    const t = obsInstant(new Date(timeMs), { lat, lon, elevation: 0 });
    const hidden = new Set(hide);
    const obsKey = `${lat},${lon}`;
    if (obsKey !== holdObs || holdFrom.length !== sats.length) {
      holdObs = obsKey;
      resetHolds();
    }
    for (let i = 0; i < sats.length; i++) {
      const s = sats[i];
      out[i * 4 + 3] = HIDDEN_MAG;
      out[i * 4 + 1] = -1;
      if (hidden.has(s.group) || !Number.isFinite(s.stdMag)) continue;
      // Still below the horizon for certain: it would be written as hidden below anyway.
      if (timeMs >= holdFrom[i] && timeMs <= holdUntil[i]) continue;
      const o = observeSat(s, t, -1);
      if (!o) continue;
      const hold = belowHorizonHoldMs(s, o.alt, o.rangeKm);
      if (hold > 0) {
        holdFrom[i] = timeMs - hold;
        holdUntil[i] = timeMs + hold;
      }
      const lit = o.sunlit && Number.isFinite(o.mag);
      if (!lit && o.alt <= 0) continue;
      // altAzToWorld, inlined: no allocation per satellite per sample.
      const a = o.alt * DEG;
      const z = o.az * DEG;
      out[i * 4] = Math.cos(a) * Math.sin(z);
      out[i * 4 + 1] = Math.sin(a);
      out[i * 4 + 2] = -Math.cos(a) * Math.cos(z);
      out[i * 4 + 3] = lit ? o.mag : SHADOW_MAG + Math.min(20, Math.max(-5, s.stdMag));
    }
    return transfer(out, [out.buffer]);
  },
  sampleMarkers(timeMs: number, lat: number, lon: number): MarkerSample[] {
    const t = obsInstant(new Date(timeMs), { lat, lon, elevation: 0 });
    const out: MarkerSample[] = [];
    for (const s of markers) {
      const o = observeSat(s, t);
      if (o && o.alt > -2)
        out.push({ norad: s.norad, name: s.name, group: s.group, alt: o.alt, az: o.az });
    }
    return out;
  },
  describe(norad: number, timeMs: number, lat: number, lon: number): SatDescription | null {
    const s = sats.find((x) => x.norad === norad) ?? markers.find((x) => x.norad === norad);
    if (!s) return null;
    const obs = { lat, lon, elevation: 0 };
    const o = observeSat(s, obsInstant(new Date(timeMs), obs));
    if (!o) return null;
    let nextPass: SatDescription["nextPass"] = null;
    if (Number.isFinite(s.stdMag)) {
      // 30-s scan over 3 days; best visible sample per pass, first pass ≥ 10°.
      let best: { time: number; maxAlt: number } | null = null;
      for (let ms = timeMs; ms < timeMs + 3 * 86_400_000; ms += 30_000) {
        const t = obsInstant(new Date(ms), obs);
        const p = observeSat(s, t, 0);
        if (p && p.alt >= 0 && p.sunlit && sunAltDeg(t) <= -6) {
          if (!best || p.alt > best.maxAlt) best = { time: ms, maxAlt: p.alt };
        } else if (best) {
          if (best.maxAlt >= 10) break;
          best = null;
        }
      }
      nextPass = best && best.maxAlt >= 10 ? best : null;
    }
    return {
      norad: s.norad,
      name: s.name,
      group: s.group,
      alt: o.alt,
      az: o.az,
      heightKm: o.heightKm,
      rangeKm: o.rangeKm,
      sunlit: o.sunlit,
      mag: Number.isFinite(o.mag) ? o.mag : null,
      nextPass,
    };
  },
};

export type Sgp4Api = typeof api;
expose(api);
