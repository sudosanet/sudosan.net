/**
 * Constellation figures (user decision 2026-12-01; data: d3-celestial, BSD-3-Clause).
 *
 * "cycle" (default): one constellation whose label point is up and in view is picked at random;
 * its lines trace in (DRAW_S), hold (settings.holdSec), fade out (FADE_S), and the next one
 * starts tracing as the previous fades. "all": every figure, static. Only while their stars
 * are drawn (limiting magnitude, FIGURE_LIM).
 *
 * Geometry: one LineSegments per figure, EQJ unit vectors (great-circle subdivided ≤ 1.5°) on
 * a group whose matrix is the frame's EQJ→world rotation. A per-vertex "prog" (0…1 along each
 * polyline) lets the fragment stage reveal the figure progressively (uDraw). Names are DOM
 * labels in the #sky-tags overlay (same layer as the satellite tags).
 */
import { attribute, float, positionWorld, smoothstep, uniform, vec3, vec4 } from "three/tsl";
import type { Node } from "three/webgpu";
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Group,
  LineBasicNodeMaterial,
  LineSegments,
  Matrix4,
  Vector3,
} from "three/webgpu";
import { clamp, DEG } from "../astro/coords";
import type { SkyFrame } from "../astro/types";
import { BACKGROUND_CONST, type ConstSettings, constSettings } from "../const-settings";
import type { ConstellationFigure, ConstellationFile } from "../data/constellations";
import { effectiveLimitMag } from "./psf";
import type { FrameContext, Layer } from "./types";
import { SKY_RADIUS } from "./types";

/**
 * Figures fade in between these drawn limiting magnitudes: from when 3rd-magnitude stars show
 * (most figures' brightest stars) to when 4.5 mag stars do (nearly all their stars). Moonless,
 * that is Sun −6.5° → −9° in twilight; a bright Moon delays it slightly.
 */
const FIGURE_LIM: readonly [number, number] = [3, 4.5];

const DRAW_S = 3;
const FADE_S = 3;
/** Line colour (scene-linear, additive): a soft cyan that reads as UI, not as starlight. */
const LINE_RGB: [number, number, number] = [0.05, 0.13, 0.13];
/** A figure qualifies when its label point is this high and inside this NDC box. */
const MIN_ALT_DEG = 18;
const VIEW_NDC = 0.8;
/** Don't repeat any of the last few figures. */
const RECENT = 6;

interface Figure {
  data: ConstellationFigure;
  label: Vector3; // EQJ unit
  line?: LineSegments;
  uAlpha?: { value: number };
  uDraw?: { value: number };
  el?: HTMLDivElement;
}

interface Active {
  fig: Figure;
  t0: number;
}

const eqjVec = (ra: number, dec: number, out = new Vector3()) =>
  out.set(
    Math.cos(dec * DEG) * Math.cos(ra * DEG),
    Math.cos(dec * DEG) * Math.sin(ra * DEG),
    Math.sin(dec * DEG),
  );

function buildGeometry(fig: ConstellationFigure): BufferGeometry {
  const pos: number[] = [];
  const prog: number[] = [];
  const a = new Vector3();
  const b = new Vector3();
  const p = new Vector3();
  const q = new Vector3();
  for (const poly of fig.lines) {
    const n = poly.length - 1;
    for (let i = 0; i < n; i++) {
      eqjVec(poly[i][0], poly[i][1], a);
      eqjVec(poly[i + 1][0], poly[i + 1][1], b);
      const ang = a.angleTo(b);
      const steps = Math.max(1, Math.ceil(ang / (1.5 * DEG)));
      for (let k = 0; k < steps; k++) {
        p.copy(a)
          .lerp(b, k / steps)
          .normalize();
        q.copy(a)
          .lerp(b, (k + 1) / steps)
          .normalize();
        pos.push(p.x, p.y, p.z, q.x, q.y, q.z);
        prog.push((i + k / steps) / n, (i + (k + 1) / steps) / n);
      }
    }
  }
  const g = new BufferGeometry();
  g.setAttribute(
    "position",
    new BufferAttribute(new Float32Array(pos.map((v) => v * SKY_RADIUS * 0.997)), 3),
  );
  g.setAttribute("prog", new BufferAttribute(new Float32Array(prog), 1));
  return g;
}

export function createConstellations(
  data: Promise<ConstellationFile | null>,
  labelRoot: HTMLElement | null,
  lang: "ja" | "en",
): Layer {
  const group = new Group();
  group.name = "constellations";
  group.matrixAutoUpdate = false;
  group.renderOrder = 15;
  const m4 = new Matrix4();
  const v = new Vector3();
  const sp = new Vector3();
  const fwd = new Vector3();
  let figures: Figure[] = [];
  void data.then((f) => {
    if (!f) return;
    figures = f.constellations.map((c) => ({ data: c, label: eqjVec(c.label[0], c.label[1]) }));
  });

  const ensure = (fig: Figure) => {
    if (fig.line) return fig;
    const uAlpha = uniform(0);
    const uDraw = uniform(1);
    const mat = new LineBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: false,
      blending: AdditiveBlending,
    });
    const pr = attribute("prog", "float") as unknown as Node<"float">;
    // Trace-in: fragments beyond uDraw along the polyline are hidden (soft edge).
    const reveal = float(1).sub(smoothstep(uDraw.sub(0.03), uDraw, pr));
    // Fade into the horizon.
    const altFade = smoothstep(0, 0.12, positionWorld.normalize().y);
    mat.colorNode = vec4(
      vec3(...LINE_RGB)
        .mul(uAlpha)
        .mul(reveal)
        .mul(altFade),
      1,
    );
    const line = new LineSegments(buildGeometry(fig.data), mat);
    line.frustumCulled = false;
    line.renderOrder = 15;
    line.visible = false;
    group.add(line);
    fig.line = line;
    fig.uAlpha = uAlpha;
    fig.uDraw = uDraw;
    if (labelRoot) {
      const el = document.createElement("div");
      el.className = "cn-label";
      // English: the IAU (Latin) name alone, as English-language charts label them. Japanese:
      // the Japanese name over the Latin name (user decision 2026-12-03).
      const latin = (fig.data.la ?? fig.data.en).toUpperCase();
      const main = document.createElement("span");
      main.className = "cn-name";
      main.textContent = lang === "ja" ? fig.data.ja : latin;
      el.appendChild(main);
      if (lang === "ja") {
        const sub = document.createElement("span");
        sub.className = "cn-sub";
        sub.textContent = latin;
        el.appendChild(sub);
      }
      el.style.opacity = "0";
      labelRoot.appendChild(el);
      fig.el = el;
    }
    return fig;
  };

  /** World direction of a figure's label point and whether it is usable now. */
  const labelScreen = (fig: Figure, ctx: FrameContext) => {
    v.copy(fig.label).applyMatrix4(m4);
    const altOk = v.y > Math.sin(MIN_ALT_DEG * DEG);
    ctx.camera.getWorldDirection(fwd);
    if (v.dot(fwd) <= 0.1) return { altOk, front: false, inView: false, x: 0, y: 0 };
    const s = sp.copy(v).multiplyScalar(500).project(ctx.camera);
    const inView = Math.abs(s.x) < VIEW_NDC && Math.abs(s.y) < VIEW_NDC;
    return { altOk, front: true, inView, x: s.x, y: s.y };
  };

  let active: Active[] = [];
  const recent: Figure[] = [];
  let lastMode: ConstSettings["mode"] | null = null;

  const pick = (ctx: FrameContext): Figure | null => {
    const busy = new Set(active.map((a) => a.fig));
    const cands = figures.filter((f) => {
      if (busy.has(f) || recent.includes(f)) return false;
      const s = labelScreen(f, ctx);
      return s.altOk && s.inView;
    });
    if (cands.length === 0) return null;
    return cands[Math.floor(Math.random() * cands.length)];
  };

  const hideAll = () => {
    for (const f of figures) {
      if (f.line) f.line.visible = false;
      if (f.el) f.el.style.opacity = "0";
    }
    active = [];
  };

  return {
    name: "constellations",
    object: group,
    update(frame: SkyFrame, ctx: FrameContext) {
      m4.fromArray(frame.eqjToHor);
      group.matrix.copy(m4);
      group.matrixWorldNeedsUpdate = true;
      const s = ctx.mode === "explore" ? constSettings.get() : BACKGROUND_CONST;
      // Shown when the stars that make up the figures are: tied to the limiting magnitude the
      // stars are drawn with (twilight, Moon, airless daytime sky, zoom), not to sky darkness.
      // Intro: after the stars.
      const lim = effectiveLimitMag(frame, ctx);
      const sky =
        clamp((lim - FIGURE_LIM[0]) / (FIGURE_LIM[1] - FIGURE_LIM[0]), 0, 1) *
        clamp((ctx.intro - 0.6) / 0.4, 0, 1);
      if (s.mode !== lastMode) {
        hideAll();
        lastMode = s.mode;
      }
      if (s.mode === "off" || figures.length === 0 || sky === 0) {
        hideAll();
        return;
      }
      const w = labelRoot?.clientWidth ?? 0;
      const h = labelRoot?.clientHeight ?? 0;
      const show = (fig: Figure, alpha: number, draw: number) => {
        ensure(fig);
        const line = fig.line as LineSegments;
        (fig.uAlpha as { value: number }).value = alpha * sky;
        (fig.uDraw as { value: number }).value = draw;
        line.visible = alpha > 0.001;
        if (fig.el) {
          const p = labelScreen(fig, ctx);
          const onScreen = p.front && Math.abs(p.x) < 1.05 && Math.abs(p.y) < 1.05;
          const vis = alpha * sky * (onScreen ? 1 : 0);
          fig.el.dataset.on = onScreen ? "1" : "0";
          fig.el.style.opacity = vis.toFixed(3);
          if (vis > 0) {
            const x = ((p.x + 1) / 2) * w;
            const y = ((1 - p.y) / 2) * h;
            fig.el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px) translate(-50%, -50%)`;
          }
        }
      };

      if (s.mode === "all") {
        for (const f of figures) {
          const up = (() => {
            v.copy(f.label).applyMatrix4(m4);
            return v.y > 0;
          })();
          if (up) show(f, 1, 1);
          else if (f.line) {
            f.line.visible = false;
            if (f.el) f.el.style.opacity = "0";
          }
        }
        return;
      }

      // cycle
      const t = ctx.time;
      const total = DRAW_S + s.holdSec + FADE_S;
      active = active.filter((a) => {
        if (t - a.t0 < total) return true;
        if (a.fig.line) a.fig.line.visible = false;
        if (a.fig.el) a.fig.el.style.opacity = "0";
        return false;
      });
      // Start the next one as the newest begins to fade out (or immediately if none).
      const newest = active[active.length - 1];
      if (!newest || t - newest.t0 >= DRAW_S + s.holdSec) {
        const f = pick(ctx);
        if (f) {
          active.push({ fig: f, t0: t });
          recent.push(f);
          if (recent.length > RECENT) recent.shift();
        }
      }
      for (const a of active) {
        const e = t - a.t0;
        const draw = ctx.reducedMotion ? 1 : Math.min(1, e / DRAW_S);
        const fadeIn = Math.min(1, e / (ctx.reducedMotion ? FADE_S : DRAW_S * 0.6));
        const fadeOut = e > DRAW_S + s.holdSec ? 1 - (e - DRAW_S - s.holdSec) / FADE_S : 1;
        const alpha = Math.max(0, Math.min(fadeIn, fadeOut));
        // Label follows the trace: appears once the lines are mostly drawn.
        show(a.fig, alpha, draw);
        if (a.fig.el) {
          const on = a.fig.el.dataset.on === "1" ? 1 : 0;
          const lbl = Math.min(1, Math.max(0, (e - DRAW_S * 0.6) / 1.2)) * fadeOut * sky * on;
          a.fig.el.style.opacity = Math.max(0, lbl).toFixed(3);
        }
      }
    },
    dispose() {
      for (const f of figures) {
        f.line?.geometry.dispose();
        (f.line?.material as LineBasicNodeMaterial | undefined)?.dispose();
        f.el?.remove();
      }
    },
  };
}
