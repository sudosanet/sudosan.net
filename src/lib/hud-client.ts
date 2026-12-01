import { formatHms, formatLocal, formatUtc, lstHours } from "./sidereal";

/**
 * Tiny pre-sky HUD controller (keeps initial JS small; SPEC §11 ≤30 KB gz).
 * The sky engine takes over sim time via the `sky:time` event once loaded.
 */
export function initHud(): void {
  const utcEl = document.querySelector<HTMLTimeElement>("[data-utc]");
  const lstEl = document.querySelector<HTMLElement>("[data-lst]");
  const localEl = document.querySelector<HTMLElement>("[data-local]");
  // The visitor's own clock zone (the server guess is only for the no-JS render).
  const tz =
    Intl.DateTimeFormat().resolvedOptions().timeZone ?? localEl?.dataset.tz ?? "Asia/Tokyo";
  const obsBtn = document.querySelector<HTMLButtonElement>("[data-obs]");
  const pop = document.getElementById("obs-pop");

  let offsetMs = 0; // sim − wall; 0 → live
  const liveBtn = document.querySelector<HTMLButtonElement>("[data-live]");
  let lon = Number(lstEl?.dataset.lon ?? 139.77);

  document.addEventListener("sky:time", (e) => {
    const d = (e as CustomEvent<{ time: Date | null }>).detail;
    offsetMs = d.time ? d.time.getTime() - Date.now() : 0;
    if (liveBtn) liveBtn.hidden = d.time === null;
    tick();
  });
  document.addEventListener("sky:observer", (e) => {
    const d = (e as CustomEvent<{ lon: number; label: string }>).detail;
    lon = d.lon;
    if (obsBtn) obsBtn.textContent = d.label;
  });

  const tick = () => {
    const now = new Date(Date.now() + offsetMs);
    if (utcEl) {
      utcEl.textContent = formatUtc(now);
      utcEl.dateTime = now.toISOString();
    }
    if (lstEl) lstEl.textContent = formatHms(lstHours(now, lon));
    if (localEl) localEl.textContent = formatLocal(now, tz);
  };
  tick();
  // Align to whole seconds.
  setTimeout(
    () => {
      tick();
      setInterval(tick, 1000);
    },
    1000 - (Date.now() % 1000),
  );

  if (obsBtn && pop) {
    const close = () => {
      pop.hidden = true;
      obsBtn.setAttribute("aria-expanded", "false");
    };
    obsBtn.addEventListener("click", () => {
      const open = pop.hidden;
      pop.hidden = !open;
      obsBtn.setAttribute("aria-expanded", String(open));
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !pop.hidden) {
        close();
        obsBtn.focus();
      }
    });
    document.addEventListener("click", (e) => {
      if (!pop.hidden && !(e.target as Element).closest(".hud-obs")) close();
    });
    pop.querySelector("[data-precise]")?.addEventListener("click", () => {
      close();
      document.dispatchEvent(new CustomEvent("sky:request-precise"));
    });
  }

  // Language toggle: set cookie, reload (SPEC §6.3). The href also works without JS.
  document
    .querySelector<HTMLAnchorElement>("[data-lang-toggle]")
    ?.addEventListener("click", (e) => {
      const lang = (e.currentTarget as HTMLAnchorElement).dataset.langToggle;
      if (lang !== "ja" && lang !== "en") return;
      e.preventDefault();
      // biome-ignore lint/suspicious/noDocumentCookie: simple first-party preference cookie
      document.cookie = `lang=${lang}; Path=/; Max-Age=31536000; SameSite=Lax; Secure`;
      location.reload();
    });
}
