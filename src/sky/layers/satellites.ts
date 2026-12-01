/**
 * Satellites (SPEC §5.4): one instanced sprite with the shared point-source PSF material.
 * Positions come from workers/sgp4.worker.ts at integer sim seconds; the vertex stage
 * interpolates between the samples bracketing the current sim time, so motion is smooth at
 * any frame rate. Brightness = estimated magnitude while sunlit, otherwise not drawn
 * (the worker marks those with magnitude 99). Background mode shows naked-eye classes
 * only: stations, visual, Starlink (tier-gated). GEO/QZSS markers are explore-mode (Phase 4).
 */
import { type Remote, wrap } from "comlink";
import {
  float,
  instancedDynamicBufferAttribute,
  mix,
  normalize,
  select,
  uniform,
  vec3,
} from "three/tsl";
import type { Node } from "three/webgpu";
import { DynamicDrawUsage, Group, InstancedBufferAttribute, Sprite } from "three/webgpu";
import type { SkyFrame } from "../astro/types";
import type { SatGroup } from "../data/feeds";
import type { Sgp4Api } from "../workers/sgp4.worker";
import { createPointSourceMaterial, createPointUniforms, updatePointUniforms } from "./psf";
import type { FrameContext, Layer } from "./types";
import { SKY_RADIUS } from "./types";

type V4 = Node<"vec4">;

/** Groups drawn in background mode. */
export const BACKGROUND_GROUPS: readonly SatGroup[] = ["stations", "visual", "starlink"];
const HIDDEN = 99;
/** How many integer seconds ahead of the sim clock to keep requested. */
const LOOKAHEAD = 2;

export interface SatelliteSource {
  /** `/api/sats.json?groups=…` — fetched and parsed inside the worker. */
  url: string;
  /** Current observer (read every request). */
  observer(): { lat: number; lon: number };
}

export function createSatellites(src: SatelliteSource): Layer {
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
  let shownSec = Number.NaN;
  let hideKey = "";
  let obsKey = "";

  void (async () => {
    try {
      worker = new Worker(new URL("../workers/sgp4.worker.ts", import.meta.url), {
        type: "module",
        name: "sgp4",
      });
      api = wrap<Sgp4Api>(worker);
      const ids = await api.load(new URL(src.url, location.href).href);
      n = ids.norad.length;
      if (disposed || n === 0) {
        worker.terminate();
        return;
      }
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
      // Interpolate direction; if one endpoint is hidden, snap to the visible one so a
      // satellite entering shadow fades over ≤ 1 s rather than flying in from nowhere.
      const h0 = p0.w.greaterThan(HIDDEN - 1);
      const h1 = p1.w.greaterThan(HIDDEN - 1);
      const d0 = select(h0, p1.xyz, p0.xyz);
      const d1 = select(h1, p0.xyz, p1.xyz);
      const dir = normalize(mix(d0, d1, uAlpha));
      const mag = mix(p0.w, p1.w, uAlpha);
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
    }
  })();

  const request = (sec: number, hide: SatGroup[]) => {
    if (!api || samples.has(sec)) return;
    samples.set(sec, "pending");
    const o = src.observer();
    const key = hideKey;
    const ok = obsKey;
    api
      .sample(sec * 1000, o.lat, o.lon, hide)
      .then((buf) => {
        // Drop results computed for a different observer / visibility set.
        if (key !== hideKey || ok !== obsKey) samples.delete(sec);
        else samples.set(sec, buf);
      })
      .catch(() => samples.delete(sec));
  };

  return {
    name: "satellites",
    object: group,
    update(frame: SkyFrame, ctx: FrameContext) {
      if (!sprite || !a0 || !a1 || !attr0 || !attr1) return;
      updatePointUniforms(pu, frame, ctx);
      // Nothing naked-eye in daylight; skip the worker entirely.
      const dark = frame.sun.altGeometric < -4;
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
      if (Number.isNaN(shownSec)) sprite.visible = false;
    },
    dispose() {
      disposed = true;
      worker?.terminate();
      sprite?.material.dispose();
    },
  };
}
