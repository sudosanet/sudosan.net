/**
 * Telescopic planet discs (explore-mode zoom): each planet as a camera-facing quad shaded per
 * pixel as an oblate spheroid of its true angular size, oriented by its IAU pole and prime
 * meridian and lit from the Sun's true direction (phases, gibbous Mars, crescent Venus). Saturn
 * gets its ring plane (planet shadow on the rings, ring shadow on the globe); Jupiter its four
 * Galilean moons (hidden behind the disc or in its shadow) and their shadows on the disc.
 * Geometry: astro/planet-geometry.ts. Maps: scripts/build-planets.ts (Solar System Scope,
 * CC BY 4.0), loaded only when a disc first becomes visible.
 *
 * The disc fades in as its radius grows past a few CSS px and the planet's point sprite
 * (solarsystem.ts) fades out over the same range (`pointFade`), so a planet is never drawn twice.
 *
 * Per-pixel math (unit = equatorial radius Re, world frame centred on the planet):
 *   q = (d − s(d·s)) / R_ang           offset of the view ray from the centre (⟂ s)
 *   |q + t·s|²_M = 1,  |v|²_M = |v|² + k(v·p)²,  k = 1/(1−f)² − 1   ray–spheroid, near root
 *   n ∝ X + k·p(X·p),  I = A · μ₀^κ · μ^(κ−1)                      Minnaert shading
 * Texture lookups use an explicit LOD from the on-screen size (no derivative seam at ±180°).
 */
import {
  atan,
  cameraPosition,
  dot,
  float,
  instancedDynamicBufferAttribute,
  length,
  log2,
  max,
  mix,
  normalize,
  positionWorld,
  pow,
  smoothstep,
  sqrt,
  texture,
  uniform,
  vec2,
  vec3,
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
  Vector4,
} from "three/webgpu";
import type { PlanetId } from "../astro/bodies";
import {
  FLATTENING,
  type GalileanMoon,
  galileanMoons,
  type PlanetGeometry,
  planetGeometry,
  SATURN_RING_INNER,
  SATURN_RING_OUTER,
  type Vec3,
} from "../astro/planet-geometry";
import { airmass } from "../astro/sky-brightness";
import type { BodyState, SkyFrame } from "../astro/types";
import { loadImageTexture } from "../data/image-texture";
import {
  createPointSourceMaterial,
  createPointUniforms,
  K_RGB,
  pxPerRadian,
  updatePointUniforms,
  zoomLimitBoost,
} from "./psf";
import type { FrameContext, Layer } from "./types";
import { SKY_RADIUS } from "./types";

type F = Node<"float">;
type V3 = Node<"vec3">;

/** Disc radius (CSS px) over which the disc fades in and the point sprite fades out. */
export const DISC_FADE_PX: [number, number] = [1.2, 3.5];
/** Re-evaluate orientation / moons when the sim clock moved this far (Jupiter: 0.02°). */
const GEOMETRY_REFRESH_MS = 2000;
const DIST = SKY_RADIUS * 0.9;

/**
 * Surface brightness (scene-linear, for an albedo-1 point lit and seen head-on): the physical
 * ratio albedo/r² compressed as (·)^0.3 around Jupiter ≈ 1.1, so Venus is dazzling, Neptune dim,
 * and every disc keeps readable detail. MEAN: the map's mean linear albedo (normalises it).
 */
const SURFACE: Record<PlanetId, { gain: number; mean: number; minnaert: number; tint: Vec3 }> = {
  Mercury: { gain: 3.5, mean: 0.238, minnaert: 0.7, tint: [1, 1, 1] },
  Venus: { gain: 3.9, mean: 0.554, minnaert: 0.75, tint: [1, 1, 0.97] },
  Mars: { gain: 1.65, mean: 0.227, minnaert: 0.75, tint: [1, 1, 1] },
  Jupiter: { gain: 1.1, mean: 0.372, minnaert: 0.85, tint: [1, 1, 1] },
  Saturn: { gain: 0.74, mean: 0.555, minnaert: 0.85, tint: [1, 1, 1] },
  Uranus: { gain: 0.5, mean: 0.552, minnaert: 0.8, tint: [1, 1, 1] },
  Neptune: { gain: 0.36, mean: 0.101, minnaert: 0.8, tint: [1, 1, 1] },
};
/** Ring brightness relative to the globe; the unlit face shows only light passing through. */
const RING_GAIN = 1.3;
const RING_UNLIT = 0.12;

const MAP_URL = (id: PlanetId) => `/data/planets/${id.toLowerCase()}.v1.webp`;
const RING_URL = "/data/planets/saturn-ring.v1.webp";
/** Map width in texels (LOD from texels per screen px). */
const MAP_W = 1024;

/** Galilean moons: point sources, shown once the view is zoomed in enough to separate them. */
const MOON_FOV: [number, number] = [20, 8];
const MOON_COLOR: Vec3 = [1.0, 0.97, 0.9];
/** Magnitudes of the zoom gain the moons keep (≈ peak 0.7 at night: a crisp, unsaturated dot). */
const MOON_ZOOM_KEEP = 1.5;

function placeholder(rgb: [number, number, number]): DataTexture {
  const t = new DataTexture(new Uint8Array([...rgb, 255]), 1, 1);
  t.colorSpace = SRGBColorSpace;
  // The maps' filters: part of the shader cache key, so the shader built with the placeholder is
  // the one the map is drawn with (see solarsystem.ts, Moon). A 1×1 texture samples the same.
  t.minFilter = LinearMipmapLinearFilter;
  t.magFilter = LinearFilter;
  t.needsUpdate = true;
  return t;
}

const PLACEHOLDER_RGB: Record<PlanetId, [number, number, number]> = {
  Mercury: [150, 140, 130],
  Venus: [235, 225, 195],
  Mars: [190, 110, 70],
  Jupiter: [200, 180, 150],
  Saturn: [215, 195, 150],
  Uranus: [170, 215, 225],
  Neptune: [90, 120, 200],
};

function bodyTint(altDeg: number, out: Vector3): Vector3 {
  const dx = airmass(altDeg) - 1;
  const r = 10 ** (-0.4 * K_RGB[0] * dx);
  const g = 10 ** (-0.4 * K_RGB[1] * dx);
  const b = 10 ** (-0.4 * K_RGB[2] * dx);
  return out.set(r, g, b);
}

/** Ray–spheroid: near-side hit of the ray q + t·s (t from −∞), metric |v|² + k(v·p)². */
function spheroidHit(q: V3, s: V3, p: V3, k: number) {
  const sp = dot(s, p);
  const qp = dot(q, p);
  const a = sp.mul(sp).mul(k).add(1);
  const b = dot(q, s).add(qp.mul(sp).mul(k));
  const c = dot(q, q).add(qp.mul(qp).mul(k)).sub(1);
  const disc = b.mul(b).sub(a.mul(c));
  const t = b
    .negate()
    .sub(sqrt(max(disc, 0)))
    .div(a);
  return { disc, t, a };
}

function createDisc(id: PlanetId) {
  const surf = SURFACE[id];
  const k = 1 / (1 - FLATTENING[id]) ** 2 - 1;
  const ph = placeholder(PLACEHOLDER_RGB[id]);
  const u = {
    dir: uniform(new Vector3(0, 0, 1)),
    radius: uniform(1e-5),
    px: uniform(1 / 600),
    pole: uniform(new Vector3(0, 1, 0)),
    meridian: uniform(new Vector3(1, 0, 0)),
    east: uniform(new Vector3(0, 0, 1)),
    sun: uniform(new Vector3(0, 0, 1)),
    gain: uniform(new Vector3(0, 0, 0)),
    moons: id === "Jupiter" ? [0, 1, 2, 3].map(() => uniform(new Vector4(0, 0, 1e6, 0))) : [],
  };

  const d = normalize(positionWorld.sub(cameraPosition));
  const s = u.dir;
  const q = d.sub(s.mul(dot(d, s))).div(u.radius) as V3;
  const p = u.pole;
  const { disc, t } = spheroidHit(q, s, p, k);
  // Edge coverage: disc ≈ 2·(1 − r) near the limb; one CSS px ≈ px/radius in Re.
  const pxRe = u.px.div(u.radius);
  const cover = smoothstep(float(0), pxRe.mul(2), disc);
  const X = q.add(s.mul(t)) as V3;
  const n = normalize(X.add(p.mul(dot(X, p).mul(k))));
  const mu0 = max(dot(n, u.sun), 0);
  const mu = max(dot(n, s).negate(), 1e-3);
  const kap = surf.minnaert;
  const shade = pow(mu0, float(kap)).mul(pow(mu, float(kap - 1)));
  // Body-fixed coordinates → equirect map (u = 0.5 + east longitude / 2π, v up = north).
  const lon = atan(dot(X, u.east), dot(X, u.meridian));
  const lat = atan(dot(X, p), length(vec2(dot(X, u.meridian), dot(X, u.east))));
  const tuv = vec2(lon.div(2 * Math.PI).add(0.5), lat.div(Math.PI).add(0.5));
  // Texels per screen px at the disc centre: MAP_W/2π texels per Re-radian, radius/px px per Re.
  const lod = max(log2(float(MAP_W / (2 * Math.PI)).mul(pxRe)), 0);
  const map = texture(ph, tuv, lod);
  const albedo = (map.rgb as unknown as V3).div(surf.mean);
  let light: F = shade;

  // Jupiter: Galilean moon shadows (penumbra ≈ ±25 % of the moon's radius).
  for (const m of u.moons) {
    const D = m.xyz.sub(X);
    const along = dot(D, u.sun);
    const perp = length(D.sub(u.sun.mul(along)));
    const sh = float(1)
      .sub(smoothstep(m.w.mul(0.75), m.w.mul(1.25), perp))
      .mul(smoothstep(0, 0.05, along));
    light = light.mul(float(1).sub(sh.mul(0.92)));
  }

  const ringNodes: ReturnType<typeof texture>[] = [];
  let rgb: V3;
  const globe = albedo.mul(light).mul(cover) as V3;
  if (id === "Saturn") {
    const rph = placeholder([200, 185, 150]);
    const ringLod = max(log2(float(1024 / (SATURN_RING_OUTER - SATURN_RING_INNER)).mul(pxRe)), 0);
    const sp = dot(s, p);
    const qp = dot(q, p);
    const tr = qp.negate().div(sp.add(1e-6)); // ring-plane crossing of the view ray
    const R = q.add(s.mul(tr)) as V3;
    const rho = length(R);
    const ru = rho.sub(SATURN_RING_INNER).div(SATURN_RING_OUTER - SATURN_RING_INNER);
    const ringTex = texture(rph, vec2(ru, 0.5), ringLod);
    ringNodes.push(ringTex);
    const inRing = smoothstep(-0.002, 0.002, ru).mul(float(1).sub(smoothstep(0.998, 1.002, ru)));
    const ra = (ringTex.a as unknown as F).mul(inRing);
    // Lit face if the Sun and the observer are on the same side of the ring plane.
    const sunSide = dot(u.sun, p);
    const litFace = smoothstep(-0.002, 0.002, sunSide.mul(sp.negate()));
    const faceGain = mix(float(RING_UNLIT), float(1), litFace).mul(
      pow(max(sunSide.abs(), 1e-3), 0.25),
    );
    // Planet shadow on the rings: does R → Sun hit the globe?
    const sh = spheroidHit(R, u.sun, p, k);
    const inShadow = smoothstep(0, 0.02, sh.disc).mul(smoothstep(0, 0.05, sh.t));
    const ringRgb = (ringTex.rgb as unknown as V3)
      .mul(ra)
      .mul(faceGain)
      .mul(float(1).sub(inShadow.mul(0.95)))
      .mul(RING_GAIN);
    // Ring shadow on the globe: X → Sun crosses the ring plane at radius ρ'.
    const us = dot(X, p).negate().div(sunSide.add(1e-6));
    const Y = X.add(u.sun.mul(us));
    const ru2 = length(Y)
      .sub(SATURN_RING_INNER)
      .div(SATURN_RING_OUTER - SATURN_RING_INNER);
    const ringShadowTex = texture(rph, vec2(ru2, 0.5), ringLod);
    ringNodes.push(ringShadowTex);
    const shadowA = smoothstep(0, 0.01, us)
      .mul(smoothstep(-0.002, 0.002, ru2))
      .mul(float(1).sub(smoothstep(0.998, 1.002, ru2)))
      .mul(ringShadowTex.a as unknown as F)
      .mul(0.85);
    const globeLit = globe.mul(float(1).sub(shadowA));
    // Front/back: the ring is in front where it crosses the ray before the globe (or no globe).
    const hitGlobe = smoothstep(float(0), pxRe.mul(2), disc);
    const ringFront = float(1).sub(hitGlobe.mul(smoothstep(-0.001, 0.001, tr.sub(t))));
    rgb = mix(
      globeLit.add(ringRgb.mul(float(1).sub(hitGlobe))), // ring behind: hidden by the globe
      ringRgb.add(globeLit.mul(float(1).sub(ra))), // ring in front: covers the globe by α
      ringFront,
    ) as V3;
  } else {
    rgb = globe;
  }

  const mat = new MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: AdditiveBlending,
  });
  mat.colorNode = vec4(rgb.mul(vec3(...surf.tint)).mul(u.gain), 1);
  const mesh = new Mesh(new PlaneGeometry(1, 1), mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 22;
  mesh.name = `disc-${id}`;
  mesh.visible = false;

  let loading = false;
  const load = () => {
    if (loading) return;
    loading = true;
    void loadImageTexture(MAP_URL(id), { flipY: true })
      .then((tex) => {
        map.value = tex;
      })
      .catch(() => {});
    if (ringNodes.length)
      void loadImageTexture(RING_URL, { flipY: false })
        .then((tex) => {
          for (const n of ringNodes) n.value = tex;
        })
        .catch(() => {});
  };
  const textures = () => [map.value as Texture, ...ringNodes.map((n) => n.value as Texture), ph];
  return { id, u, mesh, load, textures, ringScale: id === "Saturn" ? SATURN_RING_OUTER : 1 };
}

const PLANET_IDS: readonly PlanetId[] = [
  "Mercury",
  "Venus",
  "Mars",
  "Jupiter",
  "Saturn",
  "Uranus",
  "Neptune",
];

export interface PlanetDiscsLayer extends Layer {
  /** 0..1 per planet: how much of the point sprite to keep (1 − disc fade). */
  pointFade(id: PlanetId): number;
}

export function createPlanetDiscs(): PlanetDiscsLayer {
  const group = new Group();
  group.name = "planet-discs";
  const discs = PLANET_IDS.map(createDisc);
  for (const d of discs) group.add(d.mesh);
  const fades = new Map<PlanetId, number>(PLANET_IDS.map((id) => [id, 0]));

  // Galilean moons: four point sources sharing the star PSF.
  const ma0 = new Float32Array(16);
  const ma1 = new Float32Array(16);
  for (let i = 0; i < 4; i++) {
    ma0[i * 4 + 1] = -1;
    ma0[i * 4 + 3] = 99;
    const lum = 0.2126 * MOON_COLOR[0] + 0.7152 * MOON_COLOR[1] + 0.0722 * MOON_COLOR[2];
    ma1.set(
      [MOON_COLOR[0] / lum, MOON_COLOR[1] / lum, MOON_COLOR[2] / lum, 0.21 + i * 0.19],
      i * 4,
    );
  }
  const mattr0 = new InstancedBufferAttribute(ma0, 4);
  mattr0.setUsage(DynamicDrawUsage);
  const mn0 = instancedDynamicBufferAttribute(mattr0, "vec4") as unknown as Node<"vec4">;
  const mn1 = instancedDynamicBufferAttribute(
    new InstancedBufferAttribute(ma1, 4),
    "vec4",
  ) as unknown as Node<"vec4">;
  const pu = createPointUniforms();
  const moonMat = createPointSourceMaterial(pu, {
    dir: mn0.xyz,
    mag: mn0.w,
    color: mn1.xyz,
    seed: mn1.w,
    radius: SKY_RADIUS,
  });
  const moonSprite = new Sprite(moonMat);
  moonSprite.count = 4;
  moonSprite.frustumCulled = false;
  moonSprite.renderOrder = 23;
  moonSprite.name = "galilean-moons";
  moonSprite.visible = false;
  group.add(moonSprite);

  const m = new Matrix4();
  const tmp = new Vector3();
  const tmp2 = new Vector3();
  let geomAt = Number.NaN;
  let geom = new Map<PlanetId, PlanetGeometry>();
  let moons: GalileanMoon[] = [];
  /** EQJ → world. Returns a UNIT vector (transformDirection normalises). */
  const world = (v: Vec3, out: Vector3) => out.set(v[0], v[1], v[2]).transformDirection(m);

  return {
    name: "planet-discs",
    object: group,
    pointFade: (id) => 1 - (fades.get(id) ?? 0),
    update(frame: SkyFrame, ctx: FrameContext) {
      const pxPerRad = pxPerRadian(ctx);
      const explore = ctx.mode === "explore";
      // Any disc worth drawing? (Only in explore mode; background discs are < 0.5 px.)
      const anyZoom =
        explore &&
        frame.planets.some(
          (b) => ((b.angularDiameter * Math.PI) / 360) * pxPerRad > DISC_FADE_PX[0],
        );
      const tMs = frame.date.getTime();
      if (anyZoom && !(Math.abs(tMs - geomAt) < GEOMETRY_REFRESH_MS)) {
        geomAt = tMs;
        geom = new Map(PLANET_IDS.map((id) => [id, planetGeometry(id, frame.date)]));
        const jg = geom.get("Jupiter");
        moons = jg ? galileanMoons(frame.date, jg.lightTimeDays) : [];
      }
      m.fromArray(frame.eqjToHor);
      for (const d of discs) {
        const b = frame.planets.find((x) => x.id === d.id) as BodyState | undefined;
        const g = geom.get(d.id);
        const rad = b ? (b.angularDiameter * Math.PI) / 360 : 0;
        const rPx = rad * pxPerRad;
        const fade =
          explore && b && g && b.alt > -1 ? smooth(DISC_FADE_PX[0], DISC_FADE_PX[1], rPx) : 0;
        fades.set(d.id, fade);
        d.mesh.visible = fade > 0;
        if (!b || !g || fade <= 0) continue;
        d.load();
        d.u.dir.value.set(b.dir[0], b.dir[1], b.dir[2]);
        d.u.radius.value = rad;
        d.u.px.value = 1 / pxPerRad;
        world(g.pole, d.u.pole.value);
        world(g.meridian, d.u.meridian.value);
        d.u.east.value.crossVectors(d.u.pole.value, d.u.meridian.value).normalize();
        world(g.sun, d.u.sun.value);
        bodyTint(b.alt, tmp);
        d.u.gain.value.copy(tmp).multiplyScalar(SURFACE[d.id].gain * ctx.exposure * fade);
        if (d.id === "Jupiter")
          moons.forEach((mo, i) => {
            world(mo.offset, tmp2).multiplyScalar(Math.hypot(...mo.offset));
            d.u.moons[i].value.set(tmp2.x, tmp2.y, tmp2.z, mo.radiusKm / 71492);
          });
        // Quad: the disc (or Saturn's rings) plus a pixel of margin.
        const half = rad * d.ringScale * 1.08 + 2 / pxPerRad;
        d.mesh.position.copy(tmp.set(b.dir[0], b.dir[1], b.dir[2])).multiplyScalar(DIST);
        const sz = 2 * DIST * Math.tan(half);
        d.mesh.scale.set(sz, sz, 1);
        d.mesh.lookAt(0, 0, 0);
        d.mesh.updateMatrixWorld();
      }

      // Galilean moons.
      const jup = frame.planets.find((x) => x.id === "Jupiter");
      const jg = geom.get("Jupiter");
      const moonFade = explore ? smooth(MOON_FOV[0], MOON_FOV[1], ctx.fovDeg) : 0;
      moonSprite.visible = moonFade > 0 && !!jup && !!jg && moons.length === 4 && jup.alt > -1;
      if (moonSprite.visible && jup && jg) {
        updatePointUniforms(pu, frame, ctx);
        const rad = (jup.angularDiameter * Math.PI) / 360;
        const boost = zoomLimitBoost(ctx.fovDeg, ctx.mode) - MOON_ZOOM_KEEP;
        const s: Vec3 = [-jg.observer[0], -jg.observer[1], -jg.observer[2]];
        moons.forEach((mo, i) => {
          const o = mo.offset;
          const along = o[0] * s[0] + o[1] * s[1] + o[2] * s[2];
          const perp = Math.hypot(o[0] - s[0] * along, o[1] - s[1] * along, o[2] - s[2] * along);
          const behind = along > 0 && perp < 1;
          const sa = -(o[0] * jg.sun[0] + o[1] * jg.sun[1] + o[2] * jg.sun[2]);
          const sp = Math.hypot(
            o[0] + jg.sun[0] * sa,
            o[1] + jg.sun[1] * sa,
            o[2] + jg.sun[2] * sa,
          );
          const eclipsed = sa > 0 && sp < 1;
          // transformDirection normalises: scale back to the moon's distance (Re), then to radians.
          world(o, tmp2).multiplyScalar(Math.hypot(o[0], o[1], o[2]) * rad);
          tmp.set(jup.dir[0], jup.dir[1], jup.dir[2]).add(tmp2).normalize();
          ma0[i * 4] = tmp.x;
          ma0[i * 4 + 1] = tmp.y;
          ma0[i * 4 + 2] = tmp.z;
          // Fade by magnitude (the PSF threshold does the rest); hidden ones get mag 99.
          // Opposition magnitude, shifted with Jupiter's own (same distances). The zoom's
          // point-source gain is taken back out: through a telescope a moon is about as bright
          // as Jupiter's surface (a small disc), not a glaring star. Plus the FOV fade.
          ma0[i * 4 + 3] =
            behind || eclipsed ? 99 : mo.mag + (jup.mag + 2.7) + boost - 2.5 * Math.log10(moonFade);
        });
        mattr0.needsUpdate = true;
      }
    },
    setMode() {},
    dispose() {
      for (const d of discs) {
        d.mesh.geometry.dispose();
        (d.mesh.material as MeshBasicNodeMaterial).dispose();
        for (const t of d.textures()) t?.dispose();
      }
      moonMat.dispose();
    },
  };
}

function smooth(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}
