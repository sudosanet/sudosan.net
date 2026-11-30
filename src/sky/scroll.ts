import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";

/**
 * Dim the sky to 55% once the user scrolls past the hero — a CSS overlay, not a re-render (SPEC §5.4).
 * Returns a getter telling the engine whether the hero is out of view (→ 10 fps throttle).
 */
export function setupScrollDim(): () => boolean {
  gsap.registerPlugin(ScrollTrigger);
  const root = document.documentElement;
  const hero = document.querySelector(".hero");
  let pastHero = false;
  if (!hero) return () => false;
  const state = { dim: 0 };
  ScrollTrigger.create({
    trigger: hero,
    start: "bottom 60%",
    end: "bottom top",
    scrub: true,
    onUpdate: (self) => {
      state.dim = 0.45 * self.progress;
      root.style.setProperty("--sky-dim", state.dim.toFixed(3));
    },
    onToggle: () => {},
  });
  ScrollTrigger.create({
    trigger: hero,
    start: "bottom top",
    onEnter: () => {
      pastHero = true;
    },
    onLeaveBack: () => {
      pastHero = false;
    },
  });
  return () => pastHero;
}
