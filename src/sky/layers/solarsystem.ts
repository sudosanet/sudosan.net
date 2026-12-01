/**
 * Sun, Moon and planets (SPEC §5.4). Positions are the already-refracted world directions
 * from SkyFrame; brightness follows the HDR model documented in ./stars.ts.
 *
 *  - Sun: camera-facing quad, limb-darkened disc of the true angular diameter, clamped to
 *    SUN_DISC (≈ white under AgX but small) + a compact aureole. Extinction reddens/dims it.
 *  - Moon: camera-facing quad shaded per pixel as a sphere. The sphere normal is built in a
 *    sky basis at the Moon (north = projected ecliptic pole ≈ lunar spin axis, west), so the
 *    near side (selenographic 0°,0°) faces the observer and the map is oriented like the real
 *    Moon (Mare Crisium toward the sky's west). Lighting uses SkyFrame.moon.sunDirFromMoon
 *    with a Lommel–Seeliger law (flat full Moon), so phase and bright-limb angle follow the
 *    geometry (consistent with astro/bodies.ts brightLimbAngle). Earthshine ∝ (1 − k) lights
 *    the dark side faintly. A depth-only occluder hides stars/planets behind the disc.
 *  - Planets: one instanced sprite (7) with the star PSF material and fixed colours.
 */
import * as Astronomy from "astronomy-engine";
import {
  abs,
  atan,
  cameraPosition,
  dot,
  float,
  instancedDynamicBufferAttribute,
  length,
  max,
  min,
  mix,
  normalize,
  positionWorld,
  pow,
  smoothstep,
  sqrt,
  step,
  texture,
  uniform,
  vec2,
  vec4,
} from "three/tsl";
import type { Node, Texture } from "three/webgpu";
import {
  AdditiveBlending,
  DataTexture,
  DynamicDrawUsage,
  Group,
  InstancedBufferAttribute,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix4,
  Mesh,
  MeshBasicNodeMaterial,
  PlaneGeometry,
  Sprite,
  SRGBColorSpace,
  Vector3,
} from "three/webgpu";
import { PLANETS } from "../astro/bodies";
import { DEG } from "../astro/coords";
import { airmass } from "../astro/sky-brightness";
import type { BodyId, BodyState, SkyFrame } from "../astro/types";
import { angleBetween } from "./pick-util";
import {
  createPointSourceMaterial,
  createPointUniforms,
  effectiveLimitMag,
  K_RGB,
  pxPerRadian,
  updatePointUniforms,
} from "./psf";
import type { FrameContext, Layer, PickHit } from "./types";
import { SKY_RADIUS } from "./types";

type V3 = Node<"vec3">;

/** Sun disc peak (scene-linear) at the zenith: white and saturated, but not a blob. */
const SUN_DISC = 40;
/** Aureole amplitude at the limb and angular scale. */
const SUN_GLOW = 1.4;
/** Airless daytime: disc peak and a tight halo so the Sun outshines Venus (knee-compressed point sprite). */
const SUN_DISC_AIRLESS = 800;
const SUN_AIRLESS_HALO = 6;
const SUN_AIRLESS_HALO_DEG = 0.7;
const SUN_GLOW_DEG = 0.35;
/** Lit full-Moon highlands ≈ 1.5 (AgX ≈ 214), maria ≈ 0.7 (≈ 185): albedo stays readable. */
const MOON_GAIN = 1.25;
/** Photographic halo around the Moon, spreading from its lit part (see the shader): a tight
 * bright glow and a wide faint one, at full Moon. Kept below the disc's own brightness so the
 * glow never outshines the surface it comes from. */
const MOON_HALO_IN = 1.4;
const MOON_HALO_IN_PX = 3.5;
const MOON_HALO_OUT = 0.22;
const MOON_HALO_OUT_PX = 9;
/** Wide views (user request 2026-12-02): the Moon is drawn at an apparent radius
 * √(r² + MOON_MIN_R_PX²) CSS px — the textured disc itself scaled up (not an overexposed blob),
 * so at FOV 70° (true r ≈ 2.9 px, maria unreadable) it reads clearly larger than a planet, and
 * it converges to the true size as the view zooms in (r = 20 px → +3 %). */
const MOON_MIN_R_PX = 5;
/** Chords approximating the terminator for the glare distance (< 1 % of R off the curve). */
const TERM_SEGS = 12;
const FULL_MOON_MAG = -12.7;
/** Mean linear albedo of moon.v1.webp (normalises the texture). */
const MOON_TEX_MEAN = 0.5;
/** Earthshine relative to MOON_GAIN at new moon. */
const EARTHSHINE = 0.008;
/** Ecliptic (J2000) north pole in EQJ. */
const ECL_POLE_EQJ = (() => {
  const v = Astronomy.RotateVector(
    Astronomy.Rotation_ECL_EQJ(),
    new Astronomy.Vector(0, 0, 1, Astronomy.MakeTime(new Date(Date.UTC(2000, 0, 1, 12)))),
  );
  return new Vector3(v.x, v.y, v.z);
})();
const MOON_DIST = SKY_RADIUS * 0.95;

/** Fixed planet colours (sRGB-ish, converted to linear and luminance-normalised). */
const PLANET_COLOR: Partial<Record<BodyId, [number, number, number]>> = {
  Mercury: [1.0, 0.93, 0.86],
  Venus: [1.0, 0.98, 0.9],
  Mars: [1.0, 0.66, 0.48],
  Jupiter: [1.0, 0.95, 0.86],
  Saturn: [1.0, 0.92, 0.74],
  Uranus: [0.78, 0.94, 1.0],
  Neptune: [0.66, 0.8, 1.0],
};

const srgbToLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

/**
 * Per-channel atmospheric transmission (relative to the zenith) for an extended source at
 * apparent altitude altDeg. Luminance is softened (^0.3) because the eye/display adapts to a
 * low, dimmed Sun or Moon; the hue (reddening) is kept.
 */
function bodyTint(altDeg: number, out: Vector3): Vector3 {
  const dx = airmass(altDeg) - 1;
  const r = 10 ** (-0.4 * K_RGB[0] * dx);
  const g = 10 ** (-0.4 * K_RGB[1] * dx);
  const b = 10 ** (-0.4 * K_RGB[2] * dx);
  const lum = Math.max(0.2126 * r + 0.7152 * g + 0.0722 * b, 1e-6);
  const k = lum ** 0.3 / lum;
  return out.set(r * k, g * k, b * k);
}

function viewDir(): V3 {
  return normalize(positionWorld.sub(cameraPosition));
}

function placeQuad(mesh: Mesh, dir: Vector3, dist: number, diameterRad: number): void {
  mesh.position.copy(dir).multiplyScalar(dist);
  const s = 2 * dist * Math.tan(Math.min(diameterRad, 2.5) / 2);
  mesh.scale.set(s, s, 1);
  mesh.lookAt(0, 0, 0);
  mesh.updateMatrixWorld();
}

const WHITE = new Vector3(1, 1, 1);

function createSun() {
  const uDir = uniform(new Vector3(0, 1, 0));
  const uRadius = uniform(0.0046);
  const uPx = uniform(1 / 600); // radians per CSS px
  const uTint = uniform(new Vector3(1, 1, 1));
  const uGain = uniform(1);
  const uAirless = uniform(0);
  const d = viewDir();
  const theta = length(d.sub(uDir)); // chord ≈ angle for small separations
  const x = theta.div(uRadius).clamp(0, 1);
  const mu = sqrt(float(1).sub(x.mul(x)));
  const limb = float(1).sub(float(1).sub(mu).mul(0.6)); // linear limb darkening, u = 0.6
  const disc = float(1).sub(
    smoothstep(uRadius.sub(uPx.mul(0.5)), uRadius.add(uPx.mul(0.5)), theta),
  );
  const q = theta.div(SUN_GLOW_DEG * DEG);
  const glow = pow(q.mul(q).add(1), -1.5)
    .mul(SUN_GLOW)
    .add(pow(q.mul(q).mul(0.02).add(1), -1).mul(0.06));
  const above = smoothstep(-0.0008, 0.0004, d.y);
  // Airless: no aureole from scattering, but the bare Sun on a black sky must still read as THE
  // Sun — a photographic lens glare (wide, soft) instead of the atmospheric aureole.
  const qg = theta.div(4 * DEG);
  // Fades to zero well inside the ±16° quad so its edge never shows.
  const glare = pow(qg.mul(qg).add(1), -1.6)
    .mul(0.5)
    .mul(float(1).sub(smoothstep(9 * DEG, 14 * DEG, theta)));
  // Airless: the Sun must still clearly outshine Venus, whose point-source sprite is capped at
  // a knee-compressed peak and a wide halo. A much hotter disc (bloom spreads it) plus a tight corona-like halo
  // keep the Sun the brightest thing in the sky.
  const qh = theta.div(SUN_AIRLESS_HALO_DEG * DEG);
  const airlessHalo = pow(qh.mul(qh).add(1), -2)
    .mul(SUN_AIRLESS_HALO)
    .mul(float(1).sub(smoothstep(9 * DEG, 14 * DEG, theta)));
  const discPeak = mix(float(SUN_DISC), float(SUN_DISC_AIRLESS), uAirless);
  const rgb = uTint
    .mul(disc.mul(limb).mul(discPeak).add(glow).add(glare.add(airlessHalo).mul(uAirless)))
    .mul(uGain)
    .mul(above);
  const mat = new MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: AdditiveBlending,
  });
  mat.colorNode = vec4(rgb, 1);
  const mesh = new Mesh(new PlaneGeometry(1, 1), mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 20;
  mesh.name = "sun";
  const tmp = new Vector3();
  // Background mode hides the bare daytime Sun (it would compete with the page content);
  // explore mode shows it. Eased so mode switches and the airless transition don't pop.
  let show = 1;
  return {
    mesh,
    update(frame: SkyFrame, ctx: FrameContext) {
      const s = frame.sun;
      const target = ctx.mode === "explore" ? 1 : 1 - frame.airless;
      show += (target - show) * Math.min(1, Math.min(ctx.dt, 0.1) * 4);
      if (Math.abs(target - show) < 1e-3) show = target;
      tmp.set(s.dir[0], s.dir[1], s.dir[2]);
      uDir.value.copy(tmp);
      uRadius.value = (s.angularDiameter * DEG) / 2;
      uPx.value = 1 / pxPerRadian(ctx);
      bodyTint(s.alt, uTint.value);
      // No atmosphere → no reddening: the bare Sun is white.
      uTint.value.lerp(WHITE, frame.airless);
      uAirless.value = frame.airless;
      uGain.value = ctx.exposure * show;
      mesh.visible = s.alt > -2 && show > 0;
      // Quad spans ±16° so the aureole fades out inside it.
      placeQuad(mesh, tmp, SKY_RADIUS, 32 * DEG);
    },
    dispose() {
      mesh.geometry.dispose();
      mat.dispose();
    },
  };
}

function createMoon(mapPromise: Promise<Texture | null>) {
  // Neutral 1×1 placeholder (mean albedo) until the map arrives; boot never waits on it.
  const placeholder = new DataTexture(new Uint8Array([188, 188, 188, 255]), 1, 1);
  placeholder.colorSpace = SRGBColorSpace;
  // The map's filters: they are part of the shader cache key, and the shader is built with
  // whichever texture is attached at the Moon's first draw. With the placeholder's default
  // (nearest, no mipmaps) the Moon was sampled unfiltered or mipmapped depending on whether the
  // map had loaded by then — grainy on a first visit, smooth on a cached one. Always mipmapped
  // now (user choice 2026-12-02). A 1×1 texture samples to the same value under any filter.
  placeholder.minFilter = LinearMipmapLinearFilter;
  placeholder.magFilter = LinearFilter;
  placeholder.needsUpdate = true;
  let map: Texture | null = null;
  const uDir = uniform(new Vector3(0, 0, 1));
  const uNorth = uniform(new Vector3(0, 1, 0));
  const uWest = uniform(new Vector3(-1, 0, 0));
  const uSun = uniform(new Vector3(1, 0, 0));
  const uRadius = uniform(0.0045);
  const uPx = uniform(1 / 600);
  const uTint = uniform(new Vector3(1, 1, 1));
  const uGain = uniform(1);
  const uEarth = uniform(0);
  const uGlow = uniform(0);
  const uHalo = uniform(0);
  const uHaloOut = uniform(0);
  const uIllum = uniform(0.5);
  const uHaloInPx = uniform(MOON_HALO_IN_PX);
  const uHaloOutPx = uniform(MOON_HALO_OUT_PX);

  const d = viewDir();
  const off = d.sub(uDir.mul(dot(d, uDir)));
  const a = dot(off, uWest).div(uRadius);
  const b = dot(off, uNorth).div(uRadius);
  const r = length(vec2(a, b));
  const r2 = r.mul(r).clamp(0, 1);
  const c = sqrt(float(1).sub(r2));
  const n = uWest.mul(a).add(uNorth.mul(b)).sub(uDir.mul(c)); // sphere normal (toward observer = −m)
  const lat = dot(n, uNorth).clamp(-1, 1).asin();
  const lon = atan(dot(n, uWest), c);
  const tuv = vec2(lon.div(2 * Math.PI).add(0.5), lat.div(Math.PI).add(0.5));
  const mapNode = texture(placeholder, tuv);
  const albedo = (mapNode.rgb as unknown as V3).div(MOON_TEX_MEAN);
  void mapPromise.then((t) => {
    if (!t) return;
    map = t;
    mapNode.value = t;
  });
  const mu0 = max(dot(n, uSun), 0);
  const ls = mu0.div(mu0.add(c).add(1e-4)).mul(2); // Lommel–Seeliger, 1 at full-moon centre
  const lit = ls.mul(MOON_GAIN).add(uEarth.mul(MOON_GAIN));
  const theta = r.mul(uRadius);
  const cover = float(1).sub(
    smoothstep(uRadius.sub(uPx.mul(0.5)), uRadius.add(uPx.mul(0.5)), theta),
  );
  const above = smoothstep(-0.0008, 0.0004, d.y);
  // Glare (aureole + lens halo) lies in front of the Moon, so over the unlit part it is the same
  // as over the sky right beside it: the dark side then matches its surroundings instead of
  // reading as a black hemisphere pasted on the sky (user feedback 2026-12-02). It is left off
  // the bright surface only, so the texture stays crisp; the weight follows the surface
  // brightness so there is no seam at the terminator.
  const glare = float(1).sub(smoothstep(0.02, 0.35, ls));
  // Distance to the lit part of the disc (user feedback 2026-12-02: glare must come from what
  // is lit, not from the whole disc or a stand-in circle). In disc radii, in a sky basis with x
  // toward the Sun and y along the terminator, the lit region is the part of the disc with
  // x ≥ x_t(y), the terminator half-ellipse (cos i = 2k − 1). Outside the lit region the value
  // is the distance to its nearest point (limb arc, terminator or cusp).
  const sSky = uSun.sub(uDir.mul(dot(uSun, uDir)));
  const sLen = length(sSky).add(1e-6);
  const sA = dot(sSky, uWest).div(sLen);
  const sB = dot(sSky, uNorth).div(sLen);
  const px = a.mul(sA).add(b.mul(sB));
  const py = b.mul(sA).sub(a.mul(sB));
  const cosI = uIllum.mul(2).sub(1);
  // Terminator x_t(y) = −cos i·√(1 − y²): lit where x ≥ x_t inside the disc.
  const yc = py.clamp(-1, 1);
  const xt = cosI.negate().mul(sqrt(float(1).sub(yc.mul(yc))));
  const insideLit = step(r, 1).mul(step(xt, px));
  // Distance to the lit region's outline: the lit half of the limb (x ≥ 0; beyond it the
  // nearest limb point is a cusp) and the terminator, measured exactly against a polyline of
  // TERM_SEGS chords of the half-ellipse (closed forms streak out of the cusps or the dark
  // side). 0 inside.
  const dCusp = length(vec2(px, abs(py).sub(1)));
  const dLimb = mix(dCusp, abs(r.sub(1)), step(0, px));
  const p2 = vec2(px, py);
  let dTerm: ReturnType<typeof length> | null = null;
  for (let k = 0; k < TERM_SEGS; k++) {
    const t0 = -Math.PI / 2 + (Math.PI * k) / TERM_SEGS;
    const t1 = -Math.PI / 2 + (Math.PI * (k + 1)) / TERM_SEGS;
    const pa = vec2(cosI.negate().mul(Math.cos(t0)), Math.sin(t0));
    const pb = vec2(cosI.negate().mul(Math.cos(t1)), Math.sin(t1));
    const ba = pb.sub(pa);
    const ap = p2.sub(pa);
    const h = dot(ap, ba).div(dot(ba, ba).add(1e-6)).clamp(0, 1);
    const dk = length(ap.sub(ba.mul(h)));
    dTerm = dTerm ? min(dTerm, dk) : dk;
  }
  const dTermN = dTerm as NonNullable<typeof dTerm>;
  const outLit = float(1).sub(insideLit).mul(min(dLimb, dTermN)).mul(uRadius); // rad
  // Aureole (forward scattering of moonlight in the air) — from the lit part too.
  const q = outLit.div(0.45 * DEG);
  const glow = pow(q.mul(q).add(1), -1.2)
    .mul(uGlow)
    // Off the disc and over its unlit part as over the sky; faintly over the bright surface.
    .mul(
      float(1)
        .sub(cover)
        .add(cover.mul(mix(float(0.2), float(1), glare))),
    );
  // Photographic halo ∝ the Moon's actual brightness, so even a crescent Moon reads brighter
  // than Venus/Jupiter (point sprites); faded out inside the quad so its edge never shows.
  // Lens halo, like a photograph: sized in screen px (optics), not sky angle, falling off with
  // the distance from the lit region — strongest beyond the bright limb, fading across the
  // dark side and past the cusps.
  const tl = outLit.div(uPx); // px outside the lit region
  const qi = tl.div(uHaloInPx);
  const qo = tl.div(uHaloOutPx);
  const haloK = pow(qi.mul(qi).add(1), -2)
    .mul(uHalo)
    .add(pow(qo.mul(qo).add(1), -1.4).mul(uHaloOut));
  // Outside the limb: the halo. Over the disc: a faint veil of it on the unlit part only (the
  // lit part keeps its texture).
  const halo = haloK
    .mul(float(1).sub(cover).add(cover.mul(glare)))
    // Smooth window to 0 well inside the quad (half-size 6°): a hard cut there showed as a
    // grey circle with an edge around the Moon in wide views (user feedback 2026-12-02).
    .mul(pow(max(float(1).sub(theta.div(5.5 * DEG).pow(2)), 0), 3));
  const rgb = albedo.mul(lit).mul(cover).add(glow).add(halo).mul(uTint).mul(uGain).mul(above);
  // No depth test: coplanar with its occluder (would z-fight); nothing is in front of it.
  const mat = new MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: AdditiveBlending,
  });
  mat.colorNode = vec4(rgb, 1);
  const geo = new PlaneGeometry(1, 1);
  const mesh = new Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 22;
  mesh.name = "moon";

  // Depth-only occluder (opaque queue → drawn before the additive stars/planets).
  const occMat = new MeshBasicNodeMaterial({ colorWrite: false, depthWrite: true });
  occMat.opacityNode = cover.mul(above);
  occMat.alphaTest = 0.5;
  const occluder = new Mesh(geo, occMat);
  occluder.frustumCulled = false;
  occluder.renderOrder = 1;
  occluder.name = "moon-occluder";

  const m = new Vector3();
  const pole = new Vector3();
  const sun = new Vector3();
  const m4 = new Matrix4();
  return {
    mesh,
    occluder,
    update(frame: SkyFrame, ctx: FrameContext) {
      const mo = frame.moon;
      m.set(mo.dir[0], mo.dir[1], mo.dir[2]).normalize();
      // Ecliptic north pole (EQJ) → world; projected on the sky at the Moon ≈ lunar north.
      m4.fromArray(frame.eqjToHor);
      pole.copy(ECL_POLE_EQJ).transformDirection(m4);
      pole.addScaledVector(m, -pole.dot(m)).normalize();
      uDir.value.copy(m);
      uNorth.value.copy(pole);
      uWest.value.crossVectors(m, pole).normalize();
      sun.set(mo.sunDirFromMoon[0], mo.sunDirFromMoon[1], mo.sunDirFromMoon[2]);
      uSun.value.copy(sun);
      const pxRad = pxPerRadian(ctx);
      const trueR = (mo.angularDiameter * DEG * pxRad) / 2; // CSS px
      const radius = Math.hypot(trueR, MOON_MIN_R_PX) / pxRad; // apparent, rad
      uRadius.value = radius;
      uPx.value = 1 / pxRad;
      bodyTint(mo.alt, uTint.value);
      uGain.value = ctx.exposure;
      // Earthshine ∝ Earth's phase seen from the Moon ≈ 1 − k; stronger near new moon.
      uIllum.value = mo.illumination;
      uEarth.value = EARTHSHINE * (1 - mo.illumination) ** 1.5;
      uGlow.value = 0.22 * mo.illumination ** 2 * (0.25 + 0.75 * frame.darkness);
      // Photographic (compressive) response: halo ∝ √flux relative to the full Moon.
      const rel = 10 ** (-0.2 * (mo.mag - FULL_MOON_MAG));
      // Halo widths capped relative to the disc: wider than the Moon, the glare from a half or
      // crescent Moon would wrap round its dark side (user feedback 2026-12-02).
      const rPx = radius * pxRad;
      uHaloInPx.value = Math.min(MOON_HALO_IN_PX, 0.35 * rPx);
      uHaloOutPx.value = Math.min(MOON_HALO_OUT_PX, 0.8 * rPx);
      uHalo.value = MOON_HALO_IN * rel;
      uHaloOut.value = MOON_HALO_OUT * rel;
      const vis = mo.alt > -2;
      mesh.visible = vis;
      occluder.visible = vis;
      placeQuad(mesh, m, MOON_DIST, 12 * DEG);
      occluder.position.copy(mesh.position);
      const s = 2 * MOON_DIST * Math.tan(radius * 1.05);
      occluder.scale.set(s, s, 1);
      occluder.quaternion.copy(mesh.quaternion);
      occluder.updateMatrixWorld();
    },
    dispose() {
      geo.dispose();
      mat.dispose();
      occMat.dispose();
      map?.dispose();
      placeholder.dispose();
    },
  };
}

function createPlanets(frameIds: readonly BodyId[], pointFade: (id: BodyId) => number) {
  const n = frameIds.length;
  const a0 = new Float32Array(n * 4); // dir xyz, mag
  const a1 = new Float32Array(n * 4); // colour rgb (unit luminance), seed
  frameIds.forEach((id, i) => {
    const c = (PLANET_COLOR[id] ?? [1, 1, 1]).map(srgbToLinear);
    const lum = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    a1[i * 4] = c[0] / lum;
    a1[i * 4 + 1] = c[1] / lum;
    a1[i * 4 + 2] = c[2] / lum;
    a1[i * 4 + 3] = (i * 0.37 + 0.11) % 1;
    a0[i * 4 + 1] = -1;
    a0[i * 4 + 3] = 99;
  });
  const attr0 = new InstancedBufferAttribute(a0, 4);
  attr0.setUsage(DynamicDrawUsage);
  const n0 = instancedDynamicBufferAttribute(attr0, "vec4") as unknown as Node<"vec4">;
  // 1 − telescopic disc fade (planet-discs.ts): the point gives way to the disc when zoomed in.
  const a2 = new Float32Array(n).fill(1);
  const attr2 = new InstancedBufferAttribute(a2, 1);
  attr2.setUsage(DynamicDrawUsage);
  const n2 = instancedDynamicBufferAttribute(attr2, "float") as unknown as Node<"float">;
  const n1 = instancedDynamicBufferAttribute(
    new InstancedBufferAttribute(a1, 4),
    "vec4",
  ) as unknown as Node<"vec4">;
  const pu = createPointUniforms();
  const mat = createPointSourceMaterial(pu, {
    dir: n0.xyz,
    mag: n0.w,
    color: n1.xyz,
    seed: n1.w,
    fade: n2,
    radius: SKY_RADIUS,
  });
  const sprite = new Sprite(mat);
  sprite.count = n;
  sprite.frustumCulled = false;
  sprite.renderOrder = 21;
  sprite.name = "planets";
  let lastPlanets: SkyFrame["planets"] | null = null;
  return {
    sprite,
    update(frame: SkyFrame, ctx: FrameContext) {
      updatePointUniforms(pu, frame, ctx);
      let fadeChanged = false;
      frameIds.forEach((id, i) => {
        const f = pointFade(id);
        if (f !== a2[i]) {
          a2[i] = f;
          fadeChanged = true;
        }
      });
      if (fadeChanged) attr2.needsUpdate = true;
      if (frame.planets === lastPlanets) return;
      lastPlanets = frame.planets;
      for (const p of frame.planets) {
        const i = frameIds.indexOf(p.id);
        if (i < 0) continue;
        a0[i * 4] = p.dir[0];
        a0[i * 4 + 1] = p.dir[1];
        a0[i * 4 + 2] = p.dir[2];
        a0[i * 4 + 3] = p.mag;
      }
      attr0.needsUpdate = true;
    },
    dispose() {
      mat.dispose();
    },
  };
}

/** Pick among Sun, Moon and planets (disc radius counts as part of the target). */
function pickBodies(ray: Vector3, maxAngle: number, frame: SkyFrame, lim: number): PickHit | null {
  let best: PickHit | null = null;
  let bestScore = Number.POSITIVE_INFINITY;
  const bodies: BodyState[] = [frame.sun, frame.moon, ...frame.planets];
  for (const b of bodies) {
    if (b.alt < -1) continue;
    if (b.id !== "Sun" && b.id !== "Moon" && b.mag > lim) continue;
    const r = (b.angularDiameter / 2) * (Math.PI / 180);
    const angle = Math.max(0, angleBetween(ray, b.dir) - r);
    if (angle > maxAngle) continue;
    const score = angle / maxAngle + 0.05 * b.mag;
    if (score < bestScore) {
      bestScore = score;
      best = {
        kind: b.id === "Sun" ? "sun" : b.id === "Moon" ? "moon" : "planet",
        key: b.id,
        angle,
        mag: b.mag,
        dir: b.dir,
      };
    }
  }
  return best;
}

export function createSolarSystem(
  moonMap: Promise<Texture | null>,
  pointFade: (id: BodyId) => number = () => 1,
): Layer {
  const group = new Group();
  group.name = "solarsystem";
  const sun = createSun();
  const moon = createMoon(moonMap);
  const planets = createPlanets(PLANETS, pointFade);
  group.add(moon.occluder, sun.mesh, planets.sprite, moon.mesh);
  let lim = 6.5;
  return {
    name: "solarsystem",
    object: group,
    update(frame: SkyFrame, ctx: FrameContext) {
      sun.update(frame, ctx);
      moon.update(frame, ctx);
      planets.update(frame, ctx);
      // Same limit the planet sprite draws with (+0.5 mag of picking slack).
      lim = effectiveLimitMag(frame, ctx) + 0.5;
    },
    pick(ray, maxAngle, frame) {
      return pickBodies(ray, maxAngle, frame, lim);
    },
    dispose() {
      sun.dispose();
      moon.dispose();
      planets.dispose();
    },
  };
}
