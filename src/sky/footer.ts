import { type Lang, t } from "../i18n";
import { formatMoon, formatPlanets } from "../lib/footer-format";
import { moonSummary, planetsSummary } from "./astro";
import type { SkyFrame } from "./astro/types";
import type { ResolvedObserver } from "./observer";

const REFRESH_MS = 60_000;

/** Keeps footer PLANETS / MOON in sync with sim time + observer (SPEC §4.6). */
export function mountFooter() {
  const planetsEl = document.querySelector<HTMLElement>("[data-planets]");
  const moonEl = document.querySelector<HTMLElement>("[data-moon]");
  const lang: Lang = document.documentElement.lang === "ja" ? "ja" : "en";
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone ?? "UTC";
  let lastAt = 0;
  let lastKey = "";
  return {
    update(_frame: SkyFrame, obs: ResolvedObserver, date: Date) {
      const key = `${obs.lat.toFixed(2)},${obs.lon.toFixed(2)}`;
      if (key === lastKey && Math.abs(date.getTime() - lastAt) < REFRESH_MS) return;
      lastKey = key;
      lastAt = date.getTime();
      const run = () => {
        const p = planetsSummary(
          date,
          { lat: obs.lat, lon: obs.lon, elevation: 0 },
          { timeZone: tz },
        );
        if (planetsEl)
          planetsEl.textContent = formatPlanets(
            p,
            lang,
            t(lang, "footer.planets.tonight"),
            t(lang, "footer.planets.none"),
          );
        if (moonEl) moonEl.textContent = formatMoon(moonSummary(date), lang);
      };
      // "tonight" sampling costs ~15 ms; keep it off the render frame.
      if ("requestIdleCallback" in window) requestIdleCallback(run, { timeout: 1000 });
      else setTimeout(run, 0);
    },
  };
}
