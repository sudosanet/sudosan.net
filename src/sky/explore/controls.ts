/**
 * Explore-mode camera (SPEC §5.6) via camera-controls, constrained to "look around from the
 * centre of the sphere": the camera orbits the origin at a tiny radius EPS, so its position is
 * effectively the observer and only the view direction changes. Dolly/truck are disabled; zoom
 * is camera.zoom (effective vertical FOV 120° → 1°), damping on.
 *
 * Angle mapping (camera-controls spherical: x = r·sinφ·sinθ, y = r·cosφ, z = r·sinφ·cosθ; view
 * direction = −position):  look altitude = φ − 90°,  look azimuth (N→E) = −θ.
 */
import CameraControls from "camera-controls";
import {
  Box3,
  Matrix4,
  type PerspectiveCamera,
  Quaternion,
  Raycaster,
  Sphere,
  Spherical,
  Vector2,
  Vector3,
  Vector4,
} from "three/webgpu";
import { DEG } from "../astro/coords";

const EPS = 0.01;
export const FOV_MAX = 120;
/** 6′: a small telescope's high-power field — planets show as discs (layers/planet-discs.ts). */
export const FOV_MIN = 0.1;
/** Lowest look altitude (a little below the horizon so the ground edge is visible). */
const MIN_ALT = -10;

let installed = false;

export function effectiveFov(baseFovDeg: number, zoom: number): number {
  return (2 * Math.atan(Math.tan((baseFovDeg * DEG) / 2) / zoom)) / DEG;
}

export function zoomForFov(baseFovDeg: number, fovDeg: number): number {
  return Math.tan((baseFovDeg * DEG) / 2) / Math.tan((fovDeg * DEG) / 2);
}

export interface ExploreControls {
  readonly cc: CameraControls;
  enable(): void;
  disable(): void;
  /** Turn to alt/az (deg). */
  lookAt(altDeg: number, azDeg: number, transition?: boolean): void;
  /** Rotate by Δaz/Δalt in deg (keyboard / buttons), scaled by the caller. */
  rotateBy(dAzDeg: number, dAltDeg: number): void;
  /** Multiply the zoom (factor > 1 zooms in). */
  zoomBy(factor: number): void;
  setFov(fovDeg: number, transition?: boolean): void;
  /** Current effective vertical FOV, deg. */
  fov(): number;
  /** Current view direction alt/az, deg. */
  view(): { alt: number; az: number };
  update(dtSec: number): boolean;
  dispose(): void;
}

export function createExploreControls(
  camera: PerspectiveCamera,
  dom: HTMLElement,
): ExploreControls {
  if (!installed) {
    CameraControls.install({
      THREE: { Vector2, Vector3, Vector4, Quaternion, Matrix4, Spherical, Box3, Sphere, Raycaster },
    });
    installed = true;
  }
  const A = CameraControls.ACTION;
  const cc = new CameraControls(camera, dom);
  cc.enabled = false;
  cc.minDistance = EPS;
  cc.maxDistance = EPS;
  cc.dollyToCursor = false;
  cc.smoothTime = 0.12;
  cc.draggingSmoothTime = 0.06;
  cc.minPolarAngle = (90 + MIN_ALT) * DEG;
  cc.maxPolarAngle = Math.PI - 1e-4;
  cc.mouseButtons.left = A.ROTATE;
  cc.mouseButtons.middle = A.NONE;
  cc.mouseButtons.right = A.NONE;
  cc.mouseButtons.wheel = A.ZOOM;
  cc.touches.one = A.TOUCH_ROTATE;
  cc.touches.two = A.TOUCH_ZOOM;
  cc.touches.three = A.NONE;

  const base = () => camera.fov;
  const setZoomLimits = () => {
    cc.minZoom = zoomForFov(base(), FOV_MAX);
    cc.maxZoom = zoomForFov(base(), FOV_MIN);
  };
  setZoomLimits();

  let targetZoom = 1;
  cc.addEventListener("control", () => {
    targetZoom = camera.zoom; // wheel/pinch changed it
  });
  const api: ExploreControls = {
    cc,
    enable() {
      setZoomLimits();
      // Start from wherever the background camera is looking.
      const d = new Vector3();
      camera.getWorldDirection(d);
      // Enable first: camera-controls ignores setLookAt/zoomTo while disabled.
      cc.enabled = true;
      void cc.setLookAt(-d.x * EPS, -d.y * EPS, -d.z * EPS, 0, 0, 0, false);
      targetZoom = 1;
      void cc.zoomTo(1, false);
    },
    disable() {
      cc.enabled = false;
      camera.zoom = 1;
      camera.updateProjectionMatrix();
    },
    lookAt(altDeg, azDeg, transition = true) {
      const alt = Math.max(MIN_ALT, Math.min(89.99, altDeg));
      void cc.rotateTo(-azDeg * DEG, (90 + alt) * DEG, transition);
    },
    rotateBy(dAzDeg, dAltDeg) {
      void cc.rotate(-dAzDeg * DEG, dAltDeg * DEG, true);
    },
    zoomBy(factor) {
      // Compound against the zoom being animated to, so repeated presses accumulate.
      targetZoom = Math.max(cc.minZoom, Math.min(cc.maxZoom, targetZoom * factor));
      void cc.zoomTo(targetZoom, true);
    },
    setFov(fovDeg, transition = true) {
      targetZoom = zoomForFov(base(), Math.max(FOV_MIN, Math.min(FOV_MAX, fovDeg)));
      void cc.zoomTo(targetZoom, transition);
    },
    fov: () => effectiveFov(base(), camera.zoom),
    view() {
      return {
        alt: cc.polarAngle / DEG - 90,
        az: (((-cc.azimuthAngle / DEG) % 360) + 360) % 360,
      };
    },
    update(dt) {
      if (!cc.enabled) return false;
      // Grab-the-sky drag: the point under the pointer stays under it. camera-controls turns
      // by 2π·speed per element height, and the view spans the vertical FOV over that height,
      // so speed = FOV / 2π (azimuth stretched by 1/cos alt, where a degree of azimuth is
      // shorter on screen). Negative: camera-controls orbits the camera around its target,
      // which for a camera at the centre of the sky turns the view *with* the pointer; a
      // planetarium (Stellarium, a map) pulls the sky along with it instead.
      const s = -(effectiveFov(base(), camera.zoom) * DEG) / (2 * Math.PI);
      const alt = cc.polarAngle - Math.PI / 2;
      cc.polarRotateSpeed = s;
      cc.azimuthRotateSpeed = s / Math.max(0.35, Math.cos(alt));
      return cc.update(dt);
    },
    dispose() {
      cc.dispose();
    },
  };
  return api;
}
