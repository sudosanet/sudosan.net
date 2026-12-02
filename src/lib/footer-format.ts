import type { Lang } from "../i18n";
import type { PlanetId } from "../sky/astro/bodies";
import type { MoonSummary, PlanetsSummary } from "../sky/astro/summary";

/** Shared by SSR (SkyFooter.astro) and the client updater (sky/footer.ts). */

export interface PlanetChip {
  id: PlanetId;
  name: string;
  /** e.g. "E 29°" / "東 29°" */
  where: string;
}

/** Up to four planets, brightest first, as compact chips. */
export function planetChips(s: PlanetsSummary, lang: Lang): PlanetChip[] {
  return s.planets.slice(0, 4).map((p) => ({
    id: p.id,
    name: p.name[lang],
    where: `${p.compass[lang]} ${Math.round(p.alt)}°`,
  }));
}

/** Phase name and illumination, rendered as separate spans (phones show only the percentage). */
export function moonParts(m: MoonSummary, lang: Lang): { name: string; pct: string } {
  return { name: m.phaseName[lang], pct: `${m.illuminationPct}%` };
}

export function formatMoon(m: MoonSummary, lang: Lang): string {
  const { name, pct } = moonParts(m, lang);
  return `${name} · ${pct}`;
}

/**
 * SVG path (centred on 0,0, radius r) of the Moon's lit part for phase 0..360° (0 new,
 * 90 first quarter, 180 full, 270 last quarter), as seen from the northern hemisphere: waxing
 * lit on the right. The terminator is a half-ellipse of x-radius r·|cos φ|.
 */
export function moonPath(phaseDeg: number, r: number): string {
  const ph = ((phaseDeg % 360) + 360) % 360;
  const rx = Math.abs(Math.cos((ph * Math.PI) / 180)) * r;
  const f = (n: number) => Number(n.toFixed(2));
  if (ph < 180) {
    // Right limb down, then the terminator back up: crescent bulges right (sweep 0).
    const sweep = ph < 90 ? 0 : 1;
    return `M0 ${-r}A${r} ${r} 0 0 1 0 ${r}A${f(rx)} ${r} 0 0 ${sweep} 0 ${-r}Z`;
  }
  // Waning: left limb down, terminator back up; crescent bulges left (sweep 1).
  const sweep = ph > 270 ? 1 : 0;
  return `M0 ${-r}A${r} ${r} 0 0 0 0 ${r}A${f(rx)} ${r} 0 0 ${sweep} 0 ${-r}Z`;
}

/** Disc radius and colour of each planet's chip icon (viewBox −8…8). */
const ICON: Record<PlanetId, { r: number; fill: string }> = {
  Mercury: { r: 4, fill: "#b3aca2" },
  Venus: { r: 5.6, fill: "#f1e4c0" },
  Mars: { r: 5, fill: "#d9784e" },
  Jupiter: { r: 6, fill: "#e3c9a2" },
  Saturn: { r: 4.2, fill: "#e8d39a" },
  Uranus: { r: 5.2, fill: "#9ad8e2" },
  Neptune: { r: 5.2, fill: "#6d93e6" },
};

/** Horizontal band across a disc of radius r at height y (kept just inside the limb). */
const band = (y: number, r: number, stroke: string) => {
  const h = Math.sqrt(r * r - y * y) - 0.5;
  return `<path d="M${-h.toFixed(2)} ${y}H${h.toFixed(2)}" stroke="${stroke}" stroke-width="1.2"/>`;
};

/**
 * Small SVG glyph for a planet chip: its disc in its colour, with Jupiter's belts, Saturn's
 * rings (back half behind the disc, front half over it) and Mars' polar cap. Static markup,
 * shared by the server render and the live updater. Decorative (aria-hidden).
 */
export function planetIcon(id: PlanetId): string {
  const { r, fill } = ICON[id];
  let back = "";
  let front = "";
  if (id === "Jupiter") front = band(-1.8, r, "#a7825e") + band(1.5, r, "#b8916b");
  if (id === "Mars") front = `<ellipse cy="${-r + 1.2}" rx="2" ry="0.9" fill="#f2e6dc"/>`;
  if (id === "Saturn") {
    const ring = (sweep: 0 | 1) =>
      `<path d="M-7.6 0A7.6 2.3 0 0 ${sweep} 7.6 0" fill="none" stroke="#cbb98a" stroke-width="1.1" transform="rotate(-18)"/>`;
    back = ring(1);
    front = ring(0);
  }
  return `<svg class="chip-i" viewBox="-8 -8 16 16" aria-hidden="true">${back}<circle r="${r}" fill="${fill}"/>${front}</svg>`;
}
