/**
 * Deep-sky objects for telescopic zoom (src/sky/layers/deep-sky.ts):
 *   catalogue — OpenNGC (Mattia Verga, CC BY-SA 4.0): Messier objects + a list of well-known
 *               NGC/IC nebulae and galaxies. Open clusters and asterisms are left out: their
 *               stars are already in the star layers.
 *   images    — DSS2 colour (STScI/NASA, CC BY-NC-SA 4.0; colour + HiPS by CDS) cut out with
 *               CDS hips2fits, TAN, north up / east left.
 * Each image is made "starless" (small bright features replaced by a 9 px median, mask dilated
 * 2 px) so the photo's stars don't double the sky's own, background-subtracted, and faded out
 * beyond 1.35× the catalogue ellipse, so the additive overlay leaves the sky around it untouched.
 * Derived images keep the DSS licence (CC BY-NC-SA 4.0); the JSON keeps OpenNGC's (CC BY-SA 4.0).
 *
 *   pnpm data:dso [--refresh]      (hips2fits is called once per object, then cached)
 *
 * Output: public/data/dso.v1.json, public/data/dso/<id>.v1.webp
 */
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parse } from "csv-parse/sync";
import sharp from "sharp";
import { CACHE_DIR, cachedDownload, ROOT, wantRefresh } from "./lib/cache.ts";
import { kib } from "./lib/util.ts";

/** Pinned OpenNGC commit (2026-10-18), so rebuilds are reproducible. */
const OPENNGC_COMMIT = "be3cd6c5498806a2fbb2f7e0452ef802dbb02be0";
const OPENNGC = `https://raw.githubusercontent.com/mattiaverga/OpenNGC/${OPENNGC_COMMIT}/database_files/`;
const HIPS2FITS = "https://alasky.cds.unistra.fr/hips-image-services/hips2fits";
const OUT = join(ROOT, "public", "data");
const SIZE = 512;

/** Showpieces beyond Messier (OpenNGC names). */
const EXTRA = new Set([
  "NGC7000",
  "IC5070",
  "NGC6960",
  "NGC6992",
  "NGC2237",
  "IC0434",
  "NGC2024",
  "NGC7293",
  "NGC0253",
  "NGC5128",
  "NGC5139",
  "NGC0104",
  "NGC3372",
  "NGC4565",
  "NGC0891",
  "NGC2392",
  "NGC6543",
  "NGC7662",
  "NGC1499",
  "IC1396",
  "IC1805",
  "IC1848",
  "NGC6888",
  "NGC2359",
  "NGC7635",
  "NGC4631",
  "NGC3628",
  "NGC2903",
  "NGC4038",
  "NGC6946",
  "NGC2264",
]);
/** OpenNGC types kept (G galaxy, GCl globular, PN planetary, nebulae, SNR, galaxy pairs). */
const KEEP_TYPES = new Set([
  "G",
  "GPair",
  "GTrpl",
  "GGroup",
  "GCl",
  "PN",
  "Neb",
  "HII",
  "EmN",
  "RfN",
  "SNR",
  "Cl+N",
]);

type Row = Record<string, string>;

const hms = (s: string) => {
  const [h, m, sec] = s.split(":").map(Number);
  return (h + m / 60 + sec / 3600) * 15;
};
const dms = (s: string) => {
  const sign = s.startsWith("-") ? -1 : 1;
  const [d, m, sec] = s.replace(/^[+-]/, "").split(":").map(Number);
  return sign * (d + m / 60 + sec / 3600);
};

const csv = async (file: string): Promise<Row[]> =>
  parse(await cachedDownload(OPENNGC + file, `dso/${OPENNGC_COMMIT}/${file}`, wantRefresh), {
    delimiter: ";",
    columns: true,
    skip_empty_lines: true,
  }) as Row[];

const rows = [...(await csv("NGC.csv")), ...(await csv("addendum.csv"))];
const picked = rows.filter(
  (r) => KEEP_TYPES.has(r.Type) && r.RA && r.Dec && (r.M || EXTRA.has(r.Name)),
);
console.log(`${picked.length} objects`);

/** Replace small bright features (stars) by the local median; returns RGB bytes. */
async function starless(jpg: Buffer): Promise<{ data: Buffer; w: number; h: number }> {
  const { data, info } = await sharp(jpg).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const med = await sharp(jpg).removeAlpha().median(9).raw().toBuffer();
  const w = info.width;
  const h = info.height;
  const L = (b: Buffer, i: number) => 0.2126 * b[i] + 0.7152 * b[i + 1] + 0.0722 * b[i + 2];
  const mask = new Uint8Array(w * h);
  for (let p = 0; p < w * h; p++) if (L(data, p * 3) - L(med, p * 3) > 14) mask[p] = 1;
  const out = Buffer.from(data);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let hit = false;
      for (let dy = -2; dy <= 2 && !hit; dy++)
        for (let dx = -2; dx <= 2 && !hit; dx++) {
          const xx = x + dx;
          const yy = y + dy;
          if (xx >= 0 && yy >= 0 && xx < w && yy < h && mask[yy * w + xx]) hit = true;
        }
      if (hit) for (let c = 0; c < 3; c++) out[(y * w + x) * 3 + c] = med[(y * w + x) * 3 + c];
    }
  return { data: out, w, h };
}

interface Dso {
  id: string;
  /** OpenNGC designation (e.g. NGC5194). */
  ngc: string;
  m?: number;
  type: string;
  name?: string;
  ra: number;
  dec: number;
  /** Major / minor axis, arcmin; position angle of the major axis, deg N→E. */
  maj: number;
  min: number;
  pa: number;
  mag?: number;
  /** Image side, deg. */
  fov: number;
}

await mkdir(join(OUT, "dso"), { recursive: true });
const out: Dso[] = [];
for (const r of picked) {
  const m = r.M ? Number(r.M) : undefined;
  const id = m ? `M${m}` : r.Name.replace(/^(NGC|IC)0+/, "$1");
  const maj = Number(r.MajAx) || 4;
  // Without a position angle the axes say nothing about orientation (most nebulae): mask a circle.
  const hasPa = r.PosAng !== "";
  const min = hasPa ? Number(r.MinAx) || maj : maj;
  const pa = hasPa ? Number(r.PosAng) : 0;
  const fov = Math.min(5, Math.max(8 / 60, (maj * 1.6) / 60));
  const ra = hms(r.RA);
  const dec = dms(r.Dec);
  const url = `${HIPS2FITS}?hips=CDS%2FP%2FDSS2%2Fcolor&width=${SIZE}&height=${SIZE}&fov=${fov.toFixed(4)}&projection=TAN&ra=${ra.toFixed(5)}&dec=${dec.toFixed(5)}&format=jpg`;
  // Keyed by the request (fov/position come from the catalogue), not just the id: a catalogue
  // change must not reuse a cutout taken at another scale.
  const cacheName = `dso/cutouts/${id}-${createHash("sha256").update(url).digest("hex").slice(0, 12)}.jpg`;
  const cached = existsSync(join(CACHE_DIR, cacheName));
  const jpg = await cachedDownload(url, cacheName, wantRefresh);
  if (!cached) await new Promise((res) => setTimeout(res, 1000)); // be gentle with CDS

  const { data, w, h } = await starless(jpg);
  // Background: 20th percentile luminance.
  const lums: number[] = [];
  for (let p = 0; p < w * h; p += 7)
    lums.push(0.2126 * data[p * 3] + 0.7152 * data[p * 3 + 1] + 0.0722 * data[p * 3 + 2]);
  lums.sort((a, b) => a - b);
  const bg = lums[Math.floor(lums.length * 0.2)];
  const pxPerArcmin = w / (fov * 60);
  const a = Math.max((maj / 2) * pxPerArcmin * 1.35, 6);
  const b = Math.max((min / 2) * pxPerArcmin * 1.35, 6);
  const th = (pa * Math.PI) / 180;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const dx = x - w / 2;
      const dy = h / 2 - y; // north up
      // Major axis at PA from north toward east (east is left: −x).
      const u = -dx * Math.sin(th) + dy * Math.cos(th);
      const v = dx * Math.cos(th) + dy * Math.sin(th);
      const rr = Math.hypot(u / a, v / b);
      // Keep the frame edge dark too (big objects fill the cutout).
      const edge = Math.min(x, y, w - 1 - x, h - 1 - y) / (w * 0.08);
      const k = (rr < 0.75 ? 1 : rr > 1 ? 0 : (1 - (rr - 0.75) / 0.25) ** 2) * Math.min(1, edge);
      for (let c = 0; c < 3; c++) {
        const i = (y * w + x) * 3 + c;
        data[i] = Math.max(0, Math.min(255, ((data[i] - bg) * k * 255) / (255 - bg)));
      }
    }
  await sharp(data, { raw: { width: w, height: h, channels: 3 } })
    .webp({ quality: 80, effort: 6 })
    .toFile(join(OUT, "dso", `${id}.v1.webp`));
  const mag = Number(r["V-Mag"]) || Number(r["B-Mag"]) || undefined;
  const name = r["Common names"]?.split(",")[0]?.trim() || undefined;
  out.push({
    id,
    ngc: r.Name,
    m,
    type: r.Type,
    name,
    ra,
    dec,
    maj,
    min,
    pa,
    mag,
    fov: Number(fov.toFixed(4)),
  });
}
out.sort((x, y) => (x.m ?? 999) - (y.m ?? 999) || x.id.localeCompare(y.id));
await writeFile(join(OUT, "dso.v1.json"), `${JSON.stringify(out)}\n`);
const bytes = await readFile(join(OUT, "dso.v1.json"));
console.log(`dso.v1.json: ${out.length} objects, ${kib(bytes.length)}`);
