/**
 * Satellite tags: satellites currently drawn on the sky (sunlit and bright enough) get a sci-fi tracking box — corner brackets around the dot — and its
 * designation in the "cyber" code face, in background and explore mode. Which ones: see
 * sat-settings.ts (by brightness; background fixed, explore set by the visitor).
 *
 * DOM, not WebGL: a pooled absolutely-positioned div per satellite, moved with a transform each
 * rendered frame (≤ MAX_TAGS, brightest first). The container sits between the canvas and
 * #sky-dim, so tags dim with the sky on scroll and never cover page content.
 *
 * Tags fade in (CSS animation) and out (kept FADE_MS with .st-out before removal), and names
 * fade too; a name already shown keeps its place in collisions, so two crossing satellites
 * don't swap names back and forth.
 */
import { Vector3 } from "three/webgpu";
import type { SatLabel } from "./layers/satellites";
import type { FrameContext } from "./layers/types";
import { pickTagged, type SatTagSettings } from "./sat-settings";

const MAX_TAGS = 120;
/** Approximate name advance per character (Share Tech Mono 11px + tracking), CSS px. */
const CHAR_W = 7.3;
/** Box size (CSS px) for the faintest and brightest drawn satellites. */
const BOX_MIN = 14;
const BOX_MAX = 22;
/** Fade-out time; matches the .st opacity transition in global.css. */
const FADE_MS = 400;

export interface SatTags {
  update(
    list: SatLabel[],
    ctx: FrameContext,
    canvas: HTMLCanvasElement,
    settings: SatTagSettings,
  ): void;
  clear(): void;
}

interface Tag {
  el: HTMLDivElement;
  name: HTMLSpanElement;
  /** Name visible in the last frame (wins collisions against newcomers). */
  named: boolean;
  /** performance.now() when it started fading out, or null while shown. */
  leaving: number | null;
}

interface Placed {
  tag: Tag;
  r: { x0: number; y0: number; x1: number; y1: number };
}

export function createSatTags(root: HTMLElement): SatTags {
  const pool = new Map<number, Tag>();
  const rects: Placed["r"][] = [];
  const placed: Placed[] = [];
  const shown = new Set<number>();
  const v = new Vector3();
  const fwd = new Vector3();

  const make = (norad: number, text: string) => {
    const el = document.createElement("div");
    el.className = "st";
    const box = document.createElement("span");
    box.className = "st-box";
    const name = document.createElement("span");
    name.className = "st-name";
    name.textContent = text;
    el.appendChild(box);
    el.appendChild(name);
    root.appendChild(el);
    const entry: Tag = { el, name, named: false, leaving: null };
    pool.set(norad, entry);
    return entry;
  };

  return {
    update(list, ctx, canvas, settings) {
      const cam = ctx.camera;
      cam.getWorldDirection(fwd);
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      shown.clear();
      // Only what is in view competes (so the night-time top-up shows up on screen), brightest
      // first: they win name collisions and the MAX_TAGS cut.
      const inView = list.filter((s) => {
        const [x0, y0, z0] = s.dir;
        if (x0 * fwd.x + y0 * fwd.y + z0 * fwd.z <= 0.05) return false;
        v.set(x0, y0, z0).multiplyScalar(500).project(cam);
        return Math.abs(v.x) <= 1.05 && Math.abs(v.y) <= 1.05;
      });
      const sorted = pickTagged(inView, settings);
      rects.length = 0;
      placed.length = 0;
      for (const s of sorted) {
        if (shown.size >= MAX_TAGS) break;
        const [x0, y0, z0] = s.dir;
        if (x0 * fwd.x + y0 * fwd.y + z0 * fwd.z <= 0.05) continue;
        v.set(x0, y0, z0).multiplyScalar(500).project(cam);
        if (Math.abs(v.x) > 1.05 || Math.abs(v.y) > 1.05) continue;
        const entry = pool.get(s.norad) ?? make(s.norad, s.name);
        if (entry.leaving !== null) {
          entry.leaving = null;
          entry.el.classList.remove("st-out");
        }
        if (entry.name.textContent !== s.name) entry.name.textContent = s.name;
        // Brighter → larger box (mag −4 … 5).
        const k = Math.min(1, Math.max(0, (5 - s.mag) / 9));
        const size = Math.round(BOX_MIN + (BOX_MAX - BOX_MIN) * k);
        const x = ((v.x + 1) / 2) * w;
        const y = ((1 - v.y) / 2) * h;
        entry.el.style.setProperty("--st-size", `${size}px`);
        entry.el.classList.toggle("st-shadow", !!s.inShadow);
        // Name rectangle (right of the box), resolved below.
        const nx0 = x + size / 2 + 10;
        const ny0 = y - size / 2 - 7;
        placed.push({
          tag: entry,
          r: { x0: nx0, y0: ny0, x1: nx0 + 22 + s.name.length * CHAR_W, y1: ny0 + 13 },
        });
        entry.el.style.transform = `translate(${Math.round(x - size / 2)}px, ${Math.round(y - size / 2)}px)`;
        shown.add(s.norad);
      }
      // Overlapping names: names already shown first, then brightest first; the loser's name
      // is hidden (its box stays).
      for (const pass of [true, false]) {
        for (const { tag, r } of placed) {
          if (tag.named !== pass) continue;
          const clash =
            !settings.names ||
            rects.some((q) => r.x0 < q.x1 && r.x1 > q.x0 && r.y0 < q.y1 && r.y1 > q.y0);
          if (!clash) rects.push(r);
          tag.named = !clash;
          tag.el.classList.toggle("st-anon", clash);
        }
      }
      const now = performance.now();
      for (const [norad, e] of pool) {
        if (shown.has(norad)) continue;
        if (e.leaving === null) {
          e.leaving = now;
          e.named = false;
          e.el.classList.add("st-out");
        } else if (now - e.leaving >= FADE_MS) {
          e.el.remove();
          pool.delete(norad);
        }
      }
    },
    clear() {
      for (const e of pool.values()) e.el.remove();
      pool.clear();
    },
  };
}
