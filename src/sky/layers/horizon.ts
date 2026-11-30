import { color, mix, positionWorld, smoothstep, uniform } from "three/tsl";
import { CircleGeometry, Mesh, MeshBasicNodeMaterial } from "three/webgpu";
import type { SkyFrame } from "../astro/types";
import type { FrameContext, Layer } from "./types";
import { SKY_RADIUS } from "./types";

/** Flat dark ground below 0° altitude (SPEC §5.4). Slightly lit by the sky in daytime. */
export function createHorizon(): Layer {
  const daylight = uniform(0);
  const mat = new MeshBasicNodeMaterial({ depthWrite: false });
  const night = color(0x010203);
  const day = color(0x0b1410);
  // Fade towards the horizon line so the glow from the atmosphere layer meets it softly.
  const dist = positionWorld.xz.length().div(SKY_RADIUS);
  mat.colorNode = mix(night, day, daylight).mul(smoothstep(1.0, 0.2, dist).mul(0.6).add(0.4));
  const mesh = new Mesh(new CircleGeometry(SKY_RADIUS * 4, 64), mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = -0.5; // just below eye level
  mesh.renderOrder = 10;
  mesh.frustumCulled = false;
  return {
    name: "horizon",
    object: mesh,
    update(frame: SkyFrame, _ctx: FrameContext) {
      daylight.value = 1 - frame.darkness;
    },
    dispose() {
      mesh.geometry.dispose();
      mat.dispose();
    },
  };
}
