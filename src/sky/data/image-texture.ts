import { ImageBitmapLoader, SRGBColorSpace, Texture, TextureLoader } from "three/webgpu";

/**
 * Load an sRGB image texture with the decode off the main thread: `createImageBitmap` (via
 * three's ImageBitmapLoader) decodes in the background, whereas an <img>-backed texture is
 * decoded synchronously inside the first GPU upload (≈ 280 ms main-thread stall for the 8192
 * Milky Way map on an M1). Same pixels either way.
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
  const loader = new ImageBitmapLoader().setOptions({
    imageOrientation: opts.flipY ? "flipY" : "from-image",
    premultiplyAlpha: "none",
  });
  const bitmap = await loader.loadAsync(url);
  const tex = new Texture(bitmap);
  tex.colorSpace = SRGBColorSpace;
  tex.flipY = false;
  tex.needsUpdate = true;
  tex.addEventListener("dispose", () => bitmap.close());
  return tex;
}
