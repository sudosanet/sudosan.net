/**
 * SGP4 propagation worker (SPEC §5.4 Satellites): satellite.js off the main thread.
 * The main thread asks for one sample per integer sim second; the GPU interpolates.
 * Output per satellite: horizontal world unit vector (x, y, z) + estimated magnitude
 * (99 = not drawable: below the horizon, in Earth's shadow, or not naked-eye class).
 */
import { expose, transfer } from "comlink";
import { observeSat, obsInstant, type SatInfo, satInfoFromOmm } from "../astro/satellites";
import { mergeSatGroups, type Omm, type SatGroup, type SatsBundle } from "../data/feeds";

const RAD = Math.PI / 180;
export const HIDDEN_MAG = 99;

let sats: SatInfo[] = [];

const api = {
  /**
   * Fetch `/api/sats.json` here (not on the main thread: the Starlink payload is ~5 MB of
   * JSON) and build satrecs. Returns NORAD ids in buffer order; empty on any failure.
   */
  async load(url: string): Promise<{ norad: number[]; group: SatGroup[] }> {
    try {
      const res = await fetch(url);
      if (!res.ok) return api.init([]);
      const bundle = (await res.json()) as SatsBundle;
      return api.init(mergeSatGroups(bundle.records ?? []).sats);
    } catch {
      return api.init([]);
    }
  },
  /** Build satrecs. Returns the NORAD ids in buffer order (invalid elements are dropped). */
  init(omm: (Omm & { group: SatGroup })[]): { norad: number[]; group: SatGroup[] } {
    sats = [];
    for (const o of omm) {
      const s = satInfoFromOmm(o);
      if (s) sats.push(s);
    }
    return { norad: sats.map((s) => s.norad), group: sats.map((s) => s.group) };
  },
  /**
   * Sample all satellites at `timeMs` for the observer. Groups in `hide` are skipped
   * (tier: no Starlink in background on `low`).
   */
  sample(timeMs: number, lat: number, lon: number, hide: SatGroup[] = []): Float32Array {
    const out = new Float32Array(sats.length * 4);
    const t = obsInstant(new Date(timeMs), { lat, lon, elevation: 0 });
    const hidden = new Set(hide);
    for (let i = 0; i < sats.length; i++) {
      const s = sats[i];
      out[i * 4 + 3] = HIDDEN_MAG;
      out[i * 4 + 1] = -1;
      if (hidden.has(s.group) || !Number.isFinite(s.stdMag)) continue;
      const o = observeSat(s, t, -1);
      if (!o?.sunlit || !Number.isFinite(o.mag)) continue;
      const a = o.alt * RAD;
      const z = o.az * RAD;
      out[i * 4] = Math.cos(a) * Math.sin(z);
      out[i * 4 + 1] = Math.sin(a);
      out[i * 4 + 2] = -Math.cos(a) * Math.cos(z);
      out[i * 4 + 3] = o.mag;
    }
    return transfer(out, [out.buffer]);
  },
};

export type Sgp4Api = typeof api;
expose(api);
