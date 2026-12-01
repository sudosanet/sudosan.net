/**
 * pnpm data:avatar — GitHub avatar → public/icon.png (176×176, 2× the 88 px About avatar).
 * Runs before every `pnpm build` with --soft: if GitHub is unreachable, the committed icon is
 * kept and the build continues. Self-hosting means visitors never make a request to GitHub.
 * Source: https://github.com/sudosanet.png (the account's own avatar).
 */
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import { ROOT } from "./lib/cache.ts";

const USER = "sudosanet";
const SIZE = 176;
const soft = process.argv.includes("--soft");
const out = join(ROOT, "public", "icon.png");

try {
  const res = await fetch(`https://github.com/${USER}.png?size=${SIZE * 2}`, {
    redirect: "follow",
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const png = await sharp(Buffer.from(await res.arrayBuffer()))
    .resize(SIZE, SIZE, { fit: "cover" })
    .png({ compressionLevel: 9, palette: true, quality: 92 })
    .toBuffer();
  await writeFile(out, png);
  console.log(
    `icon.png: GitHub avatar of ${USER}, ${SIZE}px, ${(png.length / 1024).toFixed(1)} KiB`,
  );
} catch (err) {
  if (!soft) throw err;
  console.warn(`icon.png: GitHub avatar unavailable (${String(err)}); keeping the committed file`);
}
