/**
 * Explore-mode satellite tag settings panel (SAT button): tags on/off, names on/off and the
 * brightness limit. State lives in ../sat-settings.ts; this only binds the DOM.
 */
import { type SatTagSettings, satSettings } from "../sat-settings";

export interface SatSettingsUi {
  isOpen(): boolean;
  close(focusToggle?: boolean): void;
}

export function mountSatSettingsUi(root: HTMLElement): SatSettingsUi | null {
  const toggle = root.querySelector<HTMLButtonElement>("[data-sat-toggle]");
  const pop = root.querySelector<HTMLElement>("#sat-settings");
  if (!toggle || !pop) return null;
  const mag = pop.querySelector<HTMLInputElement>("[data-ss-mag]");
  const magOut = pop.querySelector<HTMLOutputElement>("[data-ss-mag-out]");
  const segs = [...pop.querySelectorAll<HTMLButtonElement>("[data-ss]")];

  const render = (s: SatTagSettings) => {
    for (const b of segs) {
      const key = b.dataset.ss as "tags" | "names";
      b.setAttribute("aria-pressed", String(s[key] === (b.dataset.v === "1")));
    }
    if (mag && document.activeElement !== mag) mag.value = String(s.magLimit);
    if (magOut) magOut.textContent = s.magLimit.toFixed(1);
    if (mag) mag.disabled = !s.tags;
  };
  render(satSettings.get());
  satSettings.subscribe(render);

  for (const b of segs) {
    b.addEventListener("click", () => {
      const key = b.dataset.ss as "tags" | "names";
      satSettings.set({ [key]: b.dataset.v === "1" });
    });
  }
  mag?.addEventListener("input", () => satSettings.set({ magLimit: Number(mag.value) }));

  const setOpen = (open: boolean) => {
    pop.hidden = !open;
    toggle.setAttribute("aria-expanded", String(open));
  };
  toggle.addEventListener("click", () => setOpen(pop.hidden === true));
  return {
    isOpen: () => !pop.hidden,
    close(focusToggle = false) {
      setOpen(false);
      if (focusToggle) toggle.focus();
    },
  };
}
