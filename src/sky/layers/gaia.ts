/**
 * Gaia DR3 deep zoom (SPEC §5.7): HiPS catalogue tiles from CDS, drawn with the SAME point-
 * source material as the bright stars (psf.ts). Active only in explore mode below 20° FOV.
 *
 * Pipeline per selection (only when the view moved/zoomed or a tile arrived):
 *   camera forward → EQJ (transpose of eqjToHor) → disc radius = half diagonal FOV
 *   → order = deepest with ≤ 32 covering cells (gaia/hips.ts selectView)
 *   → required tiles = all ancestors (orders 1…k; HiPS catalogue tiles are disjoint layers)
 *     pruned where the parent is complete or already fainter than the limit
 *   → loader (LRU 200, 6 concurrent, abort on leave) → visible tiles copied into ONE fixed
 *     instanced buffer (CAPACITY sources, 3 MB GPU, never reallocated) → one draw call.
 *
 * Shader (TSL, as stars.ts): u (EQJ, propagated to the current epoch at parse time) →
 * annual aberration → EQJ→HOR (uniform Matrix3) → refraction (refractNode) → psf.ts.
 * Colour: BP−RP → Teff (Mucciarelli+2021) → blackbody LUT (own instance); magnitude:
 * G → V (Riello+2021) — see gaia/photometry.ts. Sources with V < 6.5 are skipped (HYG draws
 * them). Proper motion is applied once per tile on the CPU, not per frame (Gaia faint stars:
 * < 0.1″ error over a session).
 *
 * Zoom: the naked-eye limiting magnitude (≈6.5) would hide every Gaia source, so the layer
 * raises it like a telescope of growing magnification: Δm = 5·log10(50° / FOV), capped at 9
 * (FOV 20° → +2.0, 5° → +5.0, 1° → +8.5 ⇒ lim ≈ 15 under a dark sky). For consistent bright/
 * faint stars; psf.updatePointUniforms applies the same boost to every point layer.
 */

import type { V3 as HV3 } from "@hscmap/healpix";
import {
  float,
  instancedBufferAttribute,
  normalize,
  smoothstep,
  texture,
  uniform,
  vec2,
} from "three/tsl";
import type { Node } from "three/webgpu";
import {
  DynamicDrawUsage,
  InstancedBufferAttribute,
  Matrix3,
  Matrix4,
  Sprite,
  Vector3,
} from "three/webgpu";
import { bennettRefractionDeg } from "../astro/refraction";
import type { SkyFrame } from "../astro/types";
import { requiredTiles, selectView, type TileRef, tileCap, viewRadius } from "../gaia/hips";
import { GaiaTileLoader } from "../gaia/loader";
import type { GaiaTile } from "../gaia/parse";
import { rayToEqj } from "./pick-util";
import {
  createPointSourceMaterial,
  createPointUniforms,
  eyeColor,
  updatePointUniforms,
  zoomLimitBoost,
} from "./psf";
import { createBlackbodyTexture, refractNode } from "./stars";
import type { FrameContext, Layer, PickHit, SkyMode } from "./types";
import { SKY_RADIUS } from "./types";

type V3 = Node<"vec3">;

/** Gaia is drawn below this vertical FOV (deg), fading in over the last 4°. */
export const GAIA_FOV_MAX = 20;
const FADE_FOV = 16;
/** Max sources in the GPU buffer (24 B each → 3 MB). Deeper tiles are dropped first. */
export const GAIA_CAPACITY = 1 << 17;
const DEG = Math.PI / 180;

export interface GaiaOptions {
  /**
   * Add zoomLimitBoost to this layer's limiting magnitude (default false: psf.updatePointUniforms
   * already applies it to every point layer). Pass false
   * if the boost is applied globally (e.g. inside psf.updatePointUniforms) to avoid doubling.
   */
  applyZoomBoost?: boolean;
  /** HiPS base URL override (tests / proxy). */
  baseUrl?: string;
}

interface Drawn {
  tile: GaiaTile;
  center: HV3;
  radius: number;
}

export function createGaia(opts: GaiaOptions = {}): Layer {
  const applyBoost = opts.applyZoomBoost ?? false;
  let epoch = 2026;
  let dirty = true;
  const loader = new GaiaTileLoader({
    baseUrl: opts.baseUrl,
    epoch: () => epoch,
    onLoad: () => {
      dirty = true;
    },
    onEvict: () => {
      dirty = true;
    },
  });

  // One fixed instanced buffer; tiles are packed into it whenever the visible set changes.
  const buf0 = new Float32Array(GAIA_CAPACITY * 4); // x, y, z, V
  const buf1 = new Float32Array(GAIA_CAPACITY * 2); // LUT u, seed
  const attr0 = new InstancedBufferAttribute(buf0, 4);
  const attr1 = new InstancedBufferAttribute(buf1, 2);
  attr0.setUsage(DynamicDrawUsage);
  attr1.setUsage(DynamicDrawUsage);
  const a0 = instancedBufferAttribute(attr0, "vec4") as unknown as Node<"vec4">;
  const a1 = instancedBufferAttribute(attr1, "vec2") as unknown as Node<"vec2">;

  const uM = uniform(new Matrix3());
  const uBeta = uniform(new Vector3());
  const uFov = uniform(90);
  const pu = createPointUniforms();
  const lut = createBlackbodyTexture();

  const w = normalize(uM.mul(normalize(a0.xyz.add(uBeta))));
  const dir = refractNode(w as unknown as V3);
  const bb = texture(lut, vec2(a1.x, 0.5)).level(float(0)).rgb as unknown as V3;
  const fade = float(1).sub(smoothstep(FADE_FOV, GAIA_FOV_MAX, uFov));

  const mat = createPointSourceMaterial(pu, {
    dir,
    mag: a0.w,
    color: eyeColor(bb),
    seed: a1.y,
    fade,
    radius: SKY_RADIUS,
  });
  const sprite = new Sprite(mat);
  sprite.count = 0;
  sprite.frustumCulled = false;
  sprite.renderOrder = 1; // after the HYG stars, before planets/satellites
  sprite.name = "gaia";
  sprite.visible = false;

  const m4 = new Matrix4();
  const m3 = new Matrix3();
  const fwd = new Vector3();
  const lastDir = new Vector3();
  let lastFov = 0;
  let lastRequest = Number.NEGATIVE_INFINITY;
  let active = false;
  let drawKey = "";
  let drawn: Drawn[] = [];
  let effLim = 6.5;

  const rebuild = (tiles: GaiaTile[]) => {
    const key = tiles.map((t) => `${t.order}/${t.npix}`).join(",");
    if (key === drawKey) return;
    drawKey = key;
    let n = 0;
    drawn = [];
    for (const t of tiles) {
      if (t.count === 0) continue;
      if (n + t.count > GAIA_CAPACITY) break;
      buf0.set(t.a0, n * 4);
      buf1.set(t.a1, n * 2);
      n += t.count;
      const cap = tileCap(t.order, t.npix);
      drawn.push({ tile: t, center: cap.center, radius: cap.radius });
    }
    attr0.clearUpdateRanges();
    attr1.clearUpdateRanges();
    attr0.addUpdateRange(0, n * 4);
    attr1.addUpdateRange(0, n * 2);
    attr0.needsUpdate = true;
    attr1.needsUpdate = true;
    sprite.count = n;
  };

  const deactivate = () => {
    if (!active) return;
    active = false;
    loader.cancel();
    sprite.visible = false;
  };

  return {
    name: "gaia",
    object: sprite,
    update(frame: SkyFrame, ctx: FrameContext) {
      if (ctx.mode !== "explore" || !(ctx.fovDeg < GAIA_FOV_MAX)) {
        deactivate();
        return;
      }
      active = true;
      epoch = 2000 + frame.yearsSinceJ2000;
      m4.fromArray(frame.eqjToHor);
      uM.value.setFromMatrix4(m4);
      uBeta.value.set(frame.aberrationBeta[0], frame.aberrationBeta[1], frame.aberrationBeta[2]);
      uFov.value = ctx.fovDeg;
      updatePointUniforms(pu, frame, ctx);
      if (applyBoost) pu.lim.value += zoomLimitBoost(ctx.fovDeg, ctx.mode);
      effLim = pu.lim.value;

      // View centre in EQJ: horizontal forward × transpose(eqjToHor).
      ctx.camera.getWorldDirection(fwd);
      m3.setFromMatrix4(m4).transpose();
      fwd.applyMatrix3(m3).normalize();
      const radius = viewRadius(ctx.fovDeg, ctx.camera.aspect);
      const moved = Math.acos(Math.min(1, fwd.dot(lastDir))) > 0.15 * radius;
      const zoomed = Math.abs(ctx.fovDeg / lastFov - 1) > 0.08;
      const stale = ctx.time - lastRequest > 1; // retry failures / resume after back-off
      if (dirty || moved || zoomed || stale) {
        dirty = false;
        lastDir.copy(fwd);
        lastFov = ctx.fovDeg;
        lastRequest = ctx.time;
        const center: HV3 = [fwd.x, fwd.y, fwd.z];
        const view = selectView(center, radius);
        // V → G for typical field stars is within ±0.5 mag; DESCEND_MARGIN_G covers the rest.
        const need: TileRef[] = requiredTiles(view.order, view.cells, center, effLim, (o, p) =>
          loader.peek(o, p),
        );
        loader.request(need);
        const tiles: GaiaTile[] = [];
        for (const r of need) {
          const t = loader.get(r.order, r.npix);
          if (t) tiles.push(t);
        }
        rebuild(tiles);
      }
      sprite.visible = sprite.count > 0;
    },
    setMode(mode: SkyMode) {
      if (mode !== "explore") deactivate();
    },
    pick(ray, maxAngle, frame, ctx): PickHit | null {
      if (!active || !sprite.visible || ctx.mode !== "explore") return null;
      const e = rayToEqj(ray, frame);
      const cosMax = Math.cos(maxAngle);
      const lim = effLim + 0.3;
      let best: { t: GaiaTile; i: number; angle: number } | null = null;
      let bestScore = Number.POSITIVE_INFINITY;
      for (const d of drawn) {
        // Skip tiles whose bounding cap is farther than maxAngle from the ray.
        const c = e.x * d.center[0] + e.y * d.center[1] + e.z * d.center[2];
        if (Math.acos(Math.min(1, c)) > d.radius + maxAngle) continue;
        const t = d.tile;
        for (let i = 0; i < t.count; i++) {
          const dot = e.x * t.a0[i * 4] + e.y * t.a0[i * 4 + 1] + e.z * t.a0[i * 4 + 2];
          if (dot < cosMax || t.a0[i * 4 + 3] > lim) continue;
          const angle = Math.acos(Math.min(1, dot));
          // Same ranking as the HYG pick: nearest, brighter wins near-ties.
          const score = angle / maxAngle + 0.08 * t.a0[i * 4 + 3];
          if (score < bestScore) {
            bestScore = score;
            best = { t, i, angle };
          }
        }
      }
      if (!best) return null;
      const { t, i } = best;
      // Apparent direction: aberration → EQJ→HOR → refraction (Bennett, 2 iterations).
      const b = frame.aberrationBeta;
      const h = new Vector3(t.a0[i * 4] + b[0], t.a0[i * 4 + 1] + b[1], t.a0[i * 4 + 2] + b[2])
        .normalize()
        .applyMatrix4(m4.fromArray(frame.eqjToHor))
        .normalize();
      const altG = Math.asin(Math.max(-1, Math.min(1, h.y))) / DEG;
      let alt = altG;
      for (let k = 0; k < 2; k++) alt = altG + bennettRefractionDeg(alt);
      const lxz = Math.hypot(h.x, h.z) || 1;
      const ca = Math.cos(alt * DEG);
      const plx = t.plx[i];
      const bpRp = t.bpRp[i];
      return {
        kind: "gaia",
        key: t.sourceId[i],
        angle: best.angle,
        mag: t.a0[i * 4 + 3],
        dir: [(h.x / lxz) * ca, Math.sin(alt * DEG), (h.z / lxz) * ca],
        data: {
          sourceId: t.sourceId[i],
          ra: t.ra[i],
          dec: t.dec[i],
          g: t.g[i],
          ...(Number.isFinite(bpRp) ? { bpRp } : {}),
          ...(Number.isFinite(plx) ? { parallax: plx } : {}),
        },
      };
    },
    dispose() {
      loader.dispose();
      drawn = [];
      mat.dispose();
      lut.dispose();
    },
  };
}
