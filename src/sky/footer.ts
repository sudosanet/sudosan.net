import { type Lang, t } from "../i18n";
import { moonParts, moonPath, planetChips, planetIcon } from "../lib/footer-format";
import { moonSummary, planetsSummary } from "./astro";
import type { SkyFrame } from "./astro/types";
import type { ResolvedObserver } from "./observer";

const REFRESH_MS = 60_000;
/** Phones show two planets; the rest collapse into "+N" (SkyStrip.astro). */
const PHONE_PLANETS = 2;

function moreChip(count: number): HTMLLIElement[] {
  if (count <= PHONE_PLANETS) return [];
  const li = document.createElement("li");
  li.className = "chip-more";
  li.textContent = `+${count - PHONE_PLANETS}`;
  return [li];
}

/** Keeps footer PLANETS / MOON in sync with sim time + observer (SPEC §4.6). */
export function mountFooter() {
  const planetsEl = document.querySelector<HTMLElement>("[data-planets]");
  const moonEl = document.querySelector<HTMLElement>("[data-moon]");
  const moonLit = document.querySelector<SVGPathElement>("[data-moon-lit]");
  const lang: Lang = document.documentElement.lang === "ja" ? "ja" : "en";
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone ?? "UTC";
  let lastAt = 0;
  let lastKey = "";
  /** Latest request; one idle callback at a time computes it (scrubbing would queue dozens). */
  let latest: { obs: ResolvedObserver; date: Date } | null = null;
  let scheduled = false;
  return {
    update(_frame: SkyFrame, obsIn: ResolvedObserver, dateIn: Date) {
      const key = `${obsIn.lat.toFixed(2)},${obsIn.lon.toFixed(2)}`;
      if (key === lastKey && Math.abs(dateIn.getTime() - lastAt) < REFRESH_MS) return;
      lastKey = key;
      lastAt = dateIn.getTime();
      latest = { obs: obsIn, date: dateIn };
      if (scheduled) return;
      scheduled = true;
      const run = () => {
        scheduled = false;
        if (!latest) return;
        const { obs, date } = latest;
        latest = null;
        const p = planetsSummary(
          date,
          { lat: obs.lat, lon: obs.lon, elevation: 0 },
          { timeZone: tz },
        );
        if (planetsEl) {
          const chips = planetChips(p, lang);
          planetsEl.dataset.mode = p.mode;
          if (chips.length === 0) planetsEl.textContent = t(lang, "footer.planets.none");
          else
            planetsEl.replaceChildren(
              ...chips.map((c) => {
                const li = document.createElement("li");
                li.className = "chip";
                const n = document.createElement("span");
                n.className = "chip-n";
                n.textContent = c.name;
                const w = document.createElement("span");
                w.className = "chip-w";
                w.textContent = c.where;
                // Static, trusted markup from planetIcon (no user data).
                li.innerHTML = planetIcon(c.id);
                li.appendChild(n);
                li.appendChild(w);
                return li;
              }),
              ...moreChip(chips.length),
            );
          const tonight = document.querySelector<HTMLElement>("[data-planets-mode]");
          if (tonight) tonight.hidden = p.mode !== "tonight";
        }
        const m = moonSummary(date);
        if (moonEl) {
          const { name, pct } = moonParts(m, lang);
          const span = (cls: string, text: string) => {
            const e = document.createElement("span");
            e.className = cls;
            e.textContent = text;
            return e;
          };
          moonEl.replaceChildren(
            span("moon-n", name),
            span("moon-sep", " · "),
            span("moon-p", pct),
          );
        }
        moonLit?.setAttribute("d", moonPath(m.phase, 9));
      };
      // "tonight" sampling costs ~15 ms; keep it off the render frame.
      if ("requestIdleCallback" in window) requestIdleCallback(run, { timeout: 1000 });
      else setTimeout(run, 0);
    },
  };
}
