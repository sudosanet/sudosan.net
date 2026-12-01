/**
 * Meteors (SPEC §5.4 + user request 2026-12-01: rare sporadic meteors, physically plausible).
 * Off under reduced motion, in daylight/bright twilight and in the airless daytime sky.
 *
 * Sources
 *   showers   `meteor-showers.json`: ZHR(t) = ZHR · 10^(−0.25·|t − peak| [d]) inside the IMO
 *             activity window; radiant with daily drift; V∞ and population index r per shower.
 *   sporadic  always: whole-sky hourly rate 3 (evening) … 10 (pre-dawn), following the altitude of
 *             the apex of Earth's way (ecliptic longitude λ☉ − 90°). Radiants are drawn on the
 *             sphere weighted toward the apex; apex meteors are fast (≈ 55–70 km/s), the rest
 *             slow (≈ 20–35 km/s). r = 3.0.
 *   Rate drawn in the VIEW = min(VIEW_BOOST · hourly rate · sin(radiant alt)⁺ · r^(lim − 6.5),
 *   MAX_PER_HOUR), with lim the photographic limit the stars are drawn with (naked-eye limit +
 *   PHOTO_BOOST · darkness): the whole-sky rate concentrated into the view and multiplied so a
 *   visitor sees one within a minute or two on a dark night (user decision 2026-12-02; the
 *   natural rate, ≈ 0.5 clearly visible per hour in the evening, is never seen in a visit).
 *   Twilight and the Moon act only through lim (no extra darkness factor).
 *
 * Physics of one meteor (flat-Earth geometry, ablation height H ≈ 100 km)
 *   distance      D = H / sin(alt)  (≤ 1000 km)
 *   angular speed ω = v · sin ε / D   (ε = angle from the radiant)  → 3…40 °/s
 *   luminous path ℓ = 10…40 km (longer for brighter / slower)      → duration ℓ / v ≈ 0.2…2 s
 *   magnitude     drawn from P(m) ∝ r^m on [−4, lim]; + extinction K_V(X − 1) + 5·log10(D/100)
 *   light curve   I(f) ∝ f^1.6 (1 − f)^1.0 (peaks ≈ 60 % along the path), plus rare terminal flares
 *   colour        slow: Na-orange tint; fast: Mg/O green-blue tint; brighter ⇒ more colour
 *   train         meteors brighter than −1 leave a faint green persistent train (≈ 1–2.5 s) that
 *                 widens as it fades
 * Rendering: tapered quads (≤ MAX_LIVE meteors × SEG) in one dynamic BufferGeometry (additive),
 * with a Gaussian cross-profile so the head reads as a moving point, not a ribbon.
 */
import * as Astronomy from "astronomy-engine";
import { attribute, exp, vec4 } from "three/tsl";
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
import { DEG } from "../astro/coords";
import type { SkyFrame } from "../astro/types";
import type { MeteorShower, MeteorShowersFile } from "../events/types";
import { K_V, PHOTO_BOOST, pxPerRadian, thresholdPeak } from "./psf";
import type { FrameContext, Layer } from "./types";
import { SKY_RADIUS } from "./types";

const DAY = 86_400_000;
const B_PER_DAY = 0.25;
const MAX_LIVE = 6;
const SEG = 14; // wake quads per streak
/** Quad budget: a burning meteor uses SEG + 1 (head + wake), a train ≤ SEG. */
const MAX_QUADS = MAX_LIVE * (SEG + 1);
const TRAIN_COLOR: [number, number, number] = [0.55, 1.15, 0.8];
const H_KM = 100;
const SPORADIC_R = 3.0;
/** Display exaggeration of the meteor rate (see header). */
const VIEW_BOOST = 5;
/** Cap on the spawn rate in view (a shower peak would otherwise reach thousands per hour). */
const MAX_PER_HOUR = 1200;

/** The strongest shower active at `date`, with its current ZHR and radiant (J2000, deg). */
export function activeShower(
  file: MeteorShowersFile,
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

/** Sporadic whole-sky hourly rate from the apex altitude (deg): ≈ 3 in the evening, 10 at dawn. */
export function sporadicHourlyRate(apexAltDeg: number): number {
  const k = (1 + Math.sin(apexAltDeg * DEG)) / 2;
  return 3 + 7 * k ** 1.5;
}

/** Observer–meteor distance (km) for a meteor at altitude `altDeg` (flat Earth, H = 100 km). */
export function meteorDistanceKm(altDeg: number): number {
  return Math.min(1000, H_KM / Math.max(Math.sin(altDeg * DEG), 0.1));
}

/** Angular speed (deg/s) of a meteor of speed v (km/s), ε° from its radiant, at altitude alt°. */
export function meteorAngularSpeed(vKms: number, epsDeg: number, altDeg: number): number {
  return (vKms * Math.sin(epsDeg * DEG)) / meteorDistanceKm(altDeg) / DEG;
}

/** Normalised light curve (0 at both ends, 1 at the peak ≈ 0.62 along the path). */
export function meteorLightCurve(f: number): number {
  if (f <= 0 || f >= 1) return 0;
  const a = 1.6;
  const b = 1.0;
  const fp = a / (a + b);
  const norm = fp ** a * (1 - fp) ** b;
  return (f ** a * (1 - f) ** b) / norm;
}

/** Head colour (linear RGB, luminance ≈ 1) from speed (km/s) and peak magnitude. */
export function meteorColor(vKms: number, mag: number): [number, number, number] {
  // 0 = slow (Na orange) … 1 = fast (Mg/O green-blue).
  const t = Math.min(1, Math.max(0, (vKms - 25) / 40));
  const slow: [number, number, number] = [1.18, 0.95, 0.62];
  const fast: [number, number, number] = [0.82, 1.06, 1.05];
  // Bright meteors show their colour; faint ones read white.
  const sat = Math.min(1, Math.max(0.15, (2.5 - mag) / 5));
  const c = slow.map((s, i) => s + (fast[i] - s) * t) as [number, number, number];
  return c.map((x) => 1 + (x - 1) * sat) as [number, number, number];
}

interface Live {
  p0: Vector3; // world unit vector at the start of the luminous path
  axis: Vector3; // rotation axis (radiant × p0), unit
  lengthRad: number;
  duration: number;
  age: number;
  peak: number; // scene-linear peak of the head
  color: [number, number, number];
  /** Tail length as a fraction of the path (visual persistence ≈ 0.25 s of motion). */
  tailFrac: number;
  flare: number; // 0 or the fraction where a terminal flare happens
  train: boolean;
  trainAge: number; // < 0 while the meteor is still burning
  trainLife: number;
}

export function createMeteors(showers: Promise<MeteorShowersFile | null>): Layer {
  // Dev hook (like ?skytime): ?skymeteors=N multiplies all rates, for visual checks.
  const devBoost = (() => {
    try {
      const v = Number(new URLSearchParams(location.search).get("skymeteors"));
      return Number.isFinite(v) && v > 0 ? Math.min(v, 2000) : 1;
    } catch {
      return 1;
    }
  })();
  let file: MeteorShowersFile | null = null;
  void showers.then((f) => {
    file = f;
  });

  const verts = MAX_QUADS * 4;
  const pos = new Float32Array(verts * 3);
  const col = new Float32Array(verts * 3);
  const across = new Float32Array(verts);
  const idx = new Uint16Array(MAX_QUADS * 6);
  for (let q = 0; q < MAX_QUADS; q++) {
    const v = q * 4;
    idx.set([v, v + 1, v + 2, v + 2, v + 1, v + 3], q * 6);
    across.set([-1, 1, -1, 1], v);
  }
  const geo = new BufferGeometry();
  const posAttr = new BufferAttribute(pos, 3).setUsage(DynamicDrawUsage);
  const colAttr = new BufferAttribute(col, 3).setUsage(DynamicDrawUsage);
  geo.setAttribute("position", posAttr);
  geo.setAttribute("meteorColor", colAttr);
  geo.setAttribute("meteorAcross", new BufferAttribute(across, 1));
  geo.setIndex(new BufferAttribute(idx, 1));
  geo.setDrawRange(0, 0);

  const mat = new MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: AdditiveBlending,
  });
  const a = attribute("meteorAcross", "float") as unknown as Node<"float">;
  // Gaussian cross-profile (σ ≈ 0.38 of the half-width): a thin bright core with soft sides.
  const profile = exp(a.mul(a).mul(-3.5));
  mat.colorNode = vec4(
    (attribute("meteorColor", "vec3") as unknown as Node<"vec3">).mul(profile),
    1,
  );
  const mesh = new Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 23;
  mesh.name = "meteors";

  const live: Live[] = [];
  const m4 = new Matrix4();
  const radiant = new Vector3();
  const apex = new Vector3();
  const tmp = new Vector3();
  const head = new Vector3();
  const tail = new Vector3();
  const side = new Vector3();

  // Quad writer (hoisted: no closures allocated per frame). `q` / `pxRad` are set by update().
  let q = 0;
  let pxRad = 1;
  let qc: [number, number, number] = TRAIN_COLOR;
  const put = (k: number, p: Vector3, w: number, sgn: number, inten: number) => {
    const v = q * 4;
    const off = (w / pxRad) * SKY_RADIUS * sgn;
    pos[(v + k) * 3] = p.x * SKY_RADIUS * 0.998 + side.x * off;
    pos[(v + k) * 3 + 1] = p.y * SKY_RADIUS * 0.998 + side.y * off;
    pos[(v + k) * 3 + 2] = p.z * SKY_RADIUS * 0.998 + side.z * off;
    col[(v + k) * 3] = inten * qc[0];
    col[(v + k) * 3 + 1] = inten * qc[1];
    col[(v + k) * 3 + 2] = inten * qc[2];
  };
  const quad = (
    pa: Vector3,
    pb: Vector3,
    ia: number,
    ib: number,
    wa: number,
    wb: number,
    c: [number, number, number],
  ) => {
    if (q >= MAX_QUADS) return;
    side.crossVectors(pb, tmp.subVectors(pb, pa)).normalize();
    qc = c;
    put(0, pa, wa, -1, ia);
    put(1, pa, wa, 1, ia);
    put(2, pb, wb, -1, ib);
    put(3, pb, wb, 1, ib);
    q++;
  };

  const ndc = new Vector3();
  let apexAt = Number.NaN;

  const eqjDir = (raDeg: number, decDeg: number, out: Vector3) =>
    out
      .set(
        Math.cos(decDeg * DEG) * Math.cos(raDeg * DEG),
        Math.cos(decDeg * DEG) * Math.sin(raDeg * DEG),
        Math.sin(decDeg * DEG),
      )
      .applyMatrix4(m4)
      .normalize();

  /** Apex of Earth's way (EQJ unit vector), refreshed every 10 sim minutes. */
  const apexEqj = new Vector3();
  const updateApex = (date: Date) => {
    const t = date.getTime();
    if (Math.abs(t - apexAt) < 600_000) return;
    apexAt = t;
    // λ☉ − 90° on the true ecliptic of date (β = 0) → J2000 equatorial.
    const l = (Astronomy.SunPosition(date).elon - 90) * DEG;
    const time = Astronomy.MakeTime(date);
    const v = Astronomy.RotateVector(
      Astronomy.Rotation_ECT_EQJ(time),
      new Astronomy.Vector(Math.cos(l), Math.sin(l), 0, time),
    );
    apexEqj.set(v.x, v.y, v.z);
  };

  /**
   * `lim`: photographic limit meteors are drawn to; `limEye`: the naked-eye limit, which sets the
   * visibility threshold exactly as for the stars (psf.updatePointUniforms).
   */
  const spawn = (
    ctx: FrameContext,
    rad: Vector3,
    vKms: number,
    r: number,
    lim: number,
    limEye: number,
  ): void => {
    // Random point in view (NDC → world direction).
    ndc.set(Math.random() * 2 - 1, Math.random() * 2 - 1, 0.5).unproject(ctx.camera);
    const p0 = ndc.clone().sub(ctx.camera.position).normalize();
    const altDeg = Math.asin(Math.min(1, Math.max(-1, p0.y))) / DEG;
    if (altDeg < 4) return;
    const eps = Math.acos(Math.min(1, Math.max(-1, p0.dot(rad))));
    if (eps < 3 * DEG) return;
    const axis = tmp.crossVectors(rad, p0).normalize().clone();
    const D = meteorDistanceKm(altDeg);
    // Magnitude from the population index on [−4, lim] (inverse CDF of P(m) ∝ r^m).
    const lr = Math.log(r);
    const lo = -4;
    const hi = Math.min(5, lim);
    const u = Math.random();
    const mAbs = Math.log(Math.exp(lr * lo) + u * (Math.exp(lr * hi) - Math.exp(lr * lo))) / lr;
    const X = 1 / Math.max(Math.sin(altDeg * DEG), 0.05);
    const m = mAbs + K_V * (Math.min(X, 20) - 1) + 5 * Math.log10(D / H_KM);
    if (m > lim) return;
    // Luminous path: brighter and slower meteors penetrate further.
    const pathKm =
      Math.min(45, 12 + Math.random() * 14 + Math.max(0, 2 - mAbs) * 4) * (vKms < 35 ? 1.2 : 1);
    const duration = pathKm / vKms;
    const omega = meteorAngularSpeed(vKms, eps / DEG, altDeg) * DEG; // rad/s
    let lengthRad = omega * duration;
    // Keep the path above the horizon.
    for (let k = 0; k < 4; k++) {
      head.copy(p0).applyAxisAngle(axis, lengthRad);
      if (head.y > Math.sin(1 * DEG)) break;
      lengthRad *= 0.6;
    }
    const peak = Math.min(thresholdPeak(limEye) * 10 ** (0.4 * (lim - m)) * 0.6, 10);
    live.push({
      p0,
      axis,
      lengthRad,
      duration: Math.max(0.15, duration),
      age: 0,
      peak,
      color: meteorColor(vKms, m),
      tailFrac: Math.min(0.6, 0.25 / Math.max(0.15, duration)),
      flare: Math.random() < 0.15 ? 0.7 + Math.random() * 0.25 : 0,
      train: m < -1,
      trainAge: -1,
      trainLife: 1 + Math.min(1.5, (-1 - m) * 0.5),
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
      const enabled = !ctx.reducedMotion && frame.darkness > 0.3 && frame.airless < 0.5;
      m4.fromArray(frame.eqjToHor);
      if (enabled && live.length < MAX_LIVE) {
        const limEye = frame.limitingMag;
        const lim = limEye + PHOTO_BOOST * frame.darkness;
        const chance = (perHour: number) =>
          Math.random() < (Math.min(perHour * VIEW_BOOST, MAX_PER_HOUR) * devBoost * dt) / 3600;
        // Showers.
        const a = file ? activeShower(file, frame.date) : null;
        if (a) {
          eqjDir(a.ra, a.dec, radiant);
          const sinAlt = radiant.y;
          if (sinAlt > 0) {
            const perHour = a.zhr * sinAlt * a.shower.r ** (lim - 6.5);
            if (chance(perHour))
              spawn(ctx, radiant.clone(), a.shower.velocity, a.shower.r, lim, limEye);
          }
        }
        // Sporadics.
        updateApex(frame.date);
        apex.copy(apexEqj).applyMatrix4(m4).normalize();
        const apexAlt = Math.asin(Math.min(1, Math.max(-1, apex.y))) / DEG;
        const perHour = sporadicHourlyRate(apexAlt) * SPORADIC_R ** (lim - 6.5);
        if (chance(perHour)) {
          // Radiant: random on the sphere, weighted toward the apex; must be above −10°.
          for (let k = 0; k < 8; k++) {
            const z = Math.random() * 2 - 1;
            const ph = Math.random() * 2 * Math.PI;
            const s = Math.sqrt(1 - z * z);
            radiant.set(s * Math.cos(ph), z, s * Math.sin(ph));
            const c = radiant.dot(apex);
            if (radiant.y < Math.sin(-10 * DEG) || Math.random() > (1 + c) / 2) continue;
            const w = ((1 + c) / 2) ** 2;
            const v = 20 + 45 * w + (Math.random() - 0.5) * 10;
            // Radiant below the horizon still works (meteors climb up from it).
            spawn(ctx, radiant.clone(), Math.min(71, Math.max(12, v)), SPORADIC_R, lim, limEye);
            break;
          }
        }
      }

      // Age + build quads.
      pxRad = pxPerRadian(ctx);
      q = 0;
      for (let i = live.length - 1; i >= 0; i--) {
        const l = live[i];
        l.age += dt;
        if (l.age >= l.duration) {
          if (l.train) l.trainAge = l.age - l.duration;
          if (!l.train || l.trainAge >= l.trainLife) live.splice(i, 1);
        }
      }
      for (const l of live) {
        if (l.age < l.duration) {
          const f = l.age / l.duration;
          let env = meteorLightCurve(f);
          if (l.flare && f > l.flare) env *= 1 + 2.5 * Math.exp(-(((f - l.flare) / 0.04) ** 2));
          const headI = l.peak * env;
          // Head width grows a little with brightness (CSS px half-width at the head).
          const wHead = 0.9 + 0.2 * Math.log2(Math.max(headI * 4, 1));
          const fTail = Math.max(0, f - l.tailFrac);
          // Rounded head: a short lead past the head that fades out (no square front edge).
          const lead = Math.min(0.02, (wHead * 1.4) / pxRad / Math.max(l.lengthRad, 1e-4));
          along(l, f, tail);
          along(l, Math.min(1, f + lead), head);
          quad(tail, head, headI, 0, wHead, wHead * 0.4, l.color);
          for (let s = 0; s < SEG; s++) {
            const fa = fTail + ((f - fTail) * s) / SEG;
            const fb = fTail + ((f - fTail) * (s + 1)) / SEG;
            along(l, fa, tail);
            along(l, fb, head);
            // Wake fades roughly exponentially behind the head and tapers.
            const ka = (s / SEG) ** 1.6;
            const kb = ((s + 1) / SEG) ** 1.6;
            quad(
              tail,
              head,
              headI * ka,
              headI * kb,
              wHead * (0.55 + 0.45 * ka),
              wHead * (0.55 + 0.45 * kb),
              l.color,
            );
          }
        } else if (l.trainAge >= 0) {
          // Persistent train along the path: fades, widens (diffusion).
          const k = l.trainAge / l.trainLife;
          const inten = l.peak * 0.012 * (1 - k) ** 1.5;
          const w = 1.2 + 4 * k;
          const n = Math.min(SEG, 8);
          for (let s = 0; s < n; s++) {
            const fa = 0.25 + (0.7 * s) / n;
            const fb = 0.25 + (0.7 * (s + 1)) / n;
            along(l, fa, tail);
            along(l, fb, head);
            const ia = inten * meteorLightCurve(fa);
            const ib = inten * meteorLightCurve(fb);
            quad(tail, head, ia, ib, w, w, TRAIN_COLOR);
          }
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
