import type { Object3D, PerspectiveCamera } from "three/webgpu";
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
}

/** Every visual layer implements this. Layers are created once and live in one Scene. */
export interface Layer {
  readonly name: string;
  readonly object: Object3D;
  /** Called every rendered frame. `frame` updates at least 1 Hz; `eqjToHor` every frame. */
  update(frame: SkyFrame, ctx: FrameContext): void;
  setMode?(mode: SkyMode): void;
  dispose(): void;
}

/** Radius of the celestial sphere in world units (camera sits at origin). */
export const SKY_RADIUS = 1000;
