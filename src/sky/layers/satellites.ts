/**
 * Satellites (SPEC §5.4): one instanced sprite with the shared point-source PSF material.
 * Positions come from workers/sgp4.worker.ts at integer sim seconds; the vertex stage
 * interpolates between the samples bracketing the current sim time, so motion is smooth at
 * any frame rate. Brightness = estimated magnitude while sunlit, otherwise not drawn
 * (the worker marks those with magnitude 99). Background mode shows naked-eye classes
 * only: stations, visual, Starlink (tier-gated). Explore mode adds GEO/QZSS markers (positions
 * from the worker, drawn as DOM markers by explore/), labels and picking.
 */
import { type Remote, wrap } from "comlink";
import {
  float,
  instancedDynamicBufferAttribute,
  log2,
  max,
  mix,
  normalize,
  select,
  uniform,
  vec3,
} from "three/tsl";
import type { Node } from "three/webgpu";
import { DynamicDrawUsage, Group, InstancedBufferAttribute, Sprite } from "three/webgpu";
import type { SatGroup } from "../../lib/feeds/types";
import type { SkyFrame } from "../astro/types";
import { satsUrl } from "../feeds";
import { withWorker } from "../workers/guard";
import type { MarkerSample, SatDescription, SatIndex, Sgp4Api } from "../workers/sgp4.worker";
import { angleBetween } from "./pick-util";
import { createPointSourceMaterial, createPointUniforms, updatePointUniforms } from "./psf";
import type { FrameContext, Layer, PickHit, SkyMode } from "./types";
import { SKY_RADIUS } from "./types";

type V4 = Node<"vec4">;

/** Groups drawn in background mode. */
export const BACKGROUND_GROUPS: readonly SatGroup[] = ["stations", "visual", "starlink"];
const HIDDEN = 99;
/** Mirrors SHADOW_MAG in sgp4.worker.ts. */
const SHADOW = 60;
/** Codes at or above this (shadow-coded or hidden) are not drawn. */
const UNLIT = SHADOW - 6;
/** −2.5·log10(w) = FADE_K·log2(w): magnitude offset for a flux weight w. */
const FADE_K = -2.5 / Math.log2(10);
/** Faintest flux weight of the fade (5 mag down: gone below any limit). */
const FADE_MIN = 0.01;

/**
 * Magnitude for a satellite drawn at one sample and not at the other (rising out of Earth's
 * shadow or over the horizon, or leaving): the drawn sample's magnitude with its flux ramped
 * linearly across the second, so it fades rather than popping in or out.
 */
export function fadeMag(mag: number, weight: number): number {
  return mag + FADE_K * Math.log2(Math.max(weight, FADE_MIN));
}
/** How many integer seconds ahead of the sim clock to keep requested. */
const LOOKAHEAD = 2;
/**
 * Max sample() calls queued in the worker. The worker runs them in order, so when the clock
 * jumps (scrubbing, explore time controls) further requests would only build a backlog of
 * seconds that are already in the past by the time they are computed.
 */
const MAX_IN_FLIGHT = LOOKAHEAD + 1;
/** Catalogue download + satrec build (Starlink is ~5 MB); a dead worker never answers. */
const LOAD_TIMEOUT_MS = 60_000;

export interface SatelliteSource {
  /** `/api/sats.json?groups=…` — fetched and parsed inside the worker. */
  url: string;
  /** Current observer (read every request). */
  observer(): { lat: number; lon: number };
}

export interface SatLabel {
  norad: number;
  name: string;
  group: SatGroup;
  /** In Earth's shadow (not drawn); `mag` is then the intrinsic standard magnitude. */
  inShadow?: boolean;
  dir: [number, number, number];
  mag: number;
}

export interface SatellitesLayer extends Layer {
  /**
   * Every currently drawn (sunlit, bright enough) satellite, Starlink included. The array and
   * its objects are reused: valid until the next call.
   */
  labels(): SatLabel[];
  /** Latest GEO/QZSS marker positions (explore mode only). */
  markers(): MarkerSample[];
  describe(norad: number, timeMs: number): Promise<SatDescription | null>;
  /** Current interpolated direction of a drawn satellite (null if hidden/unknown). */
  dirOf(norad: number): [number, number, number] | null;
}

/** Explore-only marker groups (SPEC §1: Himawari + QZSS only in explore mode). */
const MARKER_GROUPS: readonly SatGroup[] = ["geo", "gnss"];

export function createSatellites(src: SatelliteSource): SatellitesLayer {
  const group = new Group();
  group.name = "satellites";
  let api: Remote<Sgp4Api> | null = null;
  let worker: Worker | null = null;
  let n = 0;
  let a0: Float32Array | null = null;
  let a1: Float32Array | null = null;
  let attr0: InstancedBufferAttribute | null = null;
  let attr1: InstancedBufferAttribute | null = null;
  const pu = createPointUniforms();
  const uAlpha = uniform(0);
  let sprite: Sprite | null = null;
  let disposed = false;

  /** sec → sample (or pending). Kept tiny: only the bracket + lookahead. */
  const samples = new Map<number, Float32Array | "pending">();
  let inFlight = 0;
  let shownSec = Number.NaN;
  let hideKey = "";
  let obsKey = "";
  let index: SatIndex = { norad: [], group: [], name: [] };
  let mode: SkyMode = "background";
  let markersLoaded: Promise<number> | null = null;
  let markerList: MarkerSample[] = [];
  let markerSec = Number.NaN;
  let lim = 6.5;
  let alpha = 0;

  /**
   * CPU copy of the vertex-stage interpolation for satellite i into `out` (false if hidden).
   * Allocation-free: labels() calls it for thousands of satellites every frame.
   */
  const currentInto = (i: number, out: { dir: [number, number, number]; mag: number }): boolean => {
    if (!a0 || !a1) return false;
    const m0 = a0[i * 4 + 3];
    const m1 = a1[i * 4 + 3];
    const g0 = m0 >= HIDDEN - 1;
    const g1 = m1 >= HIDDEN - 1;
    if (g0 && g1) return false;
    const p = g0 ? a1 : a0;
    const q = g1 ? a0 : a1;
    const x = p[i * 4] + (q[i * 4] - p[i * 4]) * alpha;
    const y = p[i * 4 + 1] + (q[i * 4 + 1] - p[i * 4 + 1]) * alpha;
    const z = p[i * 4 + 2] + (q[i * 4 + 2] - p[i * 4 + 2]) * alpha;
    const l = Math.hypot(x, y, z) || 1;
    out.dir[0] = x / l;
    out.dir[1] = y / l;
    out.dir[2] = z / l;
    const u0 = m0 > UNLIT;
    const u1 = m1 > UNLIT;
    if (g0 || g1) {
      // Over the horizon (or out of the naked-eye set): fade like the sprite does.
      out.mag = g0 ? fadeMag(m1, alpha) : fadeMag(m0, 1 - alpha);
    } else if (u0 !== u1) {
      // Lit ↔ Earth's shadow: switch at mid-second (a mix of the two codes means nothing).
      out.mag = alpha < 0.5 ? m0 : m1;
    } else out.mag = m0 + (m1 - m0) * alpha;
    return true;
  };
  /** Allocating variant for one-off queries (pick, dirOf). */
  const current = (i: number): { dir: [number, number, number]; mag: number } | null => {
    const out = { dir: [0, 0, 0] as [number, number, number], mag: 0 };
    return currentInto(i, out) ? out : null;
  };
  const scratch = { dir: [0, 0, 0] as [number, number, number], mag: 0 };
  /** labels(): one reused object per satellite and one reused output array. */
  const labelPool: SatLabel[] = [];
  const labelOut: SatLabel[] = [];

  void (async () => {
    try {
      worker = new Worker(new URL("../workers/sgp4.worker.ts", import.meta.url), {
        type: "module",
        name: "sgp4",
      });
      api = wrap<Sgp4Api>(worker);
      const ids = await withWorker(
        worker,
        LOAD_TIMEOUT_MS,
        api.load(new URL(src.url, location.href).href),
      );
      index = ids;
      n = ids.norad.length;
      if (disposed || n === 0) return;
      a0 = new Float32Array(n * 4).fill(0);
      a1 = new Float32Array(n * 4).fill(0);
      for (let i = 0; i < n; i++) {
        a0[i * 4 + 3] = HIDDEN;
        a1[i * 4 + 3] = HIDDEN;
      }
      attr0 = new InstancedBufferAttribute(a0, 4);
      attr1 = new InstancedBufferAttribute(a1, 4);
      attr0.setUsage(DynamicDrawUsage);
      attr1.setUsage(DynamicDrawUsage);
      const p0 = instancedDynamicBufferAttribute(attr0, "vec4") as unknown as V4;
      const p1 = instancedDynamicBufferAttribute(attr1, "vec4") as unknown as V4;
      // Interpolate direction; if one endpoint is not drawn (hidden or in Earth's shadow),
      // snap to the drawn one and ramp its flux across the second (fadeMag), so a satellite
      // entering or leaving shadow fades instead of popping or flying in from nowhere.
      const h0 = p0.w.greaterThan(UNLIT);
      const h1 = p1.w.greaterThan(UNLIT);
      const d0 = select(h0, p1.xyz, p0.xyz);
      const d1 = select(h1, p0.xyz, p1.xyz);
      const dir = normalize(mix(d0, d1, uAlpha));
      const weight = select(h0, uAlpha, select(h1, float(1).sub(uAlpha), float(1)));
      const faded = select(h0, p1.w, p0.w).add(log2(max(weight, FADE_MIN)).mul(FADE_K));
      const mag = select(h0.or(h1), faded, mix(p0.w, p1.w, uAlpha));
      const mat = createPointSourceMaterial(pu, {
        dir,
        mag,
        color: vec3(1.02, 1.0, 0.96),
        seed: float(0.5),
        radius: SKY_RADIUS * 0.999,
      });
      sprite = new Sprite(mat);
      sprite.count = n;
      sprite.frustumCulled = false;
      sprite.renderOrder = 22;
      sprite.name = "satellites";
      group.add(sprite);
    } catch (err) {
      console.info("[sky] satellites unavailable", err);
      api = null;
      worker?.terminate();
      worker = null;
    }
  })();

  const request = (sec: number, hide: SatGroup[]) => {
    if (!api || samples.has(sec) || inFlight >= MAX_IN_FLIGHT) return;
    samples.set(sec, "pending");
    inFlight++;
    const o = src.observer();
    const key = hideKey;
    const ok = obsKey;
    api
      .sample(sec * 1000, o.lat, o.lon, hide)
      .then((buf) => {
        // Keep only results still wanted: same observer / visibility set, and not dropped as
        // outside the current window meanwhile.
        if (key === hideKey && ok === obsKey && samples.get(sec) === "pending") {
          samples.set(sec, buf);
        } else if (samples.get(sec) === "pending") samples.delete(sec);
      })
      .catch(() => samples.delete(sec))
      .finally(() => {
        inFlight--;
      });
  };

  /** GEO/QZSS: loaded on first explore, sampled once per sim second (≤ 10 objects). */
  const updateMarkers = (frame: SkyFrame) => {
    if (mode !== "explore" || !api) return;
    markersLoaded ??= api.loadMarkers(new URL(satsUrl(MARKER_GROUPS), location.href).href);
    const sec = Math.floor(frame.date.getTime() / 1000);
    if (sec === markerSec) return;
    markerSec = sec;
    const o = src.observer();
    const remote = api;
    void markersLoaded
      .then(() => remote.sampleMarkers(sec * 1000, o.lat, o.lon))
      .then((m) => {
        markerList = m;
      })
      .catch(() => {});
  };

  return {
    name: "satellites",
    object: group,
    update(frame: SkyFrame, ctx: FrameContext) {
      updateMarkers(frame);
      if (!sprite || !a0 || !a1 || !attr0 || !attr1) return;
      updatePointUniforms(pu, frame, ctx);
      // Nothing naked-eye in daylight; skip the worker entirely.
      // Visible against a dark sky: night, or the airless daytime sky.
      const dark = frame.sun.altGeometric < -4 || frame.airless >= 0.5;
      sprite.visible = dark;
      if (!dark) return;

      const hide: SatGroup[] =
        ctx.tier.starlinkInBackground || ctx.mode === "explore" ? [] : ["starlink"];
      const hk = hide.join(",");
      const o = src.observer();
      const ok = `${o.lat.toFixed(3)},${o.lon.toFixed(3)}`;
      if (hk !== hideKey || ok !== obsKey) {
        hideKey = hk;
        obsKey = ok;
        samples.clear();
        shownSec = Number.NaN;
      }

      const tSec = frame.date.getTime() / 1000;
      const sec = Math.floor(tSec);
      for (let k = 0; k <= LOOKAHEAD; k++) request(sec + k, hide);
      for (const key of samples.keys())
        if (key < sec || key > sec + LOOKAHEAD + 1) samples.delete(key);

      if (sec !== shownSec) {
        const s0 = samples.get(sec);
        const s1 = samples.get(sec + 1);
        if (s0 instanceof Float32Array && s1 instanceof Float32Array) {
          a0.set(s0);
          a1.set(s1);
          attr0.needsUpdate = true;
          attr1.needsUpdate = true;
          shownSec = sec;
        }
      }
      uAlpha.value = Number.isNaN(shownSec) ? 0 : Math.min(Math.max(tSec - shownSec, 0), 1);
      alpha = uAlpha.value;
      lim = pu.lim.value;
      if (Number.isNaN(shownSec)) sprite.visible = false;
    },
    setMode(m: SkyMode) {
      mode = m;
    },
    labels() {
      // Valid until the next call (the only consumer, sat-tags, uses it within the frame).
      labelOut.length = 0;
      if (!sprite?.visible) return labelOut;
      const c = scratch;
      for (let i = 0; i < n; i++) {
        if (!currentInto(i, c)) continue;
        // Shadow codes interpolate between two shadowed samples only; a lit↔shadow mix is skipped.
        const shadow = c.mag >= SHADOW - 6;
        if (shadow && (c.mag < SHADOW - 5 || c.dir[1] <= 0)) continue;
        if (!shadow && c.mag > lim) continue;
        let l = labelPool[i];
        if (!l) {
          l = {
            norad: index.norad[i],
            name: index.name[i],
            group: index.group[i],
            dir: [0, 0, 0],
            mag: 0,
          };
          labelPool[i] = l;
        }
        l.inShadow = shadow || undefined;
        l.dir[0] = c.dir[0];
        l.dir[1] = c.dir[1];
        l.dir[2] = c.dir[2];
        l.mag = shadow ? c.mag - SHADOW : c.mag;
        labelOut.push(l);
      }
      return labelOut;
    },
    markers: () => (mode === "explore" ? markerList : []),
    dirOf(norad) {
      const i = index.norad.indexOf(norad);
      return i < 0 ? null : (current(i)?.dir ?? null);
    },
    async describe(norad, timeMs) {
      if (!api) return null;
      const o = src.observer();
      return api.describe(norad, timeMs, o.lat, o.lon);
    },
    pick(ray, maxAngle): PickHit | null {
      if (!sprite?.visible) return null;
      let best: PickHit | null = null;
      for (let i = 0; i < n; i++) {
        const c = current(i);
        if (!c || c.mag > lim) continue;
        const angle = angleBetween(ray, c.dir);
        if (angle > maxAngle || (best && angle >= best.angle)) continue;
        best = {
          kind: "satellite",
          key: index.norad[i],
          angle,
          mag: c.mag,
          dir: c.dir,
          data: { name: index.name[i], group: index.group[i] },
        };
      }
      return best;
    },
    dispose() {
      disposed = true;
      worker?.terminate();
      sprite?.material.dispose();
    },
  };
}
