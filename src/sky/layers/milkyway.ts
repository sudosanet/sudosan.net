import { KTX2Loader } from "three/addons/loaders/KTX2Loader.js";
import { float, positionWorld, smoothstep, texture, uniform, uv, vec2 } from "three/tsl";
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
  type WebGPURenderer,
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
const HI = "/data/milkyway.v1.ktx2";
const LO = "/data/milkyway-lo.v1.ktx2";
const FALLBACK = "/data/milkyway-lo.v1.webp";

/** Brightness of v=1 relative to the star layer's HDR scale. Tuned by eye against stars.ts. */
export const MILKY_WAY_INTENSITY = 0.016; // Sgr cloud ≈ 0.012 vs night floor ≈ 0.004 (stars.ts scale)

async function loadTexture(renderer: WebGPURenderer, url: string): Promise<Texture> {
  try {
    const loader = new KTX2Loader().setTranscoderPath("/basis/").detectSupport(renderer);
    const tex = await loader.loadAsync(url);
    loader.dispose();
    return tex;
  } catch (err) {
    console.info("[sky] KTX2 unavailable, using WebP Milky Way", err);
    const tex = await new TextureLoader().loadAsync(FALLBACK);
    tex.colorSpace = SRGBColorSpace;
    tex.flipY = false;
    return tex;
  }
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
export function createMilkyWay(renderer: WebGPURenderer): Layer {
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
  mat.colorNode = texNode.rgb.mul(gain).mul(altFade);

  const mesh = new Mesh(eqjSphere(), mat);
  mesh.matrixAutoUpdate = false;
  mesh.frustumCulled = false;
  mesh.renderOrder = -5;
  const m = new Matrix4();
  let hiLoaded = false;
  const swap = (t: Texture) => {
    setup(t);
    texNode.value = t;
    tex.dispose();
    tex = t;
    ready = true;
  };
  void loadTexture(renderer, LO)
    .then((t) => {
      if (!hiLoaded || !ready) swap(t);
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
        void loadTexture(renderer, HI)
          .then(swap)
          .catch(() => {});
      }
    },
    dispose() {
      mesh.geometry.dispose();
      mat.dispose();
      tex.dispose();
    },
  };
}
