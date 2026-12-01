import {
  dot,
  float,
  max,
  mix,
  positionWorld,
  pow,
  smoothstep,
  texture,
  uniform,
  uv,
  vec2,
  vec3,
} from "three/tsl";
import {
  AdditiveBlending,
  BackSide,
  ClampToEdgeWrapping,
  DataTexture,
  Matrix4,
  Mesh,
  MeshBasicNodeMaterial,
  RepeatWrapping,
  SphereGeometry,
  SRGBColorSpace,
  type Texture,
  TextureLoader,
} from "three/webgpu";
import type { SkyFrame } from "../astro/types";
import type { FrameContext, Layer, SkyMode } from "./types";
import { SKY_RADIUS } from "./types";

/**
 * Milky Way (SPEC §5.4): sky sphere in the EQJ frame textured with the Gaia DR3-based map
 * (scripts/build-milkyway.ts). Map convention: equirect, RA 0h at u=0 increasing →, Dec +90° at
 * the top row (flipY=false). Values are linear relative surface brightness (1 ≈ Sagittarius cloud).
 * Rotated with the same EQJ→horizontal matrix as the stars; vanishes with sky darkness.
 */
// WebP rather than KTX2: the Basis transcoder needs CSP 'unsafe-eval' (scripts/build-milkyway.ts).
const HI8K = "/data/milkyway-hi.v2.webp"; // 8192×4096, ≈ 2.6′/px
const HI = "/data/milkyway.v2.webp"; // 4096×2048
const LO = "/data/milkyway-lo.v2.webp"; // 2048×1024
/** Delay before streaming the 8192 map on the high tier (after the intro has settled). */
const HI8K_DELAY_MS = 4000;

/** Brightness of v=1 relative to the star layer's HDR scale. Tuned by eye against stars.ts. */
export const MILKY_WAY_INTENSITY = 0.034; // Sgr cloud ≈ 0.012 vs night floor ≈ 0.004 (stars.ts scale)

async function loadTexture(url: string): Promise<Texture> {
  const tex = await new TextureLoader().loadAsync(url);
  tex.colorSpace = SRGBColorSpace;
  tex.flipY = false;
  return tex;
}

/**
 * SphereGeometry with its vertices remapped so that the built-in seam-duplicated UVs line up with
 * RA (u) and Dec (v): three's sphere uses x=−cosφ·sinθ, y=cosθ, z=sinφ·sinθ, u=φ/2π, v=1−θ/π.
 * EQJ for RA=φ, Dec=90°−θ is (cosφ·sinθ, sinφ·sinθ, cosθ) = (−x, z, y).
 */
function eqjSphere(): SphereGeometry {
  const g = new SphereGeometry(SKY_RADIUS * 0.98, 128, 64);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    p.setXYZ(i, -x, z, y);
  }
  p.needsUpdate = true;
  g.computeBoundingSphere();
  return g;
}

/**
 * Returns immediately; the map streams in (low-res in background mode, high-res on first explore)
 * so star rendering never waits on the ~1 MB texture.
 */
/**
 * `hiRes` (desktop `high` tier): 4096 at start, then the 8192 map a few seconds later; otherwise
 * 2048, upgraded on first explore. The 8192 map needs `maxTextureSize` ≥ 8192.
 */
export function createMilkyWay(opts: { hiRes?: boolean; maxTextureSize?: number } = {}): Layer {
  const can8k = (opts.maxTextureSize ?? 0) >= 8192;
  const setup = (t: Texture) => {
    t.wrapS = RepeatWrapping;
    t.wrapT = ClampToEdgeWrapping;
    t.anisotropy = 4;
  };
  let tex: Texture = new DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
  tex.needsUpdate = true;
  let ready = false;

  const gain = uniform(0);
  const texNode = texture(tex, vec2(uv().x, uv().y.oneMinus()));
  const mat = new MeshBasicNodeMaterial({
    side: BackSide,
    transparent: true,
    blending: AdditiveBlending,
    depthWrite: false,
  });
  // Extinction near the horizon (cheap): fade over the lowest ~12° of altitude.
  const altFade = smoothstep(float(0), float(0.2), positionWorld.y.div(SKY_RADIUS));
  // Look: a gentle contrast curve (deepens the dust lanes, lifts the star clouds) and a chroma
  // lift (bright star clouds only; see below).
  const c = texNode.rgb;
  // Photographic tone curve: near-linear with a slight toe (keeps the dust lanes dark) and a
  // gain that brings the bright star clouds up to a long-exposure look.
  const curved = pow(c, vec3(1.12)).mul(1.3);
  const lum = dot(curved, vec3(0.2126, 0.7152, 0.0722));
  // Chroma only where the band is bright (faint reddened regions would read as brown mud),
  // and a slight cool cast so the band sits naturally on the blue night sky.
  const chroma = smoothstep(float(0.03), float(0.45), lum).mul(0.75).add(0.75);
  const graded = max(mix(vec3(lum), curved, chroma), vec3(0)).mul(vec3(0.96, 1.0, 1.07));
  mat.colorNode = graded.mul(gain).mul(altFade);

  const mesh = new Mesh(eqjSphere(), mat);
  mesh.matrixAutoUpdate = false;
  mesh.frustumCulled = false;
  mesh.renderOrder = -5;
  const m = new Matrix4();
  let hiLoaded = opts.hiRes === true;
  const swap = (t: Texture) => {
    setup(t);
    texNode.value = t;
    tex.dispose();
    tex = t;
    ready = true;
  };
  let level = 0; // 0 none, 1 LO, 2 HI, 3 HI8K
  const load = (url: string, lv: number) =>
    loadTexture(url).then((t) => {
      if (lv > level) {
        level = lv;
        swap(t);
      } else t.dispose();
    });
  const load8k = () => {
    if (!can8k || level >= 3) return;
    void load(HI8K, 3).catch(() => {});
  };
  void load(hiLoaded ? HI : LO, hiLoaded ? 2 : 1)
    .then(() => {
      if (hiLoaded) setTimeout(load8k, HI8K_DELAY_MS);
    })
    .catch((err) => console.info("[sky] Milky Way unavailable", err));

  return {
    name: "milkyway",
    object: mesh,
    update(frame: SkyFrame, ctx: FrameContext) {
      m.fromArray(frame.eqjToHor);
      mesh.matrix.copy(m);
      mesh.matrixWorldNeedsUpdate = true;
      // Milky Way appears last in the intro and only in a properly dark sky.
      const k = Math.min(1, Math.max(0, (ctx.intro - 0.55) / 0.45));
      const introGate = k * k * (3 - 2 * k);
      gain.value = MILKY_WAY_INTENSITY * frame.darkness ** 2.5 * ctx.exposure * introGate;
      mesh.visible = ready && gain.value > 1e-5;
    },
    setMode(mode: SkyMode) {
      // High-res map in explore mode (SPEC §5.6).
      if (mode === "explore" && !hiLoaded) {
        hiLoaded = true;
        void load(HI, 2)
          .then(load8k)
          .catch(() => {});
      } else if (mode === "explore") load8k();
    },
    dispose() {
      mesh.geometry.dispose();
      mat.dispose();
      tex.dispose();
    },
  };
}
