/**
 * pnpm data:tsukuyomi — the RingoMate mascot model (Tsukuyomi-chan, つくよみちゃん公式3Dモデル
 * タイプA, © Rei Yumesaki) → public/models/tsukuyomi.vrm.gz, for the animated work covers.
 *
 * Not in git: the model's terms restrict redistributing the data as material, and this repo is
 * public. It is copied from the RingoMate site, which serves the same model with its textures
 * re-encoded as WebP (scripts/model.mjs in sudosanet/ringomate-site), then shrunk further for the
 * small covers (textures ≤ 512 px). The site shows it only as
 * rendered content, with the credit and terms link (Works.astro, credits.ts).
 * Terms: https://tyc.rei-yumesaki.net/material/avatar/3d-a/
 *
 * Runs before every `pnpm build` with --soft: if the download fails the covers keep their SVG art
 * (STRICT=1, as in the CI deploy job, makes that an error; any other failure always is).
 */
import { mkdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import sharp from "sharp";
import { cachedDownload, ROOT } from "./lib/cache.ts";
import { cliArgs, softFail } from "./lib/util.ts";

const URL_ = "https://ringomate.sudosan.net/models/tsukuyomi.vrm";
/** Texture size cap: the covers never show her taller than ≈ 450 device px. */
const MAX_TEX = 512;
const { soft = false, refresh = false } = cliArgs({
  soft: { type: "boolean" },
  refresh: { type: "boolean" },
});
const dir = join(ROOT, "public", "models");
// Pre-gzipped: the CDN does not compress model/gltf-binary; vrm-cover.ts inflates it
// (DecompressionStream). 2.9 MB → ≈ 0.7 MB on the wire.
const out = join(dir, "tsukuyomi.vrm.gz");

/**
 * Re-encode every embedded image at ≤ MAX_TEX (WebP) and rebuild the GLB by hand (glTF-Transform
 * would drop the VRM 0.x extension) — the same approach as ringomate-site/scripts/model.mjs.
 */
async function shrink(glb: Buffer): Promise<Buffer> {
  const jsonLen = glb.readUInt32LE(12);
  const json = JSON.parse(glb.subarray(20, 20 + jsonLen).toString("utf8"));
  const bin = glb.subarray(20 + jsonLen + 8);
  const thumb = json.extensions?.VRM?.meta?.texture;
  const thumbImage =
    thumb === undefined
      ? -1
      : (json.textures[thumb].source ?? json.textures[thumb].extensions?.EXT_texture_webp?.source);
  const views: Buffer[] = json.bufferViews.map((v: { byteOffset?: number; byteLength: number }) =>
    bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength),
  );
  for (const [i, image] of (json.images as { bufferView: number; mimeType: string }[]).entries()) {
    views[image.bufferView] = await sharp(views[image.bufferView])
      .resize(i === thumbImage ? 64 : MAX_TEX, i === thumbImage ? 64 : MAX_TEX, {
        fit: "inside",
        withoutEnlargement: true,
      })
      .webp({ quality: 86, alphaQuality: 100, effort: 6 })
      .toBuffer();
    image.mimeType = "image/webp";
  }
  for (const t of json.textures) {
    const src = t.source ?? t.extensions?.EXT_texture_webp?.source;
    t.extensions = { ...t.extensions, EXT_texture_webp: { source: src } };
    delete t.source;
  }
  json.extensionsUsed = [...new Set([...(json.extensionsUsed ?? []), "EXT_texture_webp"])];
  json.extensionsRequired = [...new Set([...(json.extensionsRequired ?? []), "EXT_texture_webp"])];
  const pad = (n: number) => (n + 3) & ~3;
  let offset = 0;
  const parts: Buffer[] = [];
  for (const [i, v] of (
    json.bufferViews as { byteOffset: number; byteLength: number }[]
  ).entries()) {
    v.byteOffset = offset;
    v.byteLength = views[i].length;
    parts.push(views[i], Buffer.alloc(pad(views[i].length) - views[i].length));
    offset = pad(offset + views[i].length);
  }
  json.buffers = [{ byteLength: offset }];
  const jsonBuf = Buffer.from(JSON.stringify(json));
  const jsonChunk = Buffer.concat([
    jsonBuf,
    Buffer.alloc(pad(jsonBuf.length) - jsonBuf.length, 0x20),
  ]);
  const binChunk = Buffer.concat(parts);
  const chunk = (type: number, data: Buffer) => {
    const h = Buffer.alloc(8);
    h.writeUInt32LE(data.length, 0);
    h.writeUInt32LE(type, 4);
    return [h, data];
  };
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + jsonChunk.length + 8 + binChunk.length, 8);
  return Buffer.concat([header, ...chunk(0x4e4f534a, jsonChunk), ...chunk(0x004e4942, binChunk)]);
}

try {
  if (!refresh && (await stat(out).catch(() => null))?.size) {
    console.log("tsukuyomi.vrm.gz: present (use --refresh to rebuild)");
  } else {
    // Original download is cached under .cache/ (gitignored), the shrunk copy goes to public/.
    const src = await cachedDownload(URL_, "tsukuyomi/tsukuyomi-ringomate.vrm", refresh);
    if (src.readUInt32LE(0) !== 0x46546c67) throw new Error("not a glTF binary");
    const small = await shrink(src);
    await mkdir(dir, { recursive: true });
    const gz = gzipSync(small, { level: 9 });
    await writeFile(out, gz);
    console.log(
      `tsukuyomi.vrm.gz: ${(src.length / 1e6).toFixed(1)} MB → ${(small.length / 1e6).toFixed(2)} MB (textures ≤ ${MAX_TEX}px) → ${(gz.length / 1e6).toFixed(2)} MB gz`,
    );
  }
} catch (err) {
  softFail(err, soft, "tsukuyomi.vrm: unavailable; covers stay SVG-only");
}
