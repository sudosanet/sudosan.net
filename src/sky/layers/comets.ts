/**
 * Comets (SPEC §5.4): from `/api/comets.json`. Background mode draws comets with estimated
 * total magnitude ≤ 6, explore mode ≤ 10 (at most MAX_DRAWN, brightest first).
 *   head  point source with the shared PSF material (astro/comets.ts magnitude).
 *   tail  a ribbon from the head toward the projected anti-solar direction. The tail tip is the
 *         point TAIL_AU·10^(−0.2·(m − 4)) au further out along the Sun→comet line, seen from
 *         Earth — so foreshortening and position angle come out right for free.
 * Positions are recomputed once per sim minute on the CPU (a few Kepler solves).
 */
import * as Astronomy from "astronomy-engine";
import { attribute, float, instancedDynamicBufferAttribute, vec3, vec4 } from "three/tsl";
import type { Node } from "three/webgpu";
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  DynamicDrawUsage,
  Group,
  InstancedBufferAttribute,
  Matrix4,
  Mesh,
  MeshBasicNodeMaterial,
  Sprite,
  Vector3,
} from "three/webgpu";
import type { CometElements, CometsResponse } from "../../lib/feeds/types";
import { cometHelioEqj, cometState } from "../astro/comets";
import { refractWorldDir } from "../astro/refraction";
import type { SkyFrame } from "../astro/types";
import { angleBetween } from "./pick-util";
import {
  createPointSourceMaterial,
  createPointUniforms,
  pxPerRadian,
  thresholdPeak,
  updatePointUniforms,
} from "./psf";
import { refractNode } from "./stars";
import type { FrameContext, Layer, PickHit } from "./types";
import { SKY_RADIUS } from "./types";

const MAX_DRAWN = 8;
const SEG = 10;
const MAG_BACKGROUND = 6;
const MAG_EXPLORE = 10;
const TAIL_AU = 0.08;
/** Pre-filter: anything that could reach this within a year is kept for per-minute updates. */
const PREFILTER_MAG = MAG_EXPLORE + 1.5;
const RECOMPUTE_MS = 60_000;

interface Drawn {
  c: CometElements;
  mag: number;
  head: Vector3; // EQJ unit
  tip: Vector3; // EQJ unit
}

export function createComets(feed: Promise<CometsResponse | null>): Layer {
  const group = new Group();
  group.name = "comets";
  let comets: CometElements[] = [];
  let candidates: CometElements[] = [];
  let candidatesAt = Number.NaN;
  void feed.then((f) => {
    comets = f?.comets ?? [];
  });

  // Heads: dynamic instanced sprite (EQJ dir → hor in TSL via uniform matrix would also work;
  // the CPU transform is cheap for ≤ 8 points and keeps refraction identical to stars).
  const a0 = new Float32Array(MAX_DRAWN * 4);
  for (let i = 0; i < MAX_DRAWN; i++) a0[i * 4 + 3] = 99;
  const attr0 = new InstancedBufferAttribute(a0, 4);
  attr0.setUsage(DynamicDrawUsage);
  const n0 = instancedDynamicBufferAttribute(attr0, "vec4") as unknown as Node<"vec4">;
  const pu = createPointUniforms();
  const headMat = createPointSourceMaterial(pu, {
    dir: refractNode(n0.xyz),
    mag: n0.w,
    color: vec3(0.92, 1.04, 0.96),
    seed: float(0.3),
    radius: SKY_RADIUS * 0.999,
  });
  const heads = new Sprite(headMat);
  heads.count = MAX_DRAWN;
  heads.frustumCulled = false;
  heads.renderOrder = 21;

  // Tails: ribbons, rebuilt when positions change.
  const verts = MAX_DRAWN * SEG * 4;
  const pos = new Float32Array(verts * 3);
  const col = new Float32Array(verts * 3);
  const idx = new Uint16Array(MAX_DRAWN * SEG * 6);
  for (let q = 0; q < MAX_DRAWN * SEG; q++) {
    const v = q * 4;
    idx.set([v, v + 1, v + 2, v + 2, v + 1, v + 3], q * 6);
  }
  const geo = new BufferGeometry();
  const posAttr = new BufferAttribute(pos, 3).setUsage(DynamicDrawUsage);
  const colAttr = new BufferAttribute(col, 3).setUsage(DynamicDrawUsage);
  geo.setAttribute("position", posAttr);
  geo.setAttribute("tailColor", colAttr);
  geo.setIndex(new BufferAttribute(idx, 1));
  geo.setDrawRange(0, 0);
  const tailMat = new MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: AdditiveBlending,
  });
  tailMat.colorNode = vec4(attribute("tailColor", "vec3") as unknown as Node<"vec3">, 1);
  const tails = new Mesh(geo, tailMat);
  tails.frustumCulled = false;
  tails.renderOrder = 20;
  group.add(tails, heads);

  let drawn: Drawn[] = [];
  let computedAt = Number.NaN;
  let lastMode = "";
  const m4 = new Matrix4();
  const a = new Vector3();
  const b = new Vector3();
  const side = new Vector3();
  const axis = new Vector3();
  const p0 = new Vector3();
  const p1 = new Vector3();
  /** Quad writer for the tails (hoisted out of the frame loop); `q` is the current quad. */
  let q = 0;
  const put = (k: number, p: Vector3, w: number, inten: number) => {
    const v = q * 4;
    pos[(v + k) * 3] = p.x * SKY_RADIUS * 0.998 + side.x * w;
    pos[(v + k) * 3 + 1] = p.y * SKY_RADIUS * 0.998 + side.y * w;
    pos[(v + k) * 3 + 2] = p.z * SKY_RADIUS * 0.998 + side.z * w;
    col[(v + k) * 3] = inten * 0.92;
    col[(v + k) * 3 + 1] = inten * 0.97;
    col[(v + k) * 3 + 2] = inten;
  };

  const recompute = (date: Date, maxMag: number) => {
    const t = date.getTime();
    if (Number.isNaN(candidatesAt) || Math.abs(t - candidatesAt) > 30 * 86_400_000) {
      // Monthly pre-filter of the full MPC list (≈1000 comets, ~1 ms).
      candidates = comets.filter((c) => {
        try {
          return cometState(c, date).mag <= PREFILTER_MAG;
        } catch {
          return false;
        }
      });
      candidatesAt = t;
    }
    const time = Astronomy.MakeTime(date);
    const earth = Astronomy.HelioVector(Astronomy.Body.Earth, time);
    const out: Drawn[] = [];
    for (const c of candidates) {
      const s = cometState(c, date, undefined, earth);
      if (!(s.mag <= maxMag)) continue;
      const p = cometHelioEqj(c, time.tt);
      const r = Math.hypot(p.x, p.y, p.z);
      const len = TAIL_AU * 10 ** (-0.2 * (s.mag - 4));
      const k = 1 + Math.min(len, 0.5) / r;
      const tip = new Vector3(p.x * k - earth.x, p.y * k - earth.y, p.z * k - earth.z).normalize();
      out.push({ c, mag: s.mag, head: new Vector3(...s.dirEqj), tip });
    }
    out.sort((x, y) => x.mag - y.mag);
    drawn = out.slice(0, MAX_DRAWN);
  };

  return {
    name: "comets",
    object: group,
    update(frame: SkyFrame, ctx: FrameContext) {
      updatePointUniforms(pu, frame, ctx);
      if (comets.length === 0) {
        group.visible = false;
        return;
      }
      const t = frame.date.getTime();
      const maxMag = ctx.mode === "explore" ? MAG_EXPLORE : MAG_BACKGROUND;
      if (
        Number.isNaN(computedAt) ||
        Math.abs(t - computedAt) >= RECOMPUTE_MS ||
        ctx.mode !== lastMode
      ) {
        recompute(frame.date, maxMag);
        computedAt = t;
        lastMode = ctx.mode;
      }
      group.visible = drawn.length > 0;
      if (!group.visible) return;

      m4.fromArray(frame.eqjToHor);
      const halfW0 = (1.2 / pxPerRadian(ctx)) * SKY_RADIUS;
      const T = thresholdPeak(frame.limitingMag);
      q = 0;
      for (let i = 0; i < MAX_DRAWN; i++) {
        const d = drawn[i];
        if (!d) {
          a0[i * 4 + 3] = 99;
          continue;
        }
        a.copy(d.head).applyMatrix4(m4).normalize();
        b.copy(d.tip).applyMatrix4(m4).normalize();
        a0[i * 4] = a.x;
        a0[i * 4 + 1] = a.y;
        a0[i * 4 + 2] = a.z;
        a0[i * 4 + 3] = d.mag;
        // Tail surface brightness: a few % of the head peak, fading toward the tip.
        const peak = Math.min(T * 10 ** (0.4 * (frame.limitingMag - d.mag)) * 0.04, 0.6);
        if (peak < T * 0.05 || a.y < -0.05) continue;
        const ang = a.angleTo(b);
        if (ang < 1e-4) continue;
        axis.crossVectors(a, b).normalize();
        side.copy(axis); // ⟂ to the line of sight and to the tail direction
        for (let s = 0; s < SEG; s++) {
          const f0 = s / SEG;
          const f1 = (s + 1) / SEG;
          p0.copy(a).applyAxisAngle(axis, f0 * ang);
          p1.copy(a).applyAxisAngle(axis, f1 * ang);
          const w0 = halfW0 * (1 + f0 * 4) + f0 * ang * SKY_RADIUS * 0.12;
          const w1 = halfW0 * (1 + f1 * 4) + f1 * ang * SKY_RADIUS * 0.12;
          const i0 = peak * (1 - f0) ** 1.5;
          const i1 = peak * (1 - f1) ** 1.5;
          put(0, p0, -w0, i0);
          put(1, p0, w0, i0);
          put(2, p1, -w1, i1);
          put(3, p1, w1, i1);
          q++;
        }
      }
      attr0.needsUpdate = true;
      geo.setDrawRange(0, q * 6);
      if (q > 0) {
        posAttr.needsUpdate = true;
        colAttr.needsUpdate = true;
      }
      tails.visible = q > 0;
    },
    pick(ray, maxAngle): PickHit | null {
      if (!group.visible) return null;
      let best: PickHit | null = null;
      drawn.forEach((d, i) => {
        if (d.mag > pu.lim.value + 0.5 || a0[i * 4 + 1] < -0.02) return;
        // a0 is geometric (the shader refracts it): compare with the apparent ray as drawn.
        const dir = refractWorldDir([a0[i * 4], a0[i * 4 + 1], a0[i * 4 + 2]]);
        const angle = angleBetween(ray, dir);
        if (angle > maxAngle || (best && angle >= best.angle)) return;
        best = {
          kind: "comet",
          key: d.c.designation,
          angle,
          mag: d.mag,
          dir,
          data: { name: d.c.name, designation: d.c.designation },
        };
      });
      return best;
    },
    dispose() {
      headMat.dispose();
      tailMat.dispose();
      geo.dispose();
    },
  };
}
