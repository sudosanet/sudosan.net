/**
 * pnpm data:tsukuyomi — the RingoMate mascot model (Tsukuyomi-chan, つくよみちゃん公式3Dモデル
 * タイプA, © Rei Yumesaki) → public/models/tsukuyomi.vrm, for the animated work covers.
 *
 * Not in git: the model's terms restrict redistributing the data as material, and this repo is
 * public. It is copied from the RingoMate site, which serves the same model with its textures
 * re-encoded as WebP (scripts/model.mjs in sudosanet/ringomate-site). The site shows it only as
 * rendered content, with the credit and terms link (Works.astro, credits.ts).
 * Terms: https://tyc.rei-yumesaki.net/material/avatar/3d-a/
 *
 * Runs before every `pnpm build` with --soft: without the file the covers keep their SVG art.
 */
import { mkdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { ROOT } from "./lib/cache.ts";

const URL_ = "https://ringomate.sudosan.net/models/tsukuyomi.vrm";
const soft = process.argv.includes("--soft");
const refresh = process.argv.includes("--refresh");
const dir = join(ROOT, "public", "models");
const out = join(dir, "tsukuyomi.vrm");

try {
  if (!refresh && (await stat(out).catch(() => null))?.size) {
    console.log("tsukuyomi.vrm: present (use --refresh to re-download)");
  } else {
    const res = await fetch(URL_, { signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    // glTF binary magic "glTF".
    if (buf.readUInt32LE(0) !== 0x46546c67) throw new Error("not a glTF binary");
    await mkdir(dir, { recursive: true });
    await writeFile(out, buf);
    console.log(`tsukuyomi.vrm: ${(buf.length / 1e6).toFixed(1)} MB`);
  }
} catch (err) {
  if (!soft) throw err;
  console.warn(`tsukuyomi.vrm: unavailable (${String(err)}); covers stay SVG-only`);
}
