import type { Lang } from "../i18n";
import type { MoonSummary, PlanetsSummary } from "../sky/astro/summary";

/** Shared by SSR (SkyFooter.astro) and the client updater (sky/footer.ts). */

export interface PlanetChip {
  name: string;
  /** e.g. "E 29°" / "東 29°" */
  where: string;
}

/** Up to four planets, brightest first, as compact chips. */
export function planetChips(s: PlanetsSummary, lang: Lang): PlanetChip[] {
  return s.planets.slice(0, 4).map((p) => ({
    name: p.name[lang],
    where: `${p.compass[lang]} ${Math.round(p.alt)}°`,
  }));
}

export function formatMoon(m: MoonSummary, lang: Lang): string {
  return `${m.phaseName[lang]} · ${m.illuminationPct}%`;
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
