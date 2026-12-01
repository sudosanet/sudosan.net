/**
 * Live 3D layer for the animated work covers: the RingoMate mascot (Tsukuyomi-chan, つくよみちゃん
 * 公式3Dモデル タイプA, © Rei Yumesaki — terms https://tyc.rei-yumesaki.net/material/avatar/3d-a/)
 * rendered with three-vrm on top of the SVG cover, which stays as the poster / no-JS /
 * reduced-motion fallback.
 *
 *   "dance"   (RingoMate): dances on the beat, then talks while the SVG chat bubble is up.
 *   "measure" (pic2meas):  stands in a relaxed A-pose; a 2D overlay scans her, detects her and
 *                          draws dimension lines whose values are measured from the model's own
 *                          skeleton (height, shoulder width, arm and leg length) — the model's
 *                          proportions, not an official character profile.
 *
 * Loaded lazily (dynamic import) as the works section approaches; one shared renderer and one
 * model download for both covers, rendering (≈ 30 fps) only the covers on screen. Motion adapted from sudosanet/ringomate-site
 * (src/scripts/poses.ts, Apache-2.0, same author). three-vrm 3.6.0 is patched for three r187
 * (patches/@pixiv__three-vrm@3.6.0.patch, as in ringomate-site).
 */
import {
  MToonMaterialLoaderPlugin,
  type VRM,
  type VRMHumanBoneName,
  VRMLoaderPlugin,
  VRMUtils,
} from "@pixiv/three-vrm";
import { MToonNodeMaterial } from "@pixiv/three-vrm/nodes";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import * as THREE from "three/webgpu";
import { precompile } from "../lib/precompile";

const MODEL = "/models/tsukuyomi.vrm.gz"; // pre-gzipped by scripts/fetch-tsukuyomi.ts
const LOOP_MS = 8000;
const BPM = 142;
const S = Math.sin;
const TAU = Math.PI * 2;
const pulse = (x: number) => Math.max(0, S(x)) ** 2;
const tri = (x: number) => 1 - Math.abs((((x % 2) + 2) % 2) - 1);

type Rot = [number, number, number];
type Bones = Partial<Record<VRMHumanBoneName, Rot>>;
type Pose = { bones: Bones; hipsY?: number; hipsX?: number; face?: Record<string, number> };

// ---- poses (from ringomate-site/src/scripts/poses.ts) ------------------------------------------
function base(t: number, energy = 1): Bones {
  const shift = S(t * 1.3) * energy;
  return {
    hips: [0, 0.08 * S(t * 0.6) * energy, 0.035 * shift],
    spine: [0.025 * S(t * 2.1), 0, -0.03 * shift],
    chest: [0.02 * S(t * 2.1), 0.05 * S(t * 0.6 + 1) * energy, -0.02 * shift],
    neck: [0, 0.12 * S(t * 0.45) * energy, 0],
    head: [0.04 * S(t * 0.9), 0.1 * S(t * 0.33 + 2) * energy, 0.06 * S(t * 0.8) + 0.04 * shift],
    leftUpperArm: [0.05 * S(t * 1.3), 0, 1.22 - 0.04 * S(t * 2.1)],
    leftLowerArm: [0, -0.15 - 0.05 * S(t * 1.3), 0.1],
    rightUpperArm: [0.05 * S(t * 1.3 + 1), 0, -1.22 + 0.04 * S(t * 2.1)],
    rightLowerArm: [0, 0.15 + 0.05 * S(t * 1.3 + 1), -0.1],
    leftUpperLeg: [0, 0, 0.03 * Math.max(0, -shift)],
    rightUpperLeg: [0, 0, -0.03 * Math.max(0, shift)],
  };
}
function step(phase: number, lift = 0.35): Bones {
  const l = pulse(phase * TAU);
  const r = pulse(phase * TAU + Math.PI);
  return {
    leftUpperLeg: [lift * l, 0, 0.04],
    leftLowerLeg: [-lift * 2 * l, 0, 0],
    leftFoot: [lift * l, 0, 0],
    rightUpperLeg: [lift * r, 0, -0.04],
    rightLowerLeg: [-lift * 2 * r, 0, 0],
    rightFoot: [lift * r, 0, 0],
  };
}
function dance(t: number, b: number): Pose {
  const beat = TAU * b;
  const beats = (t * BPM) / 60;
  const move = Math.floor(beats / 4) % 4;
  const on = pulse(beat / 2 + Math.PI / 2);
  const bones: Bones = {
    ...step(beats / 2, 0.3),
    hips: [0, 0.25 * S((beats * Math.PI) / 4), 0.08 * S(beat / 2)],
    spine: [-0.06 * on, 0, -0.1 * S(beat / 2)],
    chest: [0, -0.18 * S((beats * Math.PI) / 4), 0.05 * S(beat / 2)],
    neck: [-0.1 * on, 0, 0],
    head: [-0.06 * on, 0, 0.14 * S(beat / 2)],
  };
  if (move === 0)
    Object.assign(bones, {
      leftUpperArm: [0.3, 0, 0.2 + 0.8 * tri(beats)],
      leftLowerArm: [0, -1.4, 0],
      rightUpperArm: [0.3, 0, -0.2 - 0.8 * tri(beats + 1)],
      rightLowerArm: [0, 1.4, 0],
    });
  if (move === 1)
    Object.assign(bones, {
      leftUpperArm: [0.7, -0.5 * on, 1.0],
      leftLowerArm: [0, -1.2 - 0.3 * on, 0],
      rightUpperArm: [0.7, 0.5 * on, -1.0],
      rightLowerArm: [0, 1.2 + 0.3 * on, 0],
    });
  if (move === 2)
    Object.assign(bones, {
      leftUpperArm: [0, 0, -0.9 + 0.35 * S(beat / 2)],
      leftLowerArm: [0, 0, -0.3],
      rightUpperArm: [0, 0, 0.9 + 0.35 * S(beat / 2)],
      rightLowerArm: [0, 0, 0.3],
    });
  if (move === 3)
    Object.assign(
      bones,
      Math.floor(beats / 2) % 2
        ? {
            rightUpperArm: [0, 0, 0.5],
            rightLowerArm: [0, 0, 0.2],
            leftUpperArm: [0.2, 0, 1.1],
            leftLowerArm: [0, -1.4, 0],
          }
        : {
            leftUpperArm: [0, 0, -0.5],
            leftLowerArm: [0, 0, -0.2],
            rightUpperArm: [0.2, 0, -1.1],
            rightLowerArm: [0, 1.4, 0],
          },
    );
  return {
    bones,
    hipsY: -0.04 * on,
    hipsX: 0.04 * S((beats * Math.PI) / 2),
    face: { happy: 0.5 + 0.4 * on },
  };
}
function talk(t: number): Pose {
  const g = S(t * 2.2);
  const nod = pulse(t * 4.4);
  return {
    bones: {
      ...base(t, 1.1),
      leftUpperArm: [0.35 + 0.15 * Math.max(0, g), -0.2 * Math.max(0, g), 1.1],
      leftLowerArm: [0, -1.1 - 0.4 * Math.max(0, g), 0],
      rightUpperArm: [0.35 + 0.15 * Math.max(0, -g), 0.2 * Math.max(0, -g), -1.1],
      rightLowerArm: [0, 1.1 + 0.4 * Math.max(0, -g), 0],
      head: [-0.1 * nod, 0.12 * S(t * 0.7), 0.08 * S(t * 1.1)],
    },
    face: { happy: 0.35 + 0.2 * S(t * 0.9) },
  };
}
/** Relaxed A-pose for measuring: arms away from the body, barely moving. */
function stand(t: number): Pose {
  const bones = base(t, 0.25);
  bones.leftUpperArm = [0, 0, 0.95];
  bones.rightUpperArm = [0, 0, -0.95];
  bones.leftLowerArm = [0, -0.05, 0];
  bones.rightLowerArm = [0, 0.05, 0];
  bones.leftUpperLeg = [0, 0, 0.05];
  bones.rightUpperLeg = [0, 0, -0.05];
  return { bones, face: { relaxed: 0.3 } };
}

const BONES: VRMHumanBoneName[] = [
  "hips",
  "spine",
  "chest",
  "neck",
  "head",
  "leftUpperArm",
  "leftLowerArm",
  "leftHand",
  "rightUpperArm",
  "rightLowerArm",
  "rightHand",
  "leftUpperLeg",
  "leftLowerLeg",
  "leftFoot",
  "rightUpperLeg",
  "rightLowerLeg",
  "rightFoot",
];

export interface CoverController {
  setVisible(on: boolean): void;
}

// ---- shared engine: one renderer and one model download for every cover ---------------------------
// Each cover keeps its own scene, camera and VRM instance; the shared renderer draws them in turn
// into an offscreen canvas that is copied onto the cover's visible 2D canvas (≈ 30 fps, only for
// covers on screen). Halves GPU setup and shader compilation compared with one renderer each.
interface Engine {
  renderer: THREE.WebGPURenderer;
  model: Promise<ArrayBuffer>;
  covers: Set<{ tick: (t: number, dt: number) => void; visible: () => boolean }>;
}
let enginePromise: Promise<Engine> | null = null;

function engine(): Promise<Engine> {
  enginePromise ??= (async () => {
    // Start the download first: it overlaps with the renderer setup.
    const model = fetch(MODEL).then(async (r) => {
      if (!r.ok || !r.body) throw new Error(`model HTTP ${r.status}`);
      const buf = await r.arrayBuffer();
      const b = new Uint8Array(buf, 0, 2);
      // Inflate unless something upstream already did (Content-Encoding: gzip).
      if (b[0] !== 0x1f || b[1] !== 0x8b) return buf;
      const stream = new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip"));
      return new Response(stream).arrayBuffer();
    });
    // Awaited by each cover; if the renderer below fails first, nobody does — keep that
    // rejection from surfacing as unhandled (the covers fall back to their SVG art).
    model.catch(() => {});
    const canvas = document.createElement("canvas");
    const renderer = new THREE.WebGPURenderer({
      canvas,
      alpha: true,
      antialias: true,
      forceWebGL: !("gpu" in navigator),
      powerPreference: "low-power",
    });
    await renderer.init();
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
    renderer.setClearColor(0x000000, 0);
    renderer.toneMapping = THREE.NoToneMapping;
    const e: Engine = { renderer, model, covers: new Set() };
    const clock = new THREE.Timer();
    let skip = false;
    renderer.setAnimationLoop(() => {
      skip = !skip;
      // ≈ 30 fps is plenty for a card; nothing while hidden or under the sky viewer.
      if (skip || document.hidden || document.documentElement.classList.contains("sky-explore"))
        return;
      clock.update();
      const dt = Math.min(clock.getDelta(), 1 / 15);
      const t = clock.getElapsed();
      for (const c of e.covers) if (c.visible()) c.tick(t, dt);
    });
    return e;
  })();
  return enginePromise;
}

/** Warm up (renderer + model download) before any cover is on screen. */
export function preload(): void {
  void engine().catch(() => {});
}

/**
 * Start the live layer for a `.cover-wrap[data-vrm]` element. Resolves once the first frame is
 * drawn (the wrap then gets `.vrm-ready`). Throws if the model or renderer is unavailable — the
 * caller then marks the wrap `.vrm-off` and the SVG art comes back.
 */
export async function startCover(wrap: HTMLElement): Promise<CoverController> {
  const mode = wrap.dataset.vrm === "measure" ? "measure" : "dance";
  const out = wrap.querySelector<HTMLCanvasElement>("canvas.cover-3d");
  const svg = wrap.querySelector<SVGSVGElement>("svg.cover");
  const ctx = out?.getContext("2d") ?? null;
  if (!out || !svg || !ctx) throw new Error("cover: missing canvas");
  const eng = await engine();
  const { renderer } = eng;

  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xffffff, 0xcfe7df, 2.0));
  const key = new THREE.DirectionalLight(0xffffff, 1.4);
  key.position.set(0.6, 1.4, 2);
  scene.add(key);
  // Cyan rim from behind, to sit in the instrument-panel palette.
  const rim = new THREE.DirectionalLight(0x7fe3c4, 1.2);
  rim.position.set(-1.2, 1.2, -1.5);
  scene.add(rim);

  const loader = new GLTFLoader();
  loader.register(
    (parser) =>
      new VRMLoaderPlugin(parser, {
        mtoonMaterialPlugin: new MToonMaterialLoaderPlugin(parser, {
          materialType: MToonNodeMaterial,
        }),
      }),
  );
  const gltf = await loader.parseAsync((await eng.model).slice(0), "/models/");
  const vrm: VRM = gltf.userData.vrm;
  VRMUtils.removeUnnecessaryVertices(gltf.scene);
  VRMUtils.combineSkeletons(gltf.scene);
  VRMUtils.rotateVRM0(vrm);
  vrm.scene.traverse((o) => {
    o.frustumCulled = false;
  });
  for (const j of vrm.springBoneManager?.joints ?? []) {
    if (!/skirt/i.test(j.bone.name)) continue;
    j.settings.dragForce = Math.max(j.settings.dragForce, 0.7);
    j.settings.stiffness = Math.max(j.settings.stiffness, 1.6);
    j.settings.gravityPower = Math.max(j.settings.gravityPower, 0.8);
  }
  scene.add(vrm.scene);

  const bone = (n: VRMHumanBoneName) => vrm.humanoid.getNormalizedBoneNode(n);
  const raw = (n: VRMHumanBoneName) => vrm.humanoid.getRawBoneNode(n);
  const hips = bone("hips") as THREE.Object3D;
  const hipsY = hips.position.y;
  const hipsX = hips.position.x;

  const q = new THREE.Quaternion();
  const eu = new THREE.Euler();
  const applyPose = (p: Pose, k: number) => {
    for (const n of BONES) {
      const r = p.bones[n] ?? [0, 0, 0];
      bone(n)?.quaternion.slerp(q.setFromEuler(eu.set(r[0], r[1], r[2])), k);
    }
  };
  vrm.scene.updateMatrixWorld(true);
  const headTop = new THREE.Box3().setFromObject(vrm.scene).max.y;
  const wp = (n: VRMHumanBoneName, out = new THREE.Vector3()) =>
    (raw(n) as THREE.Object3D).getWorldPosition(out);
  const height = wp("head").y + 0.12;
  // Settle into the measuring pose once to take the model's own measurements (metres).
  const measures = (() => {
    applyPose(stand(0), 1);
    vrm.update(0);
    vrm.scene.updateMatrixWorld(true);
    const arm =
      wp("rightUpperArm").distanceTo(wp("rightLowerArm")) +
      wp("rightLowerArm").distanceTo(wp("rightHand"));
    const leg =
      wp("rightUpperLeg").distanceTo(wp("rightLowerLeg")) +
      wp("rightLowerLeg").distanceTo(wp("rightFoot")) +
      wp("rightFoot").y;
    return {
      height: headTop,
      shoulder: wp("leftUpperArm").distanceTo(wp("rightUpperArm")),
      arm,
      leg,
    };
  })();

  // Framing: the whole body (with room for raised hands and hops) inside the area the SVG layout
  // leaves for her — below the RingoMate menu bar, inside the pic2meas photo frame.
  const camera = new THREE.PerspectiveCamera(24, 1, 0.1, 20);
  const centreX = mode === "dance" ? 0.27 : 0.39; // fraction of the cover width
  const fit = mode === "dance" ? 1.55 : 1.6; // vertical room around the body
  const lookY = height * 0.52;
  let W = 0;
  let H = 0;
  const frame = () => {
    const r = out.getBoundingClientRect();
    if (!r.width || !r.height) return;
    W = r.width;
    H = r.height;
    const dpr = Math.min(devicePixelRatio, 1.75);
    out.width = Math.round(W * dpr);
    out.height = Math.round(H * dpr);
    camera.aspect = W / H;
    const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
    camera.position.set(0, lookY + 0.05, (height * fit) / (2 * tan));
    camera.lookAt(0, lookY, 0);
    // Shift the view so the body lands at `centreX` of the width (and a little low).
    camera.setViewOffset(
      W,
      H,
      (0.5 - centreX) * W,
      mode === "dance" ? -0.03 * H : -0.035 * H,
      W,
      H,
    );
    camera.updateProjectionMatrix();
  };
  new ResizeObserver(frame).observe(out);
  frame();

  // Loop phase from the SVG cover's own CSS animations, so canvas and SVG stay in step.
  const anim = svg.getAnimations({ subtree: true }).find((a) => {
    const d = a.effect?.getComputedTiming().duration;
    return typeof d === "number" && Math.abs(d - LOOP_MS) < 1;
  });
  const t0 = performance.now();
  const phaseMs = () => {
    const ct = anim?.currentTime;
    const v = typeof ct === "number" ? ct : performance.now() - t0;
    return ((v % LOOP_MS) + LOOP_MS) % LOOP_MS;
  };

  const em = vrm.expressionManager;
  let nextBlink = 1.5;
  let visible = true;
  const draw = (t: number, dt: number) => {
    if (!W || !H) return;
    const ph = phaseMs() / LOOP_MS; // 0..1 through the 8 s loop
    let pose: Pose;
    if (mode === "dance") {
      // The bubble is up from 60 % to 94 % of the loop (RingoMateCover.astro): talk then.
      pose = ph > 0.58 && ph < 0.94 ? talk(t) : dance(t, ((t * BPM) / 60) % 1);
    } else pose = stand(t);
    const k = 1 - Math.exp(-dt * 10);
    applyPose(pose, k);
    hips.position.y = THREE.MathUtils.lerp(hips.position.y, hipsY + (pose.hipsY ?? 0), k);
    hips.position.x = THREE.MathUtils.lerp(hips.position.x, hipsX + (pose.hipsX ?? 0), k);
    if (em) {
      for (const f of ["happy", "relaxed"])
        if (em.getExpression(f))
          em.setValue(f, THREE.MathUtils.lerp(em.getValue(f) ?? 0, pose.face?.[f] ?? 0, k));
      if (t > nextBlink) nextBlink = t + 2 + Math.random() * 3;
      const b = nextBlink - t < 0.15 ? Math.sin(((nextBlink - t) / 0.15) * Math.PI) : 0;
      em.setValue("blink", b);
      const talking = mode === "dance" && ph > 0.73 && ph < 0.9;
      em.setValue("aa", talking ? Math.max(0, Math.sin(t * 17)) * 0.6 : 0);
    }
    vrm.update(dt);
    const size = renderer.getSize(sizeTmp);
    if (size.x !== W || size.y !== H) renderer.setSize(W, H, false);
    renderer.render(scene, camera);
    ctx.clearRect(0, 0, out.width, out.height);
    ctx.drawImage(renderer.domElement, 0, 0, out.width, out.height);
    if (mode === "measure") drawMeasure(ctx, out, ph);
  };

  // ---- measuring overlay (drawn on the cover canvas over the model) -----------------------------
  // Scratch vectors: the overlay is drawn every frame of the measuring phase.
  const sizeTmp = new THREE.Vector2();
  const projTmp = new THREE.Vector3();
  const boneTmp = new THREE.Vector3();
  const proj = (v: THREE.Vector3) => {
    const p = projTmp.copy(v).project(camera);
    return [((p.x + 1) / 2) * out.width, ((1 - p.y) / 2) * out.height] as const;
  };
  const cyan = "#7fe3c4";
  const hi = "#b8f5e2";
  const fontStack = `"Share Tech Mono", "JetBrains Mono", ui-monospace, monospace`;
  const seg = (a: number, b: number, ph: number) => Math.min(1, Math.max(0, (ph - a) / (b - a)));
  function drawMeasure(c: CanvasRenderingContext2D, el: HTMLCanvasElement, ph: number) {
    const s = el.width / 320; // SVG user unit → px
    c.save();
    c.globalAlpha = ph > 0.96 ? 1 - (ph - 0.96) / 0.04 : 1;
    const top = proj(boneTmp.set(0, measures.height, 0));
    const foot = proj(boneTmp.set(0, 0, 0));
    const lS = proj(wp("leftUpperArm", boneTmp));
    const rS = proj(wp("rightUpperArm", boneTmp));
    const rH = proj(wp("rightHand", boneTmp));
    const lH = proj(wp("leftHand", boneTmp));
    const x0 = Math.min(rH[0], lH[0]) - 8 * s;
    const x1 = Math.max(rH[0], lH[0]) + 8 * s;
    const y0 = top[1] - 4 * s;
    const y1 = foot[1] + 2 * s;
    // 1) scan line (0–26 %)
    if (ph < 0.28) {
      const yy = 20 * s + seg(0, 0.26, ph) * 160 * s;
      const g = c.createLinearGradient(0, yy - 24 * s, 0, yy);
      g.addColorStop(0, "rgba(127,227,196,0)");
      g.addColorStop(1, "rgba(127,227,196,0.35)");
      c.fillStyle = g;
      c.fillRect(24 * s, yy - 24 * s, 200 * s, 24 * s);
    }
    // 2) detection brackets (28 % on; blink at 30–31 %)
    if (ph >= 0.28 && !(ph > 0.305 && ph < 0.32)) {
      c.strokeStyle = cyan;
      c.lineWidth = 1.4 * s;
      const L = 10 * s;
      c.beginPath();
      for (const [x, y, dx, dy] of [
        [x0, y0, 1, 1],
        [x1, y0, -1, 1],
        [x0, y1, 1, -1],
        [x1, y1, -1, -1],
      ] as const) {
        c.moveTo(x, y + dy * L);
        c.lineTo(x, y);
        c.lineTo(x + dx * L, y);
      }
      c.stroke();
      c.fillStyle = cyan;
      c.font = `${7.5 * s}px ${fontStack}`;
      c.fillText("PERSON 0.98", x0 + 13 * s, y0 + 8 * s);
    }
    // 3) dimension lines draw in turn (36–64 %)
    const line = (a: readonly [number, number], b: readonly [number, number], f: number) => {
      if (f <= 0) return;
      c.strokeStyle = hi;
      c.lineWidth = 1.2 * s;
      c.beginPath();
      c.moveTo(a[0], a[1]);
      c.lineTo(a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f);
      c.stroke();
      const nx = -(b[1] - a[1]);
      const ny = b[0] - a[0];
      const n = Math.hypot(nx, ny) || 1;
      for (const p of f >= 1 ? [a, b] : [a]) {
        c.beginPath();
        c.moveTo(p[0] - (nx / n) * 3 * s, p[1] - (ny / n) * 3 * s);
        c.lineTo(p[0] + (nx / n) * 3 * s, p[1] + (ny / n) * 3 * s);
        c.stroke();
      }
    };
    const hx = x1 + 6 * s;
    line([hx, y0 + 4 * s], [hx, y1 - 2 * s], seg(0.36, 0.44, ph)); // height
    line(rS, lS, seg(0.45, 0.51, ph)); // shoulders
    line(rS, rH, seg(0.52, 0.58, ph)); // arm
    const rHip = proj(wp("rightUpperLeg", boneTmp));
    const rFoot = proj(wp("rightFoot", boneTmp));
    line([rHip[0] - 10 * s, rHip[1]], [rFoot[0] - 10 * s, foot[1]], seg(0.58, 0.64, ph)); // leg
    // 4) readout (values appear as their line completes)
    const cm = (m: number) => `${(m * 100).toFixed(1)} cm`;
    const rows: [string, string, number][] = [
      ["H", cm(measures.height), 0.44],
      ["SH", cm(measures.shoulder), 0.51],
      ["ARM", cm(measures.arm), 0.58],
      ["LEG", cm(measures.leg), 0.64],
    ];
    rows.forEach(([k, v, at], i) => {
      if (ph < at) return;
      const y = (56 + i * 18) * s;
      c.fillStyle = "#6f8f86";
      c.font = `${7.5 * s}px ${fontStack}`;
      c.fillText(k, 236 * s, y);
      c.fillStyle = "#eafff8";
      c.font = `${10.5 * s}px ${fontStack}`;
      c.fillText(v, 256 * s, y);
    });
    c.restore();
  }

  const entry = { tick: draw, visible: () => visible };
  // Shaders in slices before the first draw (the SVG art stays up until .vrm-ready, as before).
  await precompile(renderer, scene, camera);
  draw(0, 1 / 30);
  eng.covers.add(entry);
  wrap.classList.add("vrm-ready");
  return {
    setVisible(on) {
      visible = on;
    },
  };
}
