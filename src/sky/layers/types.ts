import type { Object3D, PerspectiveCamera, Vector3 } from "three/webgpu";
import type { SkyFrame } from "../astro/types";
import type { TierSettings } from "../quality";

export type SkyMode = "background" | "explore";

export interface FrameContext {
  camera: PerspectiveCamera;
  /** seconds since engine start (monotonic) */
  time: number;
  dt: number;
  /** linear exposure multiplier (intro ramps −4 EV → 0) */
  exposure: number;
  /** 0..1 intro progress; layers may stage their fade-in (stars brightest-first, Milky Way last) */
  intro: number;
  tier: TierSettings;
  reducedMotion: boolean;
  mode: SkyMode;
  /** canvas height in CSS px and vertical FOV in degrees (for px-per-radian sizing) */
  viewportHeight: number;
  fovDeg: number;
  backend: "webgpu" | "webgl2";
  /** Canvas pixel ratio (device px per CSS px). */
  dpr: number;
}

/** Kinds of objects explore-mode picking can return (SPEC §5.6). */
export type PickKind = "star" | "gaia" | "sun" | "moon" | "planet" | "satellite" | "comet" | "dso";

/** Result of a layer's pick test. `angle` is the angular distance (rad) from the click ray. */
export interface PickHit {
  kind: PickKind;
  /** Layer-specific key: star catalogue index, Gaia source_id, BodyId, NORAD id, comet designation, DSO id. */
  key: string | number;
  angle: number;
  /** Apparent magnitude if known (used to prefer bright objects at equal distance). */
  mag?: number;
  /** Apparent (refracted) horizontal unit direction of the object. */
  dir: [number, number, number];
  /** Extra per-kind data for the info panel (plain JSON). */
  data?: Record<string, unknown>;
}

/** Every visual layer implements this. Layers are created once and live in one Scene. */
export interface Layer {
  readonly name: string;
  readonly object: Object3D;
  /** Called every rendered frame. `frame` updates at least 1 Hz; `eqjToHor` every frame. */
  update(frame: SkyFrame, ctx: FrameContext): void;
  setMode?(mode: SkyMode): void;
  /**
   * Explore-mode picking: nearest object to the click ray (horizontal world unit vector,
   * refraction NOT removed) within `maxAngle` rad, or null. Only drawn/visible objects.
   */
  pick?(ray: Vector3, maxAngle: number, frame: SkyFrame, ctx: FrameContext): PickHit | null;
  dispose(): void;
}

/** Radius of the celestial sphere in world units (camera sits at origin). */
export const SKY_RADIUS = 1000;
