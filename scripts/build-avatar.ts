/**
 * pnpm data:avatar — GitHub avatar → public/icon.png (176×176, 2× the 88 px About avatar).
 * Runs before every `pnpm build` with --soft: if GitHub is unreachable, the committed icon is
 * kept and the build continues (STRICT=1 makes that an error; any other failure always is).
 * Self-hosting means visitors never make a request to GitHub.
 * Source: https://github.com/sudosanet.png (the account's own avatar).
 */
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import { ROOT } from "./lib/cache.ts";
import { cliArgs, DownloadError, kib, softFail } from "./lib/util.ts";

const USER = "sudosanet";
const SIZE = 176;
const { soft = false } = cliArgs({ soft: { type: "boolean" } });
const out = join(ROOT, "public", "icon.png");

async function download(url: string): Promise<Buffer> {
  try {
    const res = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  } catch (err) {
    throw new DownloadError(url, err);
  }
}

try {
  const png = await sharp(await download(`https://github.com/${USER}.png?size=${SIZE * 2}`))
    .resize(SIZE, SIZE, { fit: "cover" })
    .png({ compressionLevel: 9, palette: true, quality: 92 })
    .toBuffer();
  await writeFile(out, png);
  console.log(`icon.png: GitHub avatar of ${USER}, ${SIZE}px, ${kib(png.length)}`);
} catch (err) {
  softFail(err, soft, "icon.png: GitHub avatar unavailable; keeping the committed file");
}
