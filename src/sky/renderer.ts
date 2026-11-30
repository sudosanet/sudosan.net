import { bloom } from "three/addons/tsl/display/BloomNode.js";
import { pass } from "three/tsl";
import {
  AgXToneMapping,
  PerspectiveCamera,
  RenderPipeline,
  Scene,
  SRGBColorSpace,
  WebGPURenderer,
} from "three/webgpu";
import type { TierSettings } from "./quality";

export interface SkyRenderer {
  renderer: WebGPURenderer;
  scene: Scene;
  camera: PerspectiveCamera;
  backend: "webgpu" | "webgl2";
  render(): void;
  resize(): void;
  applyTier(t: TierSettings): void;
  dispose(): void;
}

/**
 * WebGPURenderer with automatic WebGL2 fallback (SPEC §5.1, §5.4):
 * HDR scene pass → (bloom on `high`) → AgX tone mapping → sRGB output.
 */
export async function createSkyRenderer(canvas: HTMLCanvasElement): Promise<SkyRenderer> {
  const renderer = new WebGPURenderer({
    canvas,
    antialias: false,
    alpha: false,
    // Fall back to WebGL2 when WebGPU is unavailable (VERIFY: option name in r187 is forceWebGL).
    forceWebGL: !("gpu" in navigator),
    powerPreference: "high-performance",
  });
  await renderer.init();
  // biome-ignore lint/suspicious/noExplicitAny: backend flag is not in the public typings
  const backend = (renderer.backend as any).isWebGPUBackend ? "webgpu" : "webgl2";

  renderer.toneMapping = AgXToneMapping;
  renderer.toneMappingExposure = 1;
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.setClearColor(0x020409, 1);

  const scene = new Scene();
  const camera = new PerspectiveCamera(70, 1, 0.1, 10000);

  const pipeline = new RenderPipeline(renderer);
  const scenePass = pass(scene, camera);
  const sceneColor = scenePass.getTextureNode("output");
  // Subtle bloom: only very bright sources (Sun, Moon, Venus, m<1 stars) should bloom.
  const bloomPass = bloom(sceneColor, 0.35, 0.4, 0.9);
  const withBloom = sceneColor.add(bloomPass);
  let bloomOn = false;
  const setOutput = (on: boolean) => {
    bloomOn = on;
    pipeline.outputNode = on ? withBloom : sceneColor;
    pipeline.needsUpdate = true;
  };
  setOutput(false);

  let dprCap = 1.5;
  const resize = () => {
    const w = canvas.clientWidth || window.innerWidth;
    const h = canvas.clientHeight || window.innerHeight;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, dprCap));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };

  return {
    renderer,
    scene,
    camera,
    backend,
    render: () => pipeline.render(),
    resize,
    applyTier(t) {
      dprCap = t.dprCap;
      if (t.bloom !== bloomOn) setOutput(t.bloom);
      resize();
    },
    dispose() {
      pipeline.dispose();
      renderer.dispose();
    },
  };
}
