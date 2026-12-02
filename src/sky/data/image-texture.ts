import { SRGBColorSpace, Texture, TextureLoader } from "three/webgpu";
import { take } from "../prefetch";

/**
 * Load an sRGB image texture with the decode off the main thread: `createImageBitmap` decodes in
 * the background, whereas an <img>-backed texture is decoded synchronously inside the first GPU
 * upload (≈ 280 ms main-thread stall for the 8192 Milky Way map on an M1). Same pixels either way.
 *
 * The vertical flip is applied during the decode (`imageOrientation`), not at upload: WebGL
 * ignores UNPACK_FLIP_Y for ImageBitmaps, so this keeps both backends identical. The returned
 * texture therefore always has `flipY = false`; `flipY` here means "as TextureLoader would show
 * it with texture.flipY = true". Falls back to TextureLoader without createImageBitmap.
 */
export async function loadImageTexture(url: string, opts: { flipY: boolean }): Promise<Texture> {
  if (typeof createImageBitmap === "undefined") {
    const tex = await new TextureLoader().loadAsync(url);
    tex.colorSpace = SRGBColorSpace;
    tex.flipY = opts.flipY;
    return tex;
  }
  // What ImageBitmapLoader does (fetch → blob → createImageBitmap, same options), but through
  // take() so an early prefetch (src/sky/prefetch.ts) is reused.
  const res = await take(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  const bitmap = await createImageBitmap(await res.blob(), {
    imageOrientation: opts.flipY ? "flipY" : "from-image",
    premultiplyAlpha: "none",
    colorSpaceConversion: "none",
  });
  const tex = new Texture(bitmap);
  tex.colorSpace = SRGBColorSpace;
  tex.flipY = false;
  tex.needsUpdate = true;
  tex.addEventListener("dispose", () => bitmap.close());
  return tex;
}
