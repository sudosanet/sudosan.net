/**
 * Explore mode (SPEC §5.6): enter via `EXPLORE SKY` or `#sky`; content fades out (gsap 300 ms)
 * and becomes inert; the HUD (OBS/UTC/LST) stays with EXIT, a ±12 h time slider and LIVE.
 * Exit: EXIT, Esc, browser back (we push `#sky`). Focus returns to the control that entered.
 * Also owns: click picking → info panel, DOM labels (satellites, GEO/QZSS markers, event
 * target, selection reticle), keyboard control and the live text summary for screen readers.
 */

import { gsap } from "gsap";
import { Vector3 } from "three/webgpu";
import { type Lang, t } from "../../i18n";
import { altAzToWorld, RAD } from "../astro/coords";
import { compassPoint, PLANET_NAMES } from "../astro/summary";
import type { SkyFrame } from "../astro/types";
import type { StarNameEntry } from "../data/stars-format";
import { pxPerRadian } from "../layers/psf";
import type { SatellitesLayer } from "../layers/satellites";
import type { FrameContext, Layer, PickHit } from "../layers/types";
import type { SkyStore } from "../state";
import type { ExploreControls } from "./controls";
import { describePick, type PanelDeps, renderPanel } from "./panel";
import { mountSatSettingsUi } from "./sat-settings-ui";

const PICK_PX = 12;
const SUMMARY_MS = 2000;

/** Display name for a GEO/GNSS marker: the English designation (e.g. "QZS-1R", "Himawari-9"). */
export function markerName(raw: string): string {
  const h = /HIMAWARI[-\s]?(\d+)/i.exec(raw);
  if (h) return `Himawari-${h[1]}`;
  const q = /QZS[-\s]?(\d+[A-Z]?)/i.exec(raw);
  if (q) return `QZS-${q[1]}`;
  return raw;
}

export interface ExploreTarget {
  /** Direction to face (deg); omitted → keep the current view. */
  alt?: number;
  az?: number;
  /** Label shown at the target direction (e.g. an event name). */
  label?: string;
  /** Element to return focus to on exit. */
  trigger?: HTMLElement | null;
}

export interface ExploreDeps {
  canvas: HTMLCanvasElement;
  controls: ExploreControls;
  store: SkyStore;
  layers: Layer[];
  satellites: SatellitesLayer;
  panel: PanelDeps;
  /** Latest frame + context (null before the first frame). */
  current(): { frame: SkyFrame; ctx: FrameContext } | null;
}

export function createExplore(d: ExploreDeps) {
  const root = document.getElementById("explore");
  const lang: Lang = document.documentElement.lang === "ja" ? "ja" : "en";
  const q = <T extends Element>(sel: string) => root?.querySelector<T>(sel) ?? null;
  const exitBtn = q<HTMLButtonElement>("[data-explore-exit]");
  const slider = q<HTMLInputElement>("[data-explore-time]");
  const sliderOut = q<HTMLOutputElement>("[data-explore-time-out]");
  const liveBtn = q<HTMLButtonElement>("[data-explore-live]");
  const fovOut = q<HTMLElement>("[data-explore-fov]");
  const azOut = q<HTMLElement>("[data-explore-az]");
  const altOut = q<HTMLElement>("[data-explore-alt]");
  const panel = q<HTMLElement>("[data-explore-panel]");
  const summary = q<HTMLElement>("[data-explore-summary]");
  const labels = q<HTMLElement>("[data-explore-labels]");
  const satUi = root ? mountSatSettingsUi(root) : null;
  const content = [document.getElementById("main"), document.querySelector(".sky-footer")].filter(
    (e): e is HTMLElement => !!e,
  );
  const exploreBtn = document.querySelector<HTMLButtonElement>("[data-explore]");

  let active = false;
  let pushed = false;
  let trigger: HTMLElement | null = null;
  let target: { dir: [number, number, number]; label: string } | null = null;
  let selected: { hit: PickHit; eqj?: Vector3 } | null = null;
  let lastSummary = 0;
  let lastSummaryText = "";
  let starNames: StarNameEntry[] | null = null;

  // ── enter / exit ───────────────────────────────────────────────────────────────────────
  const hud = document.querySelector<HTMLElement>("[data-hud]");
  let hudObserver: ResizeObserver | null = null;
  const bar = root?.querySelector<HTMLElement>(".explore-bar") ?? null;
  let barObserver: ResizeObserver | null = null;
  // Operating hint: shown on entering, gone after a few seconds (or the first drag).
  const help = q<HTMLElement>("[data-explore-help]");
  let helpTimer: ReturnType<typeof setTimeout> | null = null;
  const hideHelp = () => help?.classList.add("off");
  const enter = (opts: ExploreTarget = {}) => {
    trigger = opts.trigger ?? exploreBtn;
    const { alt, az } = opts;
    const hasDir = alt !== undefined && az !== undefined;
    target =
      hasDir && opts.label !== undefined ? { dir: altAzToWorld(alt, az), label: opts.label } : null;
    if (!active) {
      active = true;
      if (location.hash !== "#sky") {
        history.pushState({ sky: true }, "", "#sky");
        pushed = true;
      }
      document.documentElement.classList.add("sky-explore");
      // Explore controls sit below the (fixed) HUD, whose height varies (wrapping).
      if (hud && root) {
        hudObserver ??= new ResizeObserver(() => {
          root.style.setProperty("--hud-h", `${hud.getBoundingClientRect().height}px`);
        });
        hudObserver.observe(hud);
      }
      // …and the panels above the bottom bar, whose height changes when ⋯ unfolds (phones).
      if (bar && root) {
        barObserver ??= new ResizeObserver(() => {
          root.style.setProperty("--xbar-h", `${bar.getBoundingClientRect().height}px`);
        });
        barObserver.observe(bar);
      }
      for (const el of content) el.inert = true;
      gsap.killTweensOf(content); // a leave() fade-in may still be running
      gsap.to(content, { autoAlpha: 0, duration: 0.3, ease: "power1.out" });
      if (root) root.hidden = false;
      d.store.set("mode", "explore");
      syncSlider();
      void d.panel.starNames().then((n) => {
        starNames = n;
      });
      help?.classList.remove("off");
      if (helpTimer) clearTimeout(helpTimer);
      helpTimer = setTimeout(hideHelp, 4500);
      exitBtn?.focus();
    }
    if (hasDir) d.controls.lookAt(alt, az, true);
  };

  /** Actual teardown (called from popstate or directly). */
  const leave = () => {
    if (!active) return;
    active = false;
    pushed = false;
    target = null;
    closePanel();
    satUi?.close();
    hudObserver?.disconnect();
    barObserver?.disconnect();
    hideHelp();
    document.documentElement.classList.remove("sky-explore");
    for (const el of content) el.inert = false;
    // Visible immediately (focus needs it), opacity eases back in. Kill the enter() fade-out
    // first: if it were still running (exit within 0.3 s) it would end on visibility:hidden.
    gsap.killTweensOf(content);
    gsap.set(content, { visibility: "visible" });
    gsap.to(content, { autoAlpha: 1, duration: 0.3, ease: "power1.out" });
    if (root) root.hidden = true;
    labels?.replaceChildren();
    labelPool.clear();
    d.store.set("mode", "background");
    const back = trigger && document.contains(trigger) && !trigger.hidden ? trigger : exploreBtn;
    back?.focus();
  };

  /** EXIT / Esc: undo our history entry so Back and EXIT stay consistent. */
  const exit = () => {
    if (!active) return;
    if (location.hash === "#sky") {
      if (pushed) {
        history.back(); // → popstate → leave()
        return;
      }
      history.replaceState(null, "", location.pathname + location.search);
    }
    leave();
  };

  addEventListener("popstate", () => {
    if (active && location.hash !== "#sky") leave();
    else if (!active && location.hash === "#sky") enter();
  });
  addEventListener("hashchange", () => {
    if (!active && location.hash === "#sky") enter();
  });

  // ── controls ───────────────────────────────────────────────────────────────────────────
  exitBtn?.addEventListener("click", exit);
  liveBtn?.addEventListener("click", () => d.store.get().clock.live());
  slider?.addEventListener("input", () => d.store.get().clock.scrub(Number(slider.value)));
  const syncSlider = () => {
    const h = d.store.get().clock.scrubHours;
    if (slider && document.activeElement !== slider) slider.value = String(h);
    if (sliderOut) sliderOut.value = `${h >= 0 ? "+" : "−"}${Math.abs(h).toFixed(1)} h`;
  };
  d.store.get().clock.onChange(syncSlider);

  const step = () => Math.max(0.5, d.controls.fov() * 0.1);
  root?.querySelectorAll<HTMLButtonElement>("[data-explore-zoom]").forEach((b) => {
    b.addEventListener("click", () =>
      d.controls.zoomBy(b.dataset.exploreZoom === "in" ? 1.4 : 1 / 1.4),
    );
  });

  document.addEventListener("keydown", (e) => {
    if (!active || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    const tag = (e.target as HTMLElement | null)?.tagName;
    const inSlider = tag === "INPUT";
    switch (e.key) {
      case "Escape":
        if (satUi?.isOpen()) satUi.close(true);
        else if (panel && !panel.hidden) closePanel();
        else exit();
        e.preventDefault();
        return;
      case "ArrowLeft":
      case "ArrowRight":
      case "ArrowUp":
      case "ArrowDown": {
        if (inSlider) return;
        const s = step();
        d.controls.rotateBy(
          e.key === "ArrowLeft" ? -s : e.key === "ArrowRight" ? s : 0,
          e.key === "ArrowUp" ? s : e.key === "ArrowDown" ? -s : 0,
        );
        e.preventDefault();
        return;
      }
      case "+":
      case "=":
        d.controls.zoomBy(1.4);
        e.preventDefault();
        return;
      case "-":
      case "_":
        d.controls.zoomBy(1 / 1.4);
        e.preventDefault();
        return;
    }
  });

  // ── picking ────────────────────────────────────────────────────────────────────────────
  let down: { x: number; y: number; t: number } | null = null;
  d.canvas.addEventListener("pointerdown", (e) => {
    if (active) hideHelp();
    if (active) down = { x: e.clientX, y: e.clientY, t: performance.now() };
  });
  d.canvas.addEventListener("pointerup", (e) => {
    if (!active || !down) return;
    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
    const quick = performance.now() - down.t < 600;
    down = null;
    if (moved < 6 && quick) void pickAt(e.clientX, e.clientY);
  });

  const ray = new Vector3();
  const pickAt = async (clientX: number, clientY: number) => {
    const cur = d.current();
    if (!cur) return;
    const r = d.canvas.getBoundingClientRect();
    ray
      .set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1, 0.5)
      .unproject(cur.ctx.camera)
      .sub(cur.ctx.camera.position)
      .normalize();
    const maxAngle = PICK_PX / pxPerRadian(cur.ctx);
    let best: PickHit | null = null;
    for (const l of d.layers) {
      const h = l.pick?.(ray, maxAngle, cur.frame, cur.ctx);
      if (h && (!best || h.angle < best.angle - 1e-9)) best = h;
    }
    if (!best) {
      closePanel();
      return;
    }
    const hit = best;
    selected = { hit };
    try {
      const content = await describePick(hit, cur.frame, d.panel);
      if (panel && selected?.hit === hit) renderPanel(panel, content);
    } catch (err) {
      console.info("[sky] describe failed", err);
    }
  };

  const closePanel = () => {
    selected = null;
    if (panel) panel.hidden = true;
  };
  q<HTMLButtonElement>("[data-panel-close]")?.addEventListener("click", closePanel);

  // ── per-frame DOM labels ───────────────────────────────────────────────────────────────
  const labelPool = new Map<string, HTMLElement>();
  const placed: { x: number; y: number }[] = [];
  const v = new Vector3();
  const fwd = new Vector3();
  const place = (
    key: string,
    dir: readonly [number, number, number],
    text: string,
    cls: string,
    cur: { ctx: FrameContext },
    seen: Set<string>,
  ) => {
    const cam = cur.ctx.camera;
    cam.getWorldDirection(fwd);
    if (dir[0] * fwd.x + dir[1] * fwd.y + dir[2] * fwd.z <= 0.05) return;
    v.set(dir[0], dir[1], dir[2]).multiplyScalar(500).project(cam);
    if (Math.abs(v.x) > 1.1 || Math.abs(v.y) > 1.1) return;
    let el = labelPool.get(key);
    if (!el) {
      el = document.createElement("div");
      labels?.appendChild(el);
      labelPool.set(key, el);
    }
    el.className = `xl ${cls}`;
    if (el.textContent !== text) el.textContent = text;
    const w = d.canvas.clientWidth;
    const h = d.canvas.clientHeight;
    const x = ((v.x + 1) / 2) * w;
    const y = ((1 - v.y) / 2) * h;
    const centred = cls.includes("xl-reticle");
    if (centred) el.style.transform = `translate(${x - 14}px, ${y - 14}px)`;
    else {
      // Stack labels that would overlap (e.g. co-located Himawari-8/9).
      let ly = Math.round(y - 6);
      const lx = Math.round(x + 8);
      while (placed.some((p) => Math.abs(p.x - lx) < 80 && Math.abs(p.y - ly) < 14)) ly += 14;
      placed.push({ x: lx, y: ly });
      el.style.transform = `translate(${lx}px, ${ly}px)`;
    }
    seen.add(key);
  };

  const selectedDir = (frame: SkyFrame): [number, number, number] | null => {
    if (!selected) return null;
    const h = selected.hit;
    if (h.kind === "satellite") return d.satellites.dirOf(h.key as number) ?? h.dir;
    if (h.kind === "sun") return frame.sun.dir;
    if (h.kind === "moon") return frame.moon.dir;
    if (h.kind === "planet") return frame.planets.find((p) => p.id === h.key)?.dir ?? h.dir;
    if (h.kind === "dso" && h.data) {
      // Fixed J2000 position, carried by the sky's rotation (marker stays on it when zoomed in).
      const { ra, dec } = h.data as { ra: number; dec: number };
      const r = (ra * Math.PI) / 180;
      const dd = (dec * Math.PI) / 180;
      const v = [Math.cos(dd) * Math.cos(r), Math.cos(dd) * Math.sin(r), Math.sin(dd)];
      const m = frame.eqjToHor; // column-major 4×4
      const x = m[0] * v[0] + m[4] * v[1] + m[8] * v[2];
      const y = m[1] * v[0] + m[5] * v[1] + m[9] * v[2];
      const z = m[2] * v[0] + m[6] * v[1] + m[10] * v[2];
      const l = Math.hypot(x, y, z) || 1;
      return [x / l, y / l, z / l];
    }
    return h.dir;
  };

  const updateSummary = (frame: SkyFrame, ctx: FrameContext, now: number) => {
    if (!summary || now - lastSummary < SUMMARY_MS) return;
    lastSummary = now;
    const view = d.controls.view();
    const cam = ctx.camera;
    cam.getWorldDirection(fwd);
    const halfFov = (ctx.fovDeg / 2) * Math.max(1, cam.aspect);
    const inView = (dir: readonly [number, number, number]) =>
      Math.acos(Math.min(1, dir[0] * fwd.x + dir[1] * fwd.y + dir[2] * fwd.z)) * RAD < halfFov &&
      dir[1] > 0;
    const names: { n: string; m: number }[] = [];
    if (frame.sun.alt > 0 && inView(frame.sun.dir))
      names.push({ n: lang === "ja" ? "太陽" : "Sun", m: -26 });
    if (inView(frame.moon.dir)) names.push({ n: lang === "ja" ? "月" : "Moon", m: frame.moon.mag });
    for (const p of frame.planets) {
      if (p.mag <= frame.limitingMag && inView(p.dir))
        names.push({ n: PLANET_NAMES[p.id as keyof typeof PLANET_NAMES][lang], m: p.mag });
    }
    if (starNames) {
      const st = d.panel.stars;
      for (let i = 0; i < st.count && st.mag[i] <= Math.min(1.6, frame.limitingMag); i++) {
        const n = starNames[i];
        if (!n?.proper) continue;
        const x = st.positions[i * 3];
        const y = st.positions[i * 3 + 1];
        const z = st.positions[i * 3 + 2];
        const m = frame.eqjToHor;
        const hx = m[0] * x + m[4] * y + m[8] * z;
        const hy = m[1] * x + m[5] * y + m[9] * z;
        const hz = m[2] * x + m[6] * y + m[10] * z;
        if (inView([hx, hy, hz])) names.push({ n: n.proper, m: st.mag[i] });
      }
    }
    names.sort((a, b) => a.m - b.m);
    const list = names.slice(0, 6).map((x) => x.n);
    const text = t(lang, "explore.summary")
      .replace("{dir}", compassPoint(view.az, 8)[lang])
      .replace("{alt}", String(Math.round(view.alt)))
      .replace(
        "{list}",
        list.length ? list.join(lang === "ja" ? "、" : ", ") : t(lang, "explore.summary.none"),
      );
    if (text !== lastSummaryText) {
      lastSummaryText = text;
      summary.textContent = text;
    }
  };

  return {
    enter,
    exit,
    get active() {
      return active;
    },
    /** Per rendered frame while in explore mode. */
    frame(frame: SkyFrame, ctx: FrameContext) {
      if (!active) return;
      const now = performance.now();
      if (fovOut) {
        const fov =
          ctx.fovDeg < 1
            ? `${Math.round(ctx.fovDeg * 60)}′`
            : `${ctx.fovDeg < 10 ? ctx.fovDeg.toFixed(1) : Math.round(ctx.fovDeg)}°`;
        if (fovOut.textContent !== fov) fovOut.textContent = fov;
      }
      if (azOut && altOut) {
        const view = d.controls.view();
        const az = `${view.az.toFixed(1)}°`;
        const alt = `${view.alt >= 0 ? "+" : "−"}${Math.abs(view.alt).toFixed(1)}°`;
        if (azOut.textContent !== az) azOut.textContent = az;
        if (altOut.textContent !== alt) altOut.textContent = alt;
      }
      const seen = new Set<string>();
      placed.length = 0;
      // Drawn satellites are tagged by sky/sat-tags.ts in every mode.
      for (const m of d.satellites.markers()) {
        place(
          `m${m.norad}`,
          altAzToWorld(m.alt, m.az),
          markerName(m.name),
          "xl-marker",
          { ctx },
          seen,
        );
      }
      if (target) place("target", target.dir, target.label, "xl-target", { ctx }, seen);
      const sd = selectedDir(frame);
      if (sd) place("reticle", sd, "", "xl-reticle", { ctx }, seen);
      for (const [k, el] of labelPool) {
        if (!seen.has(k)) {
          el.remove();
          labelPool.delete(k);
        }
      }
      updateSummary(frame, ctx, now);
    },
  };
}

export type Explore = ReturnType<typeof createExplore>;
