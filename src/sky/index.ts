import { precompile } from "../lib/precompile";
import { formatObs } from "../lib/sidereal";
import { carryBodies, computeSkyFrame, computeStarTransform } from "./astro";
import { airlessTarget, applyAirless, stepAirless } from "./astro/airless";
import { altAzToWorld } from "./astro/coords";
import type { SkyFrame } from "./astro/types";
import { bestAzimuth, type ViewTarget } from "./best-view";
import { createBodyTags } from "./body-tags";
import { markStatic, setRendererLabel } from "./capability";
import { requestCompass } from "./compass";
import type { StarNameEntry } from "./data/stars-format";
import { loadEvents } from "./events/client";
import { mountEvents } from "./events-ui";
import { createExploreControls } from "./explore/controls";
import { createExplore } from "./explore/index";
import { fetchComets, fetchSats, satsUrl } from "./feeds";
import { runIntro, typeInHud } from "./intro";
import { createLayers, type SkyLayers } from "./layers";
import { BACKGROUND_GROUPS } from "./layers/satellites";
import type { FrameContext, Layer } from "./layers/types";
import {
  loadObserver,
  type ResolvedObserver,
  requestPreciseLocation,
  resolveObserver,
} from "./observer";
import {
  downgrade,
  FrameMonitor,
  initialTier,
  isMobile,
  TIERS,
  type Tier,
  TierProbe,
  tierRank,
  upgrade,
} from "./quality";
import { createSkyRenderer } from "./renderer";
import { BACKGROUND_TAGS, satSettings } from "./sat-settings";
import { createSatTags } from "./sat-tags";
import { setupScrollDim } from "./scroll";
import { createState } from "./state";
import { SimClock } from "./time";

const FRAME_REFRESH_MS = 1000;

/** Entry point, dynamically imported by SkyBoot.astro. Never throws to the page. */
export async function boot(): Promise<void> {
  const canvas = document.getElementById("sky") as HTMLCanvasElement | null;
  if (!canvas) return;
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;

  let sky: Awaited<ReturnType<typeof createSkyRenderer>>;
  try {
    sky = await createSkyRenderer(canvas);
  } catch (err) {
    console.warn("[sky] renderer init failed", err);
    markStatic();
    return;
  }
  setRendererLabel(sky.backend === "webgpu" ? "WebGPU" : "WebGL2");

  const dev = devOverrides();
  // biome-ignore lint/suspicious/noExplicitAny: dev/verification hook (renderer.info)
  if (dev.debug) (window as any).__sky = sky;
  const observer = dev.observer ?? (await loadObserver());
  const nav = navigator as Navigator & { deviceMemory?: number };
  const clock = new SimClock();
  if (dev.time) clock.jumpTo(dev.time);
  const store = createState({
    observer,
    clock,
    mode: "background",
    tier:
      dev.tier ??
      initialTier({ backend: sky.backend, mobile: isMobile(), deviceMemory: nav.deviceMemory }),
  });
  announceObserver(observer);
  sky.applyTier(TIERS[store.get().tier]);

  // Precise geolocation (user-initiated). Listen from the start so a click during layer setup
  // is not lost; the result is applied once the engine is ready (applyPrecise below).
  let compassOn = false;
  let compassTarget: number | null = null;
  let applyPrecise: ((p: { lat: number; lon: number }) => void) | null = null;
  let pendingPrecise: { lat: number; lon: number } | null = null;
  document.addEventListener("sky:request-precise", async () => {
    // Compass permission must be requested inside the click (iOS), before any await.
    void requestCompass((h) => {
      compassTarget = h;
    }).then((ok) => {
      compassOn ||= ok;
    });
    try {
      const p = await requestPreciseLocation();
      if (applyPrecise) applyPrecise(p);
      else pendingPrecise = p;
    } catch (err) {
      console.info("[sky] geolocation unavailable", err);
    }
  });

  // Quality: downgrade on sustained slow frames, then periodically probe back up (never above
  // the tier the device started at). The current tier is shown in the footer.
  const startTier = store.get().tier;
  const tierEl = document.querySelector<HTMLElement>("[data-tier]");
  const setTier = (t: Tier) => {
    store.set("tier", t);
    sky.applyTier(TIERS[t]);
    if (tierEl) tierEl.textContent = t.toUpperCase();
  };
  if (tierEl) tierEl.textContent = startTier.toUpperCase();
  const probe = new TierProbe(() => {
    const cur = store.get().tier;
    if (tierRank(cur) >= tierRank(startTier)) return false;
    monitor.reset();
    setTier(upgrade(cur));
    return true;
  });
  const monitor = new FrameMonitor(() => {
    if (dev.tier) return; // pinned by ?skytier=
    const next = downgrade(store.get().tier);
    if (next === store.get().tier) return;
    setTier(next);
    probe.downgraded();
  });

  /** Time of the last drawn frame; -Infinity forces the next frame past the throttle. */
  let lastRender = Number.NEGATIVE_INFINITY;
  /** Draw on the next animation frame even when throttled (reduced motion, past the hero). */
  const invalidate = () => {
    lastRender = Number.NEGATIVE_INFINITY;
  };

  let sl: SkyLayers;
  try {
    const tier = TIERS[store.get().tier];
    // Starlink is thousands of elements; skip the download entirely on `low`.
    const groups = tier.starlinkInBackground
      ? BACKGROUND_GROUPS
      : BACKGROUND_GROUPS.filter((g) => g !== "starlink");
    sl = await createLayers({
      hiRes: store.get().tier === "high",
      maxTextureSize: sky.maxTextureSize,
      faintStars: TIERS[store.get().tier].starLimitMag > 6.5,
      satellites: { url: satsUrl(groups), observer: () => store.get().observer },
      comets: fetchComets(),
      labelRoot: document.getElementById("sky-tags"),
      lang: document.documentElement.lang === "ja" ? "ja" : "en",
    });
  } catch (err) {
    console.warn("[sky] layer init failed", err);
    sky.dispose();
    markStatic();
    return;
  }
  const layers: Layer[] = sl.list;
  for (const l of layers) sky.scene.add(l.object);

  // Background camera: alt 35° with FOV 70°; portrait widens to FOV 80° and lifts to alt 40° so
  // the bottom edge still sits on the horizon (no strip of ground on phones). Azimuth: the compass
  // heading when the visitor enabled it (phones, with precise location), else the most
  // interesting direction for this place and time (best-view.ts, chosen on the first frame),
  // else south / north.
  let bgAz: number | null = null;
  let compassAz: number | null = null;
  const bgView = () => {
    const portrait = canvas.clientHeight > canvas.clientWidth;
    const fov = portrait ? 80 : 70;
    const aspect = canvas.clientWidth / Math.max(1, canvas.clientHeight);
    const rad = Math.PI / 180;
    const halfH = Math.atan(Math.tan((fov / 2) * rad) * aspect) / rad;
    return { alt: fov / 2, fov, halfH };
  };
  const aimCamera = () => {
    const o = store.get().observer;
    const az = compassOn && compassAz !== null ? compassAz : (bgAz ?? (o.lat >= 0 ? 180 : 0));
    const v = bgView();
    sky.camera.position.set(0, 0, 0);
    sky.camera.up.set(0, 1, 0);
    sky.camera.lookAt(...altAzToWorld(v.alt, az));
    sky.camera.fov = v.fov;
    sky.camera.updateProjectionMatrix();
  };
  sky.resize();
  aimCamera();
  // Only when the canvas box really changed (width, orientation, desktop window): it is 100lvh
  // tall, so mobile toolbars showing/hiding on scroll fire `resize` without changing it.
  let lastBox = `${canvas.clientWidth}x${canvas.clientHeight}`;
  addEventListener("resize", () => {
    const box = `${canvas.clientWidth}x${canvas.clientHeight}`;
    if (box === lastBox) return;
    lastBox = box;
    sky.resize(); // clears the canvas: draw again on the next frame, whatever the throttle
    if (store.get().mode === "background") aimCamera();
    invalidate();
  });

  // Explore mode (SPEC §5.6).
  const controls = createExploreControls(sky.camera, canvas);
  aimCamera(); // camera-controls' constructor resets the camera orientation
  // biome-ignore lint/suspicious/noExplicitAny: dev/verification hook
  if (dev.debug) (window as any).__skyControls = controls;
  const lang = document.documentElement.lang === "ja" ? "ja" : "en";
  let starNamesP: Promise<StarNameEntry[]> | null = null;
  /** starnames.v1.json, fetched once (explore panel and events finder share it). */
  const starNames = () =>
    (starNamesP ??= fetch("/data/starnames.v1.json")
      .then((r) => (r.ok ? (r.json() as Promise<StarNameEntry[]>) : []))
      .catch(() => []));
  let namesJa: Promise<Record<string, string>> | null = null;
  const explore = createExplore({
    canvas,
    controls,
    store,
    layers,
    satellites: sl.satellites,
    current: () => (frame ? { frame, ctx } : null),
    panel: {
      lang,
      observer: () => ({ ...store.get().observer, elevation: 0 }),
      stars: sl.stars,
      starNames,
      namesJa: () =>
        (namesJa ??= import("./data/names-ja.json")
          .then((m) => m.default as Record<string, string>)
          .catch(() => ({}))),
      comets: fetchComets,
      describeSat: (norad, t) => sl.satellites.describe(norad, t),
    },
  });
  store.subscribe((s, changed) => {
    if (changed !== "mode") return;
    for (const l of layers) l.setMode?.(s.mode);
    if (s.mode === "explore") controls.enable();
    else {
      controls.disable();
      aimCamera();
    }
    invalidate();
  });
  const exploreBtn = document.querySelector<HTMLButtonElement>("[data-explore]");
  const tagsRoot = document.getElementById("sky-tags");
  const satTags = tagsRoot ? createSatTags(tagsRoot) : null;
  const bodyTags = tagsRoot ? createBodyTags(tagsRoot, lang) : null;
  if (exploreBtn) {
    exploreBtn.hidden = false;
    exploreBtn.addEventListener("click", () => explore.enter({ trigger: exploreBtn }));
  }

  // Sim time ↔ HUD.
  const announceTime = (c: SimClock) =>
    document.dispatchEvent(
      new CustomEvent("sky:time", { detail: { time: c.isLive ? null : c.now() } }),
    );
  store.get().clock.onChange((c) => {
    announceTime(c);
    base = null; // force a full recompute (not just the per-frame carry)
    invalidate();
  });
  if (!store.get().clock.isLive) announceTime(store.get().clock);
  document.querySelector("[data-live]")?.addEventListener("click", () => store.get().clock.live());

  applyPrecise = (p) => {
    const o = resolveObserver({
      precise: p,
      server: { ...store.get().observer, city: store.get().observer.city },
    });
    store.set("observer", o);
    announceObserver(o);
    bgAz = null; // re-pick the best direction for the new place
    aimCamera();
    base = null; // recompute everything for the new observer (and refresh the footer)
    invalidate();
    refreshEvents();
  };

  // Events (SPEC §5.8): computed in a worker for the observer, after first paint; recomputed
  // when the observer changes. Clicking one jumps the sim clock to it.
  const eventsUi = mountEvents((e, button) => {
    store.get().clock.jumpTo(new Date(e.time));
    // Turn to the event; events below the horizon still face their azimuth, just above it.
    explore.enter({ alt: Math.max(e.alt, 8), az: e.az, label: e.name[lang], trigger: button });
  });
  let eventsRun = 0;
  const refreshEvents = () => {
    const run = ++eventsRun;
    const o = store.get().observer;
    const go = async () => {
      try {
        const [sats, comets] = await Promise.all([fetchSats(["stations"]), fetchComets()]);
        const events = await loadEvents(
          { lat: o.lat, lon: o.lon, elevation: 0 },
          new Date(),
          { stars: sl.stars, starNames, showers: sl.showers },
          { sats, comets },
        );
        if (run === eventsRun) eventsUi.render(events);
      } catch (err) {
        console.info("[sky] events unavailable", err);
        if (run === eventsRun) eventsUi.fail();
      }
    };
    if ("requestIdleCallback" in window) requestIdleCallback(() => void go(), { timeout: 3000 });
    else setTimeout(() => void go(), 500);
  };
  refreshEvents();

  const intro = { exposure: reducedMotion ? 1 : 2 ** -4, progress: reducedMotion ? 1 : 0 };
  typeInHud(reducedMotion);
  void runIntro(intro, reducedMotion);
  const isPastHero = setupScrollDim();

  let frame: SkyFrame | null = null;
  /** Frame before the airless override (refreshed at 1 Hz, star transform per frame). */
  let base: SkyFrame | null = null;
  let frameAt = 0;
  /** Shown airless factor (eased in real time toward the target); null until the first frame. */
  let airlessShown: number | null = null;
  let last = performance.now();

  /**
   * First frame: build its shaders with compileAsync (in slices, yielding to the main thread)
   * instead of inside render() as one long task. It runs after the layers' first update, so it
   * compiles exactly what the first render() would have — same objects, same textures — and
   * nothing is drawn until it is done: the frames look as before.
   */
  let warmup: "pending" | "compiling" | "done" = "pending";
  const t0 = last;
  const ctx: FrameContext = {
    camera: sky.camera,
    time: 0,
    dt: 0,
    exposure: 1,
    intro: 1,
    tier: TIERS[store.get().tier],
    reducedMotion,
    mode: "background",
    viewportHeight: canvas.clientHeight,
    fovDeg: sky.camera.fov,
    backend: sky.backend,
    dpr: sky.renderer.getPixelRatio(),
  };

  const step = (now: number) => {
    if (warmup === "compiling") return;
    const s = store.get();
    // Throttles (SPEC §5.1): hidden → stop (rAF pauses itself); past hero → 10 fps;
    // reduced motion in background → one frame per minute.
    const minInterval = s.mode === "explore" ? 0 : reducedMotion ? 60_000 : isPastHero() ? 100 : 0;
    const animating = intro.progress < 1;
    if (!animating && now - lastRender < minInterval) return;
    const dt = now - last;
    last = now;
    if (minInterval === 0) monitor.push(dt);

    const date = s.clock.now();
    if (!base || date.getTime() - frameAt >= FRAME_REFRESH_MS || date.getTime() < frameAt) {
      base = computeSkyFrame(date, { lat: s.observer.lat, lon: s.observer.lon, elevation: 0 });
      frameAt = date.getTime();
    } else {
      // Per-frame star transform (cheap) + the bodies carried along with it: keeps sidereal
      // motion smooth for everything between 1 Hz refreshes.
      const st = computeStarTransform(date, {
        lat: s.observer.lat,
        lon: s.observer.lon,
        elevation: 0,
      });
      base = carryBodies(base, st);
    }
    // Airless daytime: switch at one Sun altitude with a short real-time crossfade.
    const target = airlessTarget(base.sun.altGeometric);
    airlessShown =
      airlessShown === null ? target : stepAirless(airlessShown, target, dt / 1000, reducedMotion);
    frame = applyAirless(base, airlessShown);
    if (s.mode === "background") {
      if (bgAz === null && !compassOn) {
        // Most interesting direction for this place/time (once; again after a location change).
        const extras: ViewTarget[] = [];
        const mo = base.moon;
        if (mo.alt > 5) extras.push({ dir: mo.dir, weight: 6 * mo.illumination + 2 });
        for (const p of base.planets) if (p.mag < 1.5) extras.push({ dir: p.dir, weight: 3 });
        const v = bgView();
        bgAz = bestAzimuth(sl.stars, base.eqjToHor, extras, v.alt, v.fov / 2, v.halfH);
        aimCamera();
      }
      if (compassOn && compassTarget !== null) {
        // Follow the compass smoothly (shortest way round).
        const cur = compassAz ?? compassTarget;
        const d = ((compassTarget - cur + 540) % 360) - 180;
        compassAz = (cur + d * (1 - Math.exp(-(dt / 1000) * 6)) + 360) % 360;
        aimCamera();
      }
    }
    if (s.mode === "explore") controls.update(dt / 1000);
    ctx.time = (now - t0) / 1000;
    ctx.dt = dt / 1000;
    ctx.exposure = intro.exposure;
    ctx.intro = intro.progress;
    ctx.tier = TIERS[s.tier];
    ctx.mode = s.mode;
    ctx.viewportHeight = canvas.clientHeight;
    ctx.dpr = sky.renderer.getPixelRatio();
    ctx.fovDeg = s.mode === "explore" ? controls.fov() : sky.camera.fov;
    for (const l of layers) l.update(frame, ctx);
    if (warmup === "pending") {
      warmup = "compiling";
      void precompile(sky.renderer, sky.scene, sky.camera).then(() => {
        warmup = "done";
      });
      return;
    }
    sky.render();
    lastRender = now;
    explore.frame(frame, ctx);
    satTags?.update(
      sl.satellites.labels(),
      ctx,
      canvas,
      s.mode === "explore" ? satSettings.get() : BACKGROUND_TAGS,
    );
    bodyTags?.update(frame, ctx, canvas);
  };

  if (pendingPrecise) applyPrecise(pendingPrecise); // clicked during layer setup
  sky.renderer.setAnimationLoop(step);
  if (location.hash === "#sky") explore.enter({ trigger: exploreBtn });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) sky.renderer.setAnimationLoop(null);
    else {
      last = performance.now();
      monitor.reset();
      invalidate(); // the clock moved on while hidden
      sky.renderer.setAnimationLoop(step);
    }
  });
}

function announceObserver(o: ResolvedObserver): void {
  document.dispatchEvent(
    new CustomEvent("sky:observer", {
      detail: {
        lon: o.lon,
        lat: o.lat,
        label: formatObs(o.city, o.lat, o.lon),
      },
    }),
  );
}

/**
 * Dev/verification hook (scripts/dev/sky-shots.ts): `?skytime=<ISO>` jumps the SimClock to
 * that instant before the first frame; `&obs=lat,lon` replaces the observer; `&skytier=high|mid|low`
 * pins the quality tier (no auto-downgrade); `&skydebug` exposes `window.__sky`. Only reads the
 * URL; nothing is stored. Harmless in production (equivalent to a time jump).
 */
type DevOverrides = { time?: Date; observer?: ResolvedObserver; debug?: boolean; tier?: Tier };

function devOverrides(): DevOverrides {
  const q = new URLSearchParams(location.search);
  const out: DevOverrides = {
    debug: q.has("skydebug"),
  };
  const t = q.get("skytime");
  if (t) {
    const d = new Date(t);
    if (!Number.isNaN(d.getTime())) out.time = d;
  }
  const tier = q.get("skytier");
  if (tier === "high" || tier === "mid" || tier === "low") out.tier = tier;
  const o = q.get("obs")?.split(",").map(Number);
  if (o && o.length === 2 && o.every(Number.isFinite) && Math.abs(o[0]) <= 90) {
    out.observer = { lat: o[0], lon: o[1], city: "DEV", source: "default" };
  }
  return out;
}
