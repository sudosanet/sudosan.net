/**
 * Explore-mode display settings panel (LAYERS button): satellite tags (on/off, names, brightness
 * limit) and constellation figures (cycle/all/off, hold time). State lives in ../sat-settings.ts
 * and ../const-settings.ts; this only binds the DOM.
 */
import { type ConstSettings, constSettings } from "../const-settings";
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

  // Constellations.
  const cSegs = [...pop.querySelectorAll<HTMLButtonElement>("[data-cs]")];
  const hold = pop.querySelector<HTMLInputElement>("[data-cs-hold]");
  const holdOut = pop.querySelector<HTMLOutputElement>("[data-cs-hold-out]");
  const renderConst = (c: ConstSettings) => {
    for (const b of cSegs) b.setAttribute("aria-pressed", String(c.mode === b.dataset.v));
    if (hold && document.activeElement !== hold) hold.value = String(c.holdSec);
    if (holdOut) holdOut.textContent = `${c.holdSec}s`;
    if (hold) hold.disabled = c.mode !== "cycle";
  };
  renderConst(constSettings.get());
  constSettings.subscribe(renderConst);
  for (const b of cSegs) {
    b.addEventListener("click", () => {
      const m = b.dataset.v;
      if (m === "cycle" || m === "all" || m === "off") constSettings.set({ mode: m });
    });
  }
  hold?.addEventListener("input", () => constSettings.set({ holdSec: Number(hold.value) }));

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
