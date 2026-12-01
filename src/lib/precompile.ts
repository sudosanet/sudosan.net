import type { Camera, Object3D, WebGPURenderer } from "three/webgpu";

/**
 * Build a scene's shaders and pipelines before its first frame. A first `render()` builds them
 * synchronously in one long task (sky ≈ 300 ms, a VRM cover ≈ 520 ms at 4× CPU throttling);
 * `compileAsync` does the same work in slices and yields to the main thread between them, and
 * the shaders it builds are the ones render() — including a RenderPipeline's scene pass — uses.
 * Nothing is drawn, so the first frame looks exactly as before.
 *
 * Never rejects. Gives up waiting after `timeoutMs`; whatever is left is then built by the first
 * render() as it was before.
 */
export async function precompile(
  renderer: WebGPURenderer,
  scene: Object3D,
  camera: Camera,
  timeoutMs = 5000,
): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      renderer.compileAsync(scene, camera),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs);
      }),
    ]);
  } catch (err) {
    console.info("[three] precompile skipped", err);
  } finally {
    clearTimeout(timer);
  }
}
