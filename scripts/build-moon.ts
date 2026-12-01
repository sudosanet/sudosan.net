// Moon colour texture (SPEC §8): NASA SVS CGI Moon Kit (public domain; credit "NASA's Scientific
// Visualization Studio"). Equirectangular selenographic map, longitude −180°…+180° left→right with
// 0° (near-side centre) in the middle, north up.
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import { cachedDownload, ROOT, wantRefresh } from "./lib/cache.ts";
import { kib } from "./lib/util.ts";

const SRC = "https://svs.gsfc.nasa.gov/vis/a000000/a004700/a004720/lroc_color_2k.jpg";
const OUT = join(ROOT, "public", "data");

const src = await cachedDownload(SRC, "moon/lroc_color_2k.jpg", wantRefresh);
await mkdir(OUT, { recursive: true });
const img = sharp(src);
const meta = await img.metadata();
if (meta.width !== 2048 || meta.height !== 1024)
  throw new Error(`unexpected size ${meta.width}x${meta.height}`);
const info = await img.webp({ quality: 82, effort: 6 }).toFile(join(OUT, "moon.v1.webp"));
console.log(`moon.v1.webp ${info.width}x${info.height} ${kib(info.size, 0)}`);
