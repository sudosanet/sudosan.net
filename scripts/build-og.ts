/**
 * pnpm data:og — render public/og.png (1200×630 fixed OGP image, SPEC §3/§7).
 *
 * Text is converted to SVG paths with fontkit from the installed @fontsource files
 * (JetBrains Mono, Noto Sans JP), so the result never depends on system fonts or on
 * librsvg's font lookup. Noto Sans JP ships as unicode-range subsets; each character
 * is taken from the first subset that contains it.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { create, type Font, type Glyph } from "fontkit";
import sharp from "sharp";
import { ja } from "../src/i18n/ja.ts";
import { ROOT } from "./lib/cache.ts";

const W = 1200;
const H = 630;
const C = {
  bg: "#020409",
  accent: "#7fe3c4",
  textHi: "#eafff8",
  text2: "#b5cfc7",
};
const OUT = join(ROOT, "public", "og.png");
const FS = join(ROOT, "node_modules", "@fontsource");

const load = (path: string): Font => {
  const f = create(readFileSync(path));
  if ("fonts" in f) throw new Error(`font collection not supported: ${path}`);
  return f as Font;
};

const mono400 = load(join(FS, "jetbrains-mono/files/jetbrains-mono-latin-400-normal.woff2"));
const mono500 = load(join(FS, "jetbrains-mono/files/jetbrains-mono-latin-500-normal.woff2"));
const jpDir = join(FS, "noto-sans-jp/files");
const jpSubsets = readdirSync(jpDir)
  .filter((f) => /^noto-sans-jp-\d+-400-normal\.woff2$/.test(f))
  .map((f) => load(join(jpDir, f)));

/** Glyph path (font units, y-up) → SVG path string at (x, baseline) with scale. */
function glyphPath(g: Glyph, x: number, baseline: number, scale: number): string {
  return g.path.scale(scale, -scale).translate(x, baseline).toSVG();
}

interface TextOpts {
  x: number;
  baseline: number;
  size: number;
  /** Additional tracking in em (e.g. −0.02). */
  tracking?: number;
}

/** Lay out with a single font (shaping + kerning via fontkit). */
function textPath(font: Font, s: string, o: TextOpts): { d: string; width: number } {
  const scale = o.size / font.unitsPerEm;
  const run = font.layout(s);
  let x = o.x;
  let d = "";
  run.glyphs.forEach((g, i) => {
    const pos = run.positions[i];
    d += glyphPath(
      g,
      x + (pos?.xOffset ?? 0) * scale,
      o.baseline - (pos?.yOffset ?? 0) * scale,
      scale,
    );
    x += (pos?.xAdvance ?? g.advanceWidth) * scale + (o.tracking ?? 0) * o.size;
  });
  return { d, width: x - o.x };
}

/** Per-character font fallback across the Noto Sans JP subsets (CJK needs no kerning). */
function textPathFallback(fonts: Font[], s: string, o: TextOpts): { d: string; width: number } {
  let x = o.x;
  let d = "";
  for (const ch of s) {
    const cp = ch.codePointAt(0) ?? 0;
    const font = fonts.find((f) => f.hasGlyphForCodePoint(cp));
    if (!font) throw new Error(`no glyph for U+${cp.toString(16)} "${ch}"`);
    const scale = o.size / font.unitsPerEm;
    const g = font.glyphForCodePoint(cp);
    d += glyphPath(g, x, o.baseline, scale);
    x += g.advanceWidth * scale + (o.tracking ?? 0) * o.size;
  }
  return { d, width: x - o.x };
}

// Sparse deterministic star field.
let seed = 20261201;
const rand = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 2 ** 32;
};
const stars: string[] = [];
for (let i = 0; i < 140; i++) {
  const x = rand() * W;
  const y = rand() * H;
  const m = rand() ** 3; // mostly faint
  const r = 0.5 + m * 1.6;
  const a = 0.18 + m * 0.7;
  const tint = rand() < 0.15 ? "#ffe2c4" : rand() < 0.2 ? "#cfe0ff" : "#f2fbff";
  stars.push(
    `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r.toFixed(2)}" fill="${tint}" fill-opacity="${a.toFixed(2)}"/>`,
  );
}

const PAD = 96;
const prompt = textPath(mono400, "> whoami", { x: PAD, baseline: 236, size: 26 });
const title = textPath(mono500, "sudosan", {
  x: PAD - 6,
  baseline: 370,
  size: 132,
  tracking: -0.02,
});
const tagline = textPathFallback(jpSubsets, ja.tagline, { x: PAD, baseline: 446, size: 28 });
const domain = textPath(mono400, "sudosan.net", { x: PAD, baseline: H - 72, size: 20 });

// Faint crosshair guides (meridian + horizon) at ~10% accent, plus small ticks.
const cx = 1046;
const cy = 168;
const guides = [
  `<line x1="${cx}" y1="0" x2="${cx}" y2="${H}"/>`,
  `<line x1="0" y1="${cy}" x2="${W}" y2="${cy}"/>`,
  `<circle cx="${cx}" cy="${cy}" r="104" fill="none"/>`,
  ...Array.from({ length: 13 }, (_, i) => {
    const x = cx + (i - 6) * 40;
    return `<line x1="${x}" y1="${cy - 5}" x2="${x}" y2="${cy + 5}"/>`;
  }),
].join("");

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <rect width="${W}" height="${H}" fill="${C.bg}"/>
  <g>${stars.join("")}</g>
  <g stroke="${C.accent}" stroke-opacity="0.1" stroke-width="1" shape-rendering="crispEdges">${guides}</g>
  <path d="${prompt.d}" fill="${C.accent}"/>
  <path d="${title.d}" fill="${C.textHi}"/>
  <path d="${tagline.d}" fill="${C.text2}"/>
  <path d="${domain.d}" fill="${C.accent}" fill-opacity="0.7"/>
</svg>`;

await sharp(Buffer.from(svg)).png({ compressionLevel: 9, palette: false }).toFile(OUT);
const meta = await sharp(OUT).metadata();
console.log(
  `og.png ${meta.width}×${meta.height}; title ${title.width.toFixed(0)}px, tagline ${tagline.width.toFixed(0)}px wide`,
);
