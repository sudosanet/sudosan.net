/**
 * Stars (SPEC §5.4): ONE instanced draw (a `Sprite` with `.count = N` and a
 * `PointsNodeMaterial` — in three r187 WebGPU `Points` rasterise as 1 px, instanced sprites
 * are the supported way to draw sized points). Every per-star computation runs in TSL:
 *   proper motion → annual aberration → EQJ→HOR (3×3 of SkyFrame.eqjToHor) → Bennett /
 *   Sæmundsson refraction (mirrors the reference in astro/stars.ts exactly) →
 *   Kasten–Young airmass extinction + reddening → visibility vs limiting magnitude →
 *   scintillation → Gaussian core + Moffat halo PSF.
 * CPU per frame: one Matrix3, aberration β, years since J2000 and a few scalars.
 *
 * ─── Exposure / HDR model (shared by every layer) ────────────────────────────────────────
 * Scene values are linear sRGB fed to AgX at toneMappingExposure 1. Reference points
 * (measured through three's AgX + sRGB OETF):
 *   0.0027,0.0037,0.0064 → #020409   night background (atmosphere.ts NIGHT_BG)
 *   0.01 → 18/255,  0.1 → 100,  0.18 → 128,  1 → 202,  4 → 239,  16+ → 255
 * Point sources (stars, planets) use a threshold-relative photometric scale:
 *   Δ    = lim − (m + 0.2·(X − 1))     magnitudes above the current limit
 *   peak = T · 10^(0.4·Δ)             T = T_NIGHT (psf.ts) at lim 6.5 (night), so
 *          6.0 mag → ≈0.006 (just above the 0.004 background), 3 mag → 0.13,
 *          1 mag → 0.8 (bloom threshold 0.9), Sirius (−1.46) → ≈7.6 (bloom on `high`).
 *   T rises with sky brightness by half the limiting-magnitude change (partial adaptation):
 *   T = 0.005 · 10^(0.2·(6.5 − lim)). By day (lim −4) T ≈ 0.6, so Venus is a faint dot on a
 *   ≈0.3–0.5 blue sky and everything fainter than lim is faded out (no hard cut).
 * Extended sources: Moon lit highlands ≈ 2 (AgX ≈ 224, maria still readable), Sun disc
 * clamped to ≈ 40 (white, small), day zenith ≈ 0.3–0.5 (atmosphere gain), twilight in between.
 * The intro exposure (−4 EV → 0) shifts lim by 2.5·log10(exposure): brightest stars first.
 */
import {
  float,
  instancedBufferAttribute,
  max,
  normalize,
  radians,
  select,
  smoothstep,
  sqrt,
  tan,
  texture,
  uniform,
  vec2,
  vec3,
} from "three/tsl";
import type { Node } from "three/webgpu";
import {
  ClampToEdgeWrapping,
  DataTexture,
  DataUtils,
  Group,
  HalfFloatType,
  InstancedBufferAttribute,
  LinearFilter,
  LinearSRGBColorSpace,
  Matrix3,
  Matrix4,
  RGBAFormat,
  Sprite,
  Vector3,
} from "three/webgpu";
import { buildBlackbodyLUT, LUT_T_MAX, LUT_T_MIN } from "../astro/color";
import { MAS_TO_RAD } from "../astro/coords";
import { refractWorldDir } from "../astro/refraction";
import type { SkyFrame } from "../astro/types";
import type { DecodedStars } from "../data/stars-format";
import { SphereGrid } from "../explore/star-grid";
import { rayToEqj } from "./pick-util";
import {
  createPointSourceMaterial,
  createPointUniforms,
  eyeColor,
  updatePointUniforms,
} from "./psf";
import type { FrameContext, Layer, PickHit } from "./types";
import { SKY_RADIUS } from "./types";

type F = Node<"float">;
type V3 = Node<"vec3">;

const LUT_N = 256;

/** Blackbody LUT as a half-float 1D (N×1) texture, linear filtering, linear colour space. */
let sharedLut: DataTexture | null = null;

/** B−V/T → linear RGB lookup (one shared texture for every star layer; never disposed). */
export function blackbodyTexture(): DataTexture {
  if (sharedLut) return sharedLut;
  const f32 = buildBlackbodyLUT(LUT_N);
  const h = new Uint16Array(f32.length);
  for (let i = 0; i < f32.length; i++) h[i] = DataUtils.toHalfFloat(f32[i]);
  const tex = new DataTexture(h, LUT_N, 1, RGBAFormat, HalfFloatType);
  tex.magFilter = LinearFilter;
  tex.minFilter = LinearFilter;
  tex.wrapS = ClampToEdgeWrapping;
  tex.wrapT = ClampToEdgeWrapping;
  tex.colorSpace = LinearSRGBColorSpace;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  sharedLut = tex;
  return tex;
}

/** Ballesteros (2012) B−V → T, B−V clamped to [−0.4, 2.0] (as astro/color.ts). */
function bvToTemperature(bv: F): F {
  const x = bv.clamp(-0.4, 2.0).mul(0.92);
  return float(4600).mul(
    float(1)
      .div(x.add(1.7))
      .add(float(1).div(x.add(0.62))),
  );
}

/** Refraction (Bennett/Sæmundsson, astronomy-engine "normal") — see astro/stars.ts header. */
export function refractNode(w: V3): V3 {
  const h = w.y
    .clamp(-1, 1)
    .asin()
    .mul(180 / Math.PI);
  const hc = max(h, -1);
  const r0 = float(1.02)
    .div(tan(radians(hc.add(float(10.3).div(hc.add(5.11))))))
    .div(60);
  const r = select(h.lessThan(-1), r0.mul(h.add(90).div(89)), r0);
  const ha = radians(h.add(r));
  const lxz = max(sqrt(w.x.mul(w.x).add(w.z.mul(w.z))), 1e-6);
  const hz = vec2(w.x, w.z).div(lxz);
  return vec3(ha.cos().mul(hz.x), ha.sin(), ha.cos().mul(hz.y));
}

export interface StarsOptions {
  /** Explore-mode picking (off for the unnamed faint backdrop). Default true. */
  pickable?: boolean;
  name?: string;
}

export function createStars(data: DecodedStars, lut: DataTexture, opts: StarsOptions = {}): Layer {
  const pickable = opts.pickable ?? true;
  const n = data.count;
  const a0 = new Float32Array(n * 4); // x, y, z, mag
  const a1 = new Float32Array(n * 4); // bv, pmRa, pmDec, seed
  for (let i = 0; i < n; i++) {
    a0[i * 4] = data.positions[i * 3];
    a0[i * 4 + 1] = data.positions[i * 3 + 1];
    a0[i * 4 + 2] = data.positions[i * 3 + 2];
    a0[i * 4 + 3] = data.mag[i];
    a1[i * 4] = data.bv[i];
    a1[i * 4 + 1] = data.pmRa[i];
    a1[i * 4 + 2] = data.pmDec[i];
    // Deterministic per-star random (golden-ratio sequence) for scintillation phases.
    a1[i * 4 + 3] = (i * 0.6180339887) % 1;
  }
  const attr0 = instancedBufferAttribute(
    new InstancedBufferAttribute(a0, 4),
    "vec4",
  ) as unknown as Node<"vec4">;
  const attr1 = instancedBufferAttribute(
    new InstancedBufferAttribute(a1, 4),
    "vec4",
  ) as unknown as Node<"vec4">;

  const uM = uniform(new Matrix3());
  const uBeta = uniform(new Vector3());
  const uYears = uniform(0);
  const uTierLim = uniform(6.5);
  const pu = createPointUniforms();

  // Proper motion → aberration → EQJ→HOR → refraction (astro/stars.ts header, verbatim).
  const u0 = attr0.xyz;
  const mag = attr0.w;
  const rho = max(sqrt(u0.x.mul(u0.x).add(u0.y.mul(u0.y))), 1e-9);
  const eRa = vec3(u0.y.negate(), u0.x, float(0)).div(rho);
  const eDec = vec3(u0.z.negate().mul(u0.x).div(rho), u0.z.negate().mul(u0.y).div(rho), rho);
  const pm = eRa.mul(attr1.y).add(eDec.mul(attr1.z)).mul(uYears.mul(MAS_TO_RAD));
  const uPm = normalize(u0.add(pm));
  const uAb = normalize(uPm.add(uBeta));
  const w = normalize(uM.mul(uAb));
  const dir = refractNode(w);

  // Colour: B−V → T → blackbody LUT (log-T mapping of astro/color.ts lutCoord).
  const temp = bvToTemperature(attr1.x);
  const s = temp
    .div(LUT_T_MIN)
    .log()
    .div(Math.log(LUT_T_MAX / LUT_T_MIN))
    .clamp(0, 1);
  const lu = s
    .mul(LUT_N - 1)
    .add(0.5)
    .div(LUT_N);
  const bb = texture(lut, vec2(lu, 0.5)).level(float(0)).rgb as unknown as V3;

  // Tier star limit: smooth fade over the last 0.3 mag, the rest is not drawn (count cut).
  const tierFade = float(1).sub(smoothstep(uTierLim.sub(0.3), uTierLim.add(0.05), mag));

  const mat = createPointSourceMaterial(pu, {
    dir,
    mag,
    color: eyeColor(bb),
    seed: attr1.w,
    fade: tierFade,
    radius: SKY_RADIUS,
  });
  const sprite = new Sprite(mat);
  sprite.count = n;
  sprite.frustumCulled = false;
  sprite.renderOrder = 0;
  sprite.name = opts.name ?? "stars";

  // Catalogue is sorted brightest first → the tier limit is a prefix of the buffer.
  const countFor = (lim: number): number => {
    let lo = 0;
    let hi = n;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (data.mag[mid] <= lim + 0.05) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };

  const m4 = new Matrix4();
  let lastTier = Number.NaN;
  let grid: SphereGrid | null = null;
  const eqj = new Vector3();
  const hor = new Vector3();
  return {
    name: opts.name ?? "stars",
    object: sprite,
    update(frame: SkyFrame, ctx: FrameContext) {
      m4.fromArray(frame.eqjToHor);
      uM.value.setFromMatrix4(m4);
      uBeta.value.set(frame.aberrationBeta[0], frame.aberrationBeta[1], frame.aberrationBeta[2]);
      uYears.value = frame.yearsSinceJ2000;
      updatePointUniforms(pu, frame, ctx);
      const tl = ctx.tier.starLimitMag;
      if (tl !== lastTier) {
        lastTier = tl;
        uTierLim.value = tl;
        sprite.count = countFor(tl);
      }
      // Nothing to draw in full daylight (every star is below the limit).
      sprite.visible = pu.lim.value > (data.mag[0] ?? 0) - 1.5;
    },
    pick(ray, maxAngle, frame, ctx): PickHit | null {
      if (!pickable) return null;
      grid ??= new SphereGrid(data.positions);
      rayToEqj(ray, frame, eqj);
      // Pickable = currently drawn: brighter than the tier limit and the sky's limit.
      const lim = Math.min(ctx.tier.starLimitMag, pu.lim.value + 0.5);
      const hit = grid.nearest(
        eqj.x,
        eqj.y,
        eqj.z,
        maxAngle,
        (i) => data.mag[i] <= lim,
        // Prefer brighter stars when several are under the pointer.
        (i, a) => a / maxAngle + 0.08 * data.mag[i],
      );
      if (hit.index < 0) return null;
      const i = hit.index;
      m4.fromArray(frame.eqjToHor);
      hor
        .set(data.positions[i * 3], data.positions[i * 3 + 1], data.positions[i * 3 + 2])
        .applyMatrix4(m4)
        .normalize();
      return {
        kind: "star",
        key: i,
        angle: hit.angle,
        mag: data.mag[i],
        // Apparent, like the drawn star (the reticle sits on it near the horizon too).
        dir: refractWorldDir([hor.x, hor.y, hor.z]),
        data: { bv: data.bv[i] },
      };
    },
    dispose() {
      mat.dispose();
    },
  };
}

/**
 * Faint backdrop (photographic look): stars-faint.v1.bin streamed in after boot, drawn with the
 * same material; the tier's star limit decides how much of it is drawn.
 */
export function createFaintStars(data: Promise<DecodedStars | null>): Layer {
  const group = new Group();
  group.name = "stars-faint";
  let inner: Layer | null = null;
  void data.then((d) => {
    if (!d || d.count === 0) return;
    inner = createStars(d, blackbodyTexture(), { pickable: false, name: "stars-faint" });
    group.add(inner.object);
  });
  return {
    name: "stars-faint",
    object: group,
    update(frame, ctx) {
      inner?.update(frame, ctx);
    },
    dispose() {
      inner?.dispose();
    },
  };
}
