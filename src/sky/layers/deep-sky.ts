/**
 * Deep-sky objects (explore-mode zoom): galaxies, nebulae, globular clusters as photographs —
 * starless DSS2 colour cutouts placed tangent to the sky at their catalogue position, north up /
 * east left as cut (scripts/build-dso.ts). The catalogue (public/data/dso.v1.json, OpenNGC) is
 * fetched on the first zoom; images load per object once it spans enough pixels, through a small
 * LRU. Additive like the Milky Way and gated by sky darkness the same way. Pickable.
 */
import { texture, uniform, vec4 } from "three/tsl";
import type { Node, Texture } from "three/webgpu";
import {
  AdditiveBlending,
  DataTexture,
  Group,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix4,
  Mesh,
  MeshBasicNodeMaterial,
  PlaneGeometry,
  SRGBColorSpace,
  Vector3,
} from "three/webgpu";
import type { SkyFrame } from "../astro/types";
import { loadImageTexture } from "../data/image-texture";
import { pxPerRadian } from "./psf";
import type { FrameContext, Layer, PickHit } from "./types";
import { SKY_RADIUS } from "./types";

export interface DsoEntry {
  id: string;
  ngc: string;
  m?: number;
  /** OpenNGC type code (G, GCl, PN, HII, …). */
  type: string;
  name?: string;
  /** J2000, deg. */
  ra: number;
  dec: number;
  /** Axes, arcmin; position angle deg N→E. */
  maj: number;
  min: number;
  pa: number;
  mag?: number;
  /** Image side, deg. */
  fov: number;
}

const CATALOG_URL = "/data/dso.v1.json";
const IMAGE_URL = (id: string) => `/data/dso/${id}.v1.webp`;
/** Fetch the catalogue once the view is narrower than this (deg). */
const CATALOG_FOV = 40;
/** Fade in as the object's major axis grows across this many CSS px. */
const FADE_PX: [number, number] = [18, 60];
/** Brightness of a full-white (255) pixel, scene-linear, in a dark sky. Tuned by eye. */
const DSO_GAIN = 0.32;
/** Most objects drawn at once / textures kept. */
const MAX_DRAWN = 12;
const MAX_TEXTURES = 24;
const DIST = SKY_RADIUS * 0.97;
const DEG = Math.PI / 180;

function placeholder(): DataTexture {
  const t = new DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
  t.colorSpace = SRGBColorSpace;
  // The images' filters (shader cache key): the shared shader stays valid when one arrives.
  t.minFilter = LinearMipmapLinearFilter;
  t.magFilter = LinearFilter;
  t.needsUpdate = true;
  return t;
}

interface Placed {
  e: DsoEntry;
  /** EQJ unit vector and tangent basis (east, north). */
  c: Vector3;
  east: Vector3;
  north: Vector3;
  /** Per-frame scratch: current horizontal direction and on-screen size (px). */
  dir: Vector3;
  px: number;
}

export function createDeepSky(): Layer {
  const group = new Group();
  group.name = "deep-sky";
  const empty = placeholder();
  const makeSlot = () => {
    const map = texture(empty);
    const gain = uniform(0);
    const mat = new MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: AdditiveBlending,
    });
    mat.colorNode = vec4((map.rgb as unknown as Node<"vec3">).mul(gain), 1);
    const mesh = new Mesh(new PlaneGeometry(1, 1), mat);
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false;
    mesh.renderOrder = -4; // just over the Milky Way, under the stars
    mesh.visible = false;
    group.add(mesh);
    return { mesh, map, gain, id: null as string | null };
  };
  const slots = Array.from({ length: MAX_DRAWN }, makeSlot);

  let catalog: Placed[] | null = null;
  let loadingCatalog = false;
  const textures = new Map<string, { tex: Texture | null; used: number }>();
  const shown = new Map<string, { dir: [number, number, number]; e: DsoEntry }>();
  const m = new Matrix4();
  const w = new Vector3();
  const we = new Vector3();
  const wn = new Vector3();
  const fwd = new Vector3();
  const basis = new Matrix4();
  const scale = new Vector3();
  const cands: Placed[] = [];
  const drawn: { dir: Vector3; half: number }[] = [];
  let tick = 0;

  const loadCatalog = () => {
    if (loadingCatalog) return;
    loadingCatalog = true;
    void fetch(CATALOG_URL)
      .then((r) => (r.ok ? (r.json() as Promise<DsoEntry[]>) : []))
      .then((list) => {
        catalog = list.map((e) => {
          const ra = e.ra * DEG;
          const dec = e.dec * DEG;
          const c = new Vector3(
            Math.cos(dec) * Math.cos(ra),
            Math.cos(dec) * Math.sin(ra),
            Math.sin(dec),
          );
          const east = new Vector3(-Math.sin(ra), Math.cos(ra), 0);
          const north = new Vector3().crossVectors(c, east);
          return { e, c, east, north, dir: new Vector3(), px: 0 };
        });
      })
      .catch(() => {
        catalog = [];
      });
  };

  const textureFor = (id: string): Texture | null => {
    const hit = textures.get(id);
    if (hit) {
      hit.used = tick;
      return hit.tex;
    }
    const entry = { tex: null as Texture | null, used: tick };
    textures.set(id, entry);
    void loadImageTexture(IMAGE_URL(id), { flipY: true })
      .then((t) => {
        // Evicted while loading: nothing references it any more.
        if (textures.get(id) === entry) entry.tex = t;
        else t.dispose();
      })
      .catch(() => {});
    // Evict the least recently used beyond the cap.
    if (textures.size > MAX_TEXTURES) {
      const old = [...textures.entries()]
        .filter(([k]) => !slots.some((s) => s.id === k))
        .sort((a, b) => a[1].used - b[1].used)[0];
      if (old) {
        old[1].tex?.dispose();
        textures.delete(old[0]);
      }
    }
    return null;
  };

  return {
    name: "deep-sky",
    object: group,
    update(frame: SkyFrame, ctx: FrameContext) {
      tick++;
      shown.clear();
      const active = ctx.mode === "explore" && ctx.fovDeg < CATALOG_FOV;
      if (active) loadCatalog();
      const dark = frame.darkness ** 2.5;
      if (!active || !catalog || dark <= 1e-3) {
        for (const s of slots) s.mesh.visible = false;
        return;
      }
      m.fromArray(frame.eqjToHor);
      const pxPerRad = pxPerRadian(ctx);
      ctx.camera.getWorldDirection(fwd);
      const halfView = (ctx.fovDeg * DEG * Math.max(1, ctx.camera.aspect)) / 2;
      // Candidates on screen, biggest on screen first.
      cands.length = 0;
      for (const p of catalog) {
        const dir = p.dir.copy(p.c).transformDirection(m);
        if (dir.y < -0.02) continue;
        const ang = Math.acos(Math.min(1, Math.max(-1, dir.dot(fwd))));
        if (ang > halfView + (p.e.fov * DEG) / 2) continue;
        p.px = p.e.maj * (DEG / 60) * pxPerRad;
        if (p.px < FADE_PX[0]) continue;
        cands.push(p);
      }
      cands.sort((a, b) => b.px - a.px);
      let used = 0;
      drawn.length = 0;
      for (const p of cands) {
        const { dir, px } = p;
        if (used >= MAX_DRAWN) break;
        // A cutout lying wholly inside a bigger one already drawn is already in its pixels
        // (M43 in M42, M32/M110 in M31): adding it again would double that patch.
        const half = (p.e.fov * DEG) / 2;
        if (drawn.some((d) => Math.acos(Math.min(1, d.dir.dot(dir))) + half * Math.SQRT2 < d.half))
          continue;
        drawn.push({ dir, half });
        const tex = textureFor(p.e.id);
        if (!tex) continue;
        const s = slots[used++];
        s.id = p.e.id;
        s.map.value = tex;
        const t = Math.min(1, (px - FADE_PX[0]) / (FADE_PX[1] - FADE_PX[0]));
        const horizon = Math.min(1, Math.max(0, (dir.y + 0.02) / 0.1));
        s.gain.value = DSO_GAIN * dark * ctx.exposure * t * t * (3 - 2 * t) * horizon;
        // Tangent quad: +x = west (east is left, north up as cut), +y = north, +z → observer.
        we.copy(p.east).transformDirection(m).negate();
        wn.copy(p.north).transformDirection(m);
        w.copy(dir).negate();
        const size = 2 * DIST * Math.tan((p.e.fov * DEG) / 2);
        basis.makeBasis(we, wn, w);
        s.mesh.matrix.copy(basis).scale(scale.set(size, size, 1));
        s.mesh.matrix.setPosition(dir.x * DIST, dir.y * DIST, dir.z * DIST);
        s.mesh.matrixWorldNeedsUpdate = true;
        s.mesh.visible = true;
        shown.set(p.e.id, { dir: [dir.x, dir.y, dir.z], e: p.e });
      }
      for (let i = used; i < slots.length; i++) {
        slots[i].mesh.visible = false;
        slots[i].id = null;
      }
    },
    pick(ray, maxAngle) {
      let best: PickHit | null = null;
      for (const [id, { dir, e }] of shown) {
        // Inside the object's half-size counts as a direct hit.
        const r = ((e.maj / 2) * DEG) / 60;
        const d = Math.acos(
          Math.min(1, Math.max(-1, ray.x * dir[0] + ray.y * dir[1] + ray.z * dir[2])),
        );
        const angle = Math.max(0, d - r);
        if (angle > maxAngle || (best && angle >= best.angle)) continue;
        best = { kind: "dso", key: id, angle, mag: e.mag ?? 12, dir, data: { ...e } };
      }
      return best;
    },
    dispose() {
      for (const s of slots) {
        s.mesh.geometry.dispose();
        (s.mesh.material as MeshBasicNodeMaterial).dispose();
      }
      for (const t of textures.values()) t.tex?.dispose();
      empty.dispose();
    },
  };
}
