/**
 * Meteors (SPEC §5.4): only while a shower from `meteor-showers.json` is active on the sim
 * date. Off under reduced motion and in daylight/bright twilight.
 *
 * Model (kept deliberately simple):
 *   activity  ZHR(t) = ZHR · 10^(−B·|t − peak| [days]), B = 0.25/day (IMO-style exponential
 *             profile; good enough for a background), limited to the IMO activity window.
 *   rate      meteors per hour drawn in the VIEW = ZHR(t) · sin(radiant alt) · darkness ·
 *             r^(lim − 6.5). This is the whole-sky hourly rate concentrated into the view,
 *             i.e. ≈ 4× what a real observer would see in a 70° field — a mild, documented
 *             exaggeration so a visitor during a major shower actually sees some.
 *   path      starts at a random point in view, moves away from the radiant along the great
 *             circle; length ∝ sin(angular distance from radiant) (foreshortening), duration
 *             0.3–0.9 s, magnitude drawn from the population index r (P(m) ∝ r^m).
 * Rendering: ≤ MAX_LIVE quads in one dynamic BufferGeometry (additive), rebuilt per frame on
 * the CPU — a handful of vertices, no per-frame allocation.
 */
import { attribute, vec4 } from "three/tsl";
import type { Node } from "three/webgpu";
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  DynamicDrawUsage,
  Matrix4,
  Mesh,
  MeshBasicNodeMaterial,
  Vector3,
} from "three/webgpu";
import type { SkyFrame } from "../astro/types";
import { pxPerRadian, thresholdPeak } from "./psf";
import type { FrameContext, Layer } from "./types";
import { SKY_RADIUS } from "./types";

export interface MeteorShower {
  code: string;
  name: { ja: string; en: string };
  radiant: { ra: number; dec: number };
  drift?: { ra: number; dec: number };
  peaks: { year: number; date: string; solarLongitude: number }[];
  zhr: number;
  active: { year: number; start: string; end: string }[];
  velocity: number;
  r: number;
}
export interface MeteorShowerFile {
  showers: MeteorShower[];
}

const DAY = 86_400_000;
const DEG = Math.PI / 180;
const B_PER_DAY = 0.25;
const MAX_LIVE = 8;
const SEG = 6; // quads per streak (tail fade resolution)

/** The strongest shower active at `date`, with its current ZHR and radiant (J2000, deg). */
export function activeShower(
  file: MeteorShowerFile,
  date: Date,
): { shower: MeteorShower; zhr: number; ra: number; dec: number } | null {
  const t = date.getTime();
  let best: { shower: MeteorShower; zhr: number; ra: number; dec: number } | null = null;
  for (const s of file.showers) {
    const win = s.active.find(
      (a) => t >= Date.parse(`${a.start}T00:00:00Z`) && t < Date.parse(`${a.end}T00:00:00Z`) + DAY,
    );
    if (!win) continue;
    const peak = s.peaks.find((p) => p.year === win.year) ?? s.peaks[0];
    if (!peak) continue;
    const dDays = (t - Date.parse(peak.date)) / DAY;
    const zhr = s.zhr * 10 ** (-B_PER_DAY * Math.abs(dDays));
    if (!best || zhr > best.zhr) {
      best = {
        shower: s,
        zhr,
        ra: s.radiant.ra + (s.drift?.ra ?? 0) * dDays,
        dec: s.radiant.dec + (s.drift?.dec ?? 0) * dDays,
      };
    }
  }
  return best;
}

interface Live {
  /** Unit vectors (world): start of path and direction of motion (tangent, unit). */
  p0: Vector3;
  axis: Vector3; // rotation axis (radiant × p0), unit
  lengthRad: number;
  duration: number;
  age: number;
  peak: number;
}

export function createMeteors(showers: Promise<MeteorShowerFile | null>): Layer {
  let file: MeteorShowerFile | null = null;
  void showers.then((f) => {
    file = f;
  });

  const verts = MAX_LIVE * SEG * 4;
  const pos = new Float32Array(verts * 3);
  const col = new Float32Array(verts * 3);
  const idx = new Uint16Array(MAX_LIVE * SEG * 6);
  for (let q = 0; q < MAX_LIVE * SEG; q++) {
    const v = q * 4;
    idx.set([v, v + 1, v + 2, v + 2, v + 1, v + 3], q * 6);
  }
  const geo = new BufferGeometry();
  const posAttr = new BufferAttribute(pos, 3).setUsage(DynamicDrawUsage);
  const colAttr = new BufferAttribute(col, 3).setUsage(DynamicDrawUsage);
  geo.setAttribute("position", posAttr);
  geo.setAttribute("meteorColor", colAttr);
  geo.setIndex(new BufferAttribute(idx, 1));
  geo.setDrawRange(0, 0);

  const mat = new MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: AdditiveBlending,
  });
  mat.colorNode = vec4(attribute("meteorColor", "vec3") as unknown as Node<"vec3">, 1);
  const mesh = new Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 23;
  mesh.name = "meteors";

  const live: Live[] = [];
  const m4 = new Matrix4();
  const radiant = new Vector3();
  const tmp = new Vector3();
  const head = new Vector3();
  const tail = new Vector3();
  const side = new Vector3();
  const ndc = new Vector3();

  const spawn = (ctx: FrameContext, r: number, lim: number) => {
    // Random point in view (NDC → world direction).
    ndc.set(Math.random() * 2 - 1, Math.random() * 2 - 1, 0.5).unproject(ctx.camera);
    const p0 = ndc.clone().sub(ctx.camera.position).normalize();
    if (p0.y < Math.sin(3 * DEG)) return;
    const dist = Math.acos(Math.min(1, Math.max(-1, p0.dot(radiant))));
    if (dist < 3 * DEG) return;
    const axis = tmp.crossVectors(radiant, p0).normalize().clone();
    // Population index: P(m) ∝ r^m on [−2, 4.5] → inverse CDF.
    const lr = Math.log(r);
    const lo = -2;
    const hi = Math.min(4.5, lim);
    const u = Math.random();
    const m = Math.log(Math.exp(lr * lo) + u * (Math.exp(lr * hi) - Math.exp(lr * lo))) / lr;
    const peak = Math.min(thresholdPeak(lim) * 10 ** (0.4 * (lim - m)) * 0.6, 30);
    live.push({
      p0,
      axis,
      lengthRad: (6 + Math.random() * 20) * DEG * Math.sin(dist),
      duration: 0.3 + Math.random() * 0.6,
      age: 0,
      peak,
    });
  };

  /** Point at fraction f along the path (rotate p0 about axis by f·length). */
  const along = (l: Live, f: number, out: Vector3) =>
    out.copy(l.p0).applyAxisAngle(l.axis, f * l.lengthRad);

  return {
    name: "meteors",
    object: mesh,
    update(frame: SkyFrame, ctx: FrameContext) {
      const dt = Math.min(ctx.dt, 0.1);
      // Meteors need air to burn in: none in the airless daytime sky.
      const enabled = !!file && !ctx.reducedMotion && frame.darkness > 0.3 && frame.airless < 0.5;
      if (enabled && file) {
        const a = activeShower(file, frame.date);
        if (a && live.length < MAX_LIVE) {
          const ra = a.ra * DEG;
          const dec = a.dec * DEG;
          m4.fromArray(frame.eqjToHor);
          radiant
            .set(Math.cos(dec) * Math.cos(ra), Math.cos(dec) * Math.sin(ra), Math.sin(dec))
            .applyMatrix4(m4)
            .normalize();
          const sinAlt = radiant.y;
          if (sinAlt > 0) {
            const lim = frame.limitingMag;
            const perHour = a.zhr * sinAlt * frame.darkness * a.shower.r ** (lim - 6.5);
            if (Math.random() < (perHour / 3600) * dt) spawn(ctx, a.shower.r, lim);
          }
        }
      }

      // Age + build quads.
      const halfW = (0.9 / pxPerRadian(ctx)) * SKY_RADIUS; // ≈ 1.8 CSS px wide
      let q = 0;
      for (let i = live.length - 1; i >= 0; i--) {
        const l = live[i];
        l.age += dt;
        if (l.age >= l.duration) live.splice(i, 1);
      }
      for (const l of live) {
        const f = l.age / l.duration;
        // Brightness: quick rise, slower decay; train trails the head by 35% of the path.
        const env = Math.min(1, f / 0.15) * (1 - f) ** 0.7;
        const fHead = f;
        const fTail = Math.max(0, f - 0.35);
        for (let s = 0; s < SEG; s++) {
          const fa = fTail + ((fHead - fTail) * s) / SEG;
          const fb = fTail + ((fHead - fTail) * (s + 1)) / SEG;
          along(l, fa, tail);
          along(l, fb, head);
          side.crossVectors(head, tmp.subVectors(head, tail)).normalize().multiplyScalar(halfW);
          const ia = (l.peak * env * s) / SEG;
          const ib = (l.peak * env * (s + 1)) / SEG;
          const v = q * 4;
          const put = (k: number, p: Vector3, sgn: number, inten: number) => {
            pos[(v + k) * 3] = p.x * SKY_RADIUS * 0.998 + side.x * sgn;
            pos[(v + k) * 3 + 1] = p.y * SKY_RADIUS * 0.998 + side.y * sgn;
            pos[(v + k) * 3 + 2] = p.z * SKY_RADIUS * 0.998 + side.z * sgn;
            col[(v + k) * 3] = inten * 0.95;
            col[(v + k) * 3 + 1] = inten;
            col[(v + k) * 3 + 2] = inten * 1.05;
          };
          put(0, tail, -1, ia);
          put(1, tail, 1, ia);
          put(2, head, -1, ib);
          put(3, head, 1, ib);
          q++;
        }
      }
      geo.setDrawRange(0, q * 6);
      if (q > 0) {
        posAttr.needsUpdate = true;
        colAttr.needsUpdate = true;
      }
      mesh.visible = q > 0;
    },
    dispose() {
      geo.dispose();
      mat.dispose();
    },
  };
}
