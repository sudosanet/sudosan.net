/**
 * Planet surface maps for the telescopic discs (src/sky/layers/planet-discs.ts):
 * Solar System Scope 2K textures (https://www.solarsystemscope.com/textures/, CC BY 4.0, based on
 * NASA imagery). Equirectangular, longitude −180°…+180° left→right with 0° in the middle, north
 * up. Re-encoded as WebP at 1024×512 — a disc never spans more than ≈ 300 px at FOV_MIN, so a
 * hemisphere of 512 px is ample. Saturn's ring is a radial strip (inner edge left → outer right).
 *
 *   pnpm data:planets [--refresh]
 */
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import { cachedDownload, ROOT, wantRefresh } from "./lib/cache.ts";

const BASE = "https://www.solarsystemscope.com/textures/download/";
const OUT = join(ROOT, "public", "data", "planets");

/** [output name, source file]. Venus: the cloud deck (what a telescope shows), not the surface. */
const MAPS: [string, string][] = [
  ["mercury", "2k_mercury.jpg"],
  ["venus", "2k_venus_atmosphere.jpg"],
  ["mars", "2k_mars.jpg"],
  ["jupiter", "2k_jupiter.jpg"],
  ["saturn", "2k_saturn.jpg"],
  ["uranus", "2k_uranus.jpg"],
  ["neptune", "2k_neptune.jpg"],
];

await mkdir(OUT, { recursive: true });
for (const [name, file] of MAPS) {
  const src = await cachedDownload(BASE + file, `planets/${file}`, wantRefresh);
  const meta = await sharp(src).metadata();
  if (!meta.width || !meta.height || meta.width !== 2 * meta.height)
    throw new Error(
      `${file}: expected a 2:1 equirectangular map, got ${meta.width}x${meta.height}`,
    );
  const info = await sharp(src)
    .resize(1024, 512, { kernel: "lanczos3" })
    .webp({ quality: 85, effort: 6 })
    .toFile(join(OUT, `${name}.v1.webp`));
  console.log(`${name}.v1.webp ${info.width}x${info.height} ${(info.size / 1024).toFixed(0)} KiB`);
}

// Ring: RGBA strip; keep the radial detail (Cassini division, A/B/C rings), one row is enough.
{
  const file = "2k_saturn_ring_alpha.png";
  const src = await cachedDownload(BASE + file, `planets/${file}`, wantRefresh);
  const meta = await sharp(src).metadata();
  console.log(`${file}: ${meta.width}x${meta.height} ${meta.channels}ch`);
  const info = await sharp(src)
    .resize(1024, 8, { kernel: "lanczos3", fit: "fill" })
    .webp({ quality: 90, alphaQuality: 100, effort: 6 })
    .toFile(join(OUT, "saturn-ring.v1.webp"));
  console.log(
    `saturn-ring.v1.webp ${info.width}x${info.height} ${(info.size / 1024).toFixed(0)} KiB`,
  );
}
