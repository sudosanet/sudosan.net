/**
 * Planet and Moon labels on the sky itself (user decision 2026-12-02): whatever is above the
 * horizon and in view gets a thin ring, a short leader and a two-line readout — name, then
 * direction · altitude · magnitude (the Moon: phase · illumination). Background and explore mode
 * alike; this replaces a separate PLANETS / MOON list in explore mode.
 *
 * DOM like sat-tags.ts: one pooled element per body in #sky-tags (between the canvas and
 * #sky-dim, so labels dim with the sky on scroll), moved with a transform each rendered frame.
 */
import { Vector3 } from "three/webgpu";
import type { Lang } from "../i18n";
import { compassPoint, MOON_PHASES, moonPhaseIndex, PLANET_NAMES } from "./astro/summary";
import type { BodyState, MoonState, SkyFrame } from "./astro/types";
import type { FrameContext } from "./layers/types";

const RING_MIN = 22;
/** Bodies above this apparent altitude are labelled (refraction lifts them a little). */
const MIN_ALT = 0.5;
const MOON_NAME = { ja: "月", en: "Moon" } as const;
/** Keep clear of the bottom instrument line (first-screen sky line / explore bar), CSS px. */
const BOTTOM_CLEAR = 100;
/** Readout width budget: closer than this to the right edge, the label flips to the left. */
const FLIP_RIGHT = 170;

interface Tag {
  el: HTMLDivElement;
  name: HTMLSpanElement;
  detail: HTMLSpanElement;
}

export interface BodyTags {
  update(frame: SkyFrame, ctx: FrameContext, canvas: HTMLCanvasElement): void;
  clear(): void;
}

export function createBodyTags(root: HTMLElement, lang: Lang): BodyTags {
  const pool = new Map<string, Tag>();
  const v = new Vector3();
  const fwd = new Vector3();

  const make = (id: string): Tag => {
    const el = document.createElement("div");
    el.className = "bt";
    el.innerHTML = '<span class="bt-ring"></span><span class="bt-lead"></span>';
    const txt = document.createElement("span");
    txt.className = "bt-txt";
    const name = document.createElement("span");
    name.className = "bt-n";
    const detail = document.createElement("span");
    detail.className = "bt-d";
    txt.appendChild(name);
    txt.appendChild(detail);
    el.appendChild(txt);
    root.appendChild(el);
    const tag = { el, name, detail };
    pool.set(id, tag);
    return tag;
  };
  const set = (e: HTMLElement, text: string) => {
    if (e.textContent !== text) e.textContent = text;
  };
  const where = (b: BodyState) => `${compassPoint(b.az)[lang]} ${Math.round(b.alt)}°`;

  return {
    update(frame, ctx, canvas) {
      const cam = ctx.camera;
      cam.getWorldDirection(fwd);
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      const pxPerDeg = h / Math.max(0.01, ctx.fovDeg);
      const seen = new Set<string>();
      const bodies: BodyState[] = [frame.moon, ...frame.planets];
      for (const b of bodies) {
        if (b.alt < MIN_ALT) continue;
        const [x0, y0, z0] = b.dir;
        if (x0 * fwd.x + y0 * fwd.y + z0 * fwd.z <= 0.05) continue;
        v.set(x0, y0, z0).multiplyScalar(500).project(cam);
        if (Math.abs(v.x) > 1.02 || Math.abs(v.y) > 1.02) continue;
        const x = ((v.x + 1) / 2) * w;
        const y = ((1 - v.y) / 2) * h;
        if (y > h - BOTTOM_CLEAR) continue;
        const tag = pool.get(b.id) ?? make(b.id);
        if (b.id === "Moon") {
          const m = b as MoonState;
          set(tag.name, MOON_NAME[lang]);
          set(
            tag.detail,
            `${MOON_PHASES[moonPhaseIndex(m.phase)][lang]} · ${Math.round(m.illumination * 100)}%`,
          );
        } else {
          set(tag.name, PLANET_NAMES[b.id as keyof typeof PLANET_NAMES][lang]);
          set(tag.detail, `${where(b)} · MAG ${b.mag.toFixed(1)}`);
        }
        const ring = Math.round(Math.max(RING_MIN, b.angularDiameter * pxPerDeg + 12));
        tag.el.style.setProperty("--bt-ring", `${ring}px`);
        tag.el.classList.toggle("bt-left", x > w - FLIP_RIGHT);
        tag.el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
        seen.add(b.id);
      }
      for (const [id, tag] of pool) {
        if (!seen.has(id)) {
          tag.el.remove();
          pool.delete(id);
        }
      }
    },
    clear() {
      for (const tag of pool.values()) tag.el.remove();
      pool.clear();
    },
  };
}
