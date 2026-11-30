import type { Lang } from "../i18n";
import type { MoonSummary, PlanetsSummary } from "../sky/astro/summary";

/** Shared by SSR (SkyFooter.astro) and the client updater (sky/footer.ts). */
export function formatPlanets(
  s: PlanetsSummary,
  lang: Lang,
  tonightLabel: string,
  none: string,
): string {
  if (s.planets.length === 0) return none;
  const list = s.planets
    .slice(0, 4)
    .map((p) => `${p.name[lang]} ${p.compass[lang]} ${Math.round(p.alt)}°`)
    .join(" · ");
  return s.mode === "tonight" ? `${tonightLabel}: ${list}` : list;
}

export function formatMoon(m: MoonSummary, lang: Lang): string {
  return `${m.phaseName[lang]} ${m.illuminationPct}% · ${m.ageDays.toFixed(1)}d`;
}
