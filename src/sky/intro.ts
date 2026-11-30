import gsap from "gsap";

/**
 * Dark-adaptation opening (SPEC §5.5): every load, ≤ 2.5 s, skippable, skipped under reduced motion.
 * Only the sky is affected; page content is never hidden.
 * Exposure ramps −4 EV → 0 EV over ~2 s; `progress` lets layers stage brightest-first / Milky Way last.
 */
export interface IntroState {
  /** linear exposure multiplier */
  exposure: number;
  /** 0..1 */
  progress: number;
}

export function runIntro(state: IntroState, reducedMotion: boolean): Promise<void> {
  const finish = () => {
    state.exposure = 1;
    state.progress = 1;
  };
  if (reducedMotion) {
    finish();
    return Promise.resolve();
  }
  const ev = { v: -4, p: 0 };
  state.exposure = 2 ** ev.v;
  state.progress = 0;
  return new Promise((resolve) => {
    const tl = gsap.timeline({
      onComplete: () => {
        cleanup();
        finish();
        resolve();
      },
    });
    // 0.3 s black while the HUD values "type in", then 2.0 s ramp. Total 2.3 s.
    tl.to(ev, {
      v: 0,
      p: 1,
      duration: 2.0,
      delay: 0.3,
      ease: "power2.out",
      onUpdate: () => {
        state.exposure = 2 ** ev.v;
        state.progress = ev.p;
      },
    });
    const skip = () => tl.progress(1);
    const events = ["pointerdown", "keydown", "wheel", "touchstart", "scroll"] as const;
    const cleanup = () => {
      for (const e of events) removeEventListener(e, skip);
    };
    for (const e of events) addEventListener(e, skip, { once: true, passive: true });
  });
}

/** HUD "type-in" effect for the first 0.3 s (cosmetic; text is already in the DOM). */
export function typeInHud(reducedMotion: boolean): void {
  if (reducedMotion) return;
  const els = document.querySelectorAll<HTMLElement>("[data-hud] .hud-val");
  for (const el of els) {
    gsap.fromTo(
      el,
      { clipPath: "inset(0 100% 0 0)" },
      { clipPath: "inset(0 0% 0 0)", duration: 0.3, ease: "steps(12)" },
    );
  }
}
