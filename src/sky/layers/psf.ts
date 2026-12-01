/**
 * Shared point-source rendering (stars + planets): photometry → PSF sprite, all in TSL.
 * See the exposure / HDR model documented at the top of ./stars.ts.
 */
import {
  abs,
  clamp,
  exp,
  float,
  length,
  log,
  log2,
  max,
  min,
  mix,
  pow,
  sin,
  smoothstep,
  sqrt,
  uniform,
  uv,
  varying,
  vec3,
  vec4,
} from "three/tsl";
import type { Node, UniformNode } from "three/webgpu";
import { AdditiveBlending, PointsNodeMaterial } from "three/webgpu";
import { DEG } from "../astro/coords";
import type { SkyFrame } from "../astro/types";
import type { FrameContext } from "./types";

type F = Node<"float">;
type V3 = Node<"vec3">;

/** Peak scene-linear value of a point source exactly at the visibility threshold (night). */
// Display adaptation: a screen at 0.007 (≈ #050a12 over #020409) hides 5–6 mag stars that a
// dark-adapted eye does see; 0.011 keeps the faint star field legible on ordinary displays.
export const T_NIGHT = 0.011;
/** Limiting magnitude the night threshold refers to (dark-sky NELM). */
export const LIM_NIGHT = 6.5;
/** Fraction (in magnitudes) of the sky-brightness change the "eye" adapts to (0 = fixed exposure). */
export const ADAPTATION = 0.6;
/** V-band extinction coefficient, mag/airmass (SPEC §5.4) and per-channel R,G,B for reddening. */
export const K_V = 0.2;
export const K_RGB: [number, number, number] = [0.13, 0.2, 0.34];
/**
 * Peaks above PEAK_KNEE are compressed logarithmically, K·(1 + ln(raw/K)), instead of clipped:
 * Venus/Jupiter don't become blobs, yet Venus > Jupiter > Sirius stay in order (a hard cap
 * made every source brighter than ≈ −1.3 mag identical).
 */
const PEAK_KNEE = 24;
/**
 * PSF core σ for faint sources in DEVICE px (sharp, photo-like points on HiDPI screens; the
 * floor keeps sub-pixel stars from aliasing). Converted to CSS px with the canvas pixel ratio.
 */
const SIGMA0_DEV = 0.62;
/** The σ the photometry was tuned for (CSS px): a narrower core gets its peak raised so a faint
 *  star keeps the same total light (capped so the faint field doesn't turn into white dots). */
const SIGMA_REF = 0.75;
const CORE_GAIN_MAX = 2;
/** Core σ cap (CSS px): the saturated centre of a bright star stays a tight point. */
const SIGMA_MAX = 1.8;
/** Inner halo (lens scatter): Moffat β = 2, amplitude / peak, radius. */
const HALO1_AMP = 0.035;
const HALO1_R0 = 1.8;
/** Outer glow (wide, faint, coloured): Moffat β = 1.4 ≈ r^−2.8, amplitude / peak, radius. */
const HALO2_AMP = 0.004;
const HALO2_R0 = 6;
/** Diffraction spikes (+, screen-aligned like a camera's): amplitude / peak, only for the
 *  brightest handful (fades in between log2(4F) = 6 and 10, i.e. ≈ Vega … Venus). */
const SPIKE_AMP = 0.02;
/** Intensity below which the PSF is cut (sizes the sprite). */
const EPS = 0.0012;
/** Spikes are cut where they fall below this (thin lines need more than EPS to show). */
const SPIKE_EPS = 0.01;
/** Sprite diameter cap, CSS px. */
const SIZE_MAX = 220;

export interface PointUniforms {
  /** Effective zenith limiting magnitude incl. intro exposure (mag). */
  lim: UniformNode<"float", number>;
  /** Threshold peak T for the current sky (scene-linear). */
  threshold: UniformNode<"float", number>;
  /** Scintillation amplitude at airmass 1 (0 under reduced motion). */
  flicker: UniformNode<"float", number>;
  /** Seconds (monotonic). */
  time: UniformNode<"float", number>;
  /** CSS px per radian at the view centre. */
  pxPerRad: UniformNode<"float", number>;
  /** Canvas pixel ratio (device px per CSS px). */
  dpr: UniformNode<"float", number>;
}

export function createPointUniforms(): PointUniforms {
  return {
    lim: uniform(LIM_NIGHT),
    threshold: uniform(T_NIGHT),
    flicker: uniform(0),
    time: uniform(0),
    pxPerRad: uniform(600),
    dpr: uniform(1),
  };
}

/** px per radian from the vertical FOV and canvas height (CSS px). */
export function pxPerRadian(ctx: FrameContext): number {
  return ctx.viewportHeight / 2 / Math.tan((ctx.fovDeg * DEG) / 2);
}

/**
 * Threshold peak T for the current sky: the faintest visible point source has peak ≈ T.
 * The eye adapts to half (in magnitudes) of the background change, so bright stars dim
 * slightly in moonlight/twilight and the brightest planets read as faint dots by day.
 */
export function thresholdPeak(limitingMag: number): number {
  return T_NIGHT * 10 ** (0.4 * ADAPTATION * (LIM_NIGHT - limitingMag));
}

const ZOOM_REF_FOV = 50;
const ZOOM_BOOST_MAX = 9;

/**
 * Explore-mode zoom acts like a telescope: the limiting magnitude gains 5·log10(50°/FOV)
 * (aperture-free "magnification" model, capped at +9 mag ≈ FOV 1°); 0 in background mode.
 * Applied to every point layer so HYG stars, planets and Gaia sources brighten consistently.
 */
export function zoomLimitBoost(fovDeg: number, mode: FrameContext["mode"] = "explore"): number {
  if (mode !== "explore" || !(fovDeg > 0)) return 0;
  return Math.min(ZOOM_BOOST_MAX, Math.max(0, 5 * Math.log10(ZOOM_REF_FOV / fovDeg)));
}

/**
 * Photographic look (user decision 2026-12-01): a long-exposure-like gain of PHOTO_BOOST mag on
 * the effective limit, scaled by sky darkness (no gain by day), so ~8 mag stars show at night.
 */
export const PHOTO_BOOST = 1.5;

/**
 * Faintest magnitude a point source is drawn at: the sky's limiting magnitude shifted by the intro
 * exposure (−4 EV → 0: brightest stars appear first), the photographic gain and the zoom boost.
 * Point layers use the same value for picking, so whatever is drawn can be clicked.
 */
export function effectiveLimitMag(frame: SkyFrame, ctx: FrameContext): number {
  return (
    frame.limitingMag +
    2.5 * Math.log10(Math.max(ctx.exposure, 1e-4)) +
    PHOTO_BOOST * frame.darkness +
    zoomLimitBoost(ctx.fovDeg, ctx.mode)
  );
}

export function updatePointUniforms(u: PointUniforms, frame: SkyFrame, ctx: FrameContext): void {
  u.threshold.value = thresholdPeak(frame.limitingMag);
  u.lim.value = effectiveLimitMag(frame, ctx);
  u.flicker.value = ctx.reducedMotion ? 0 : 1;
  u.time.value = ctx.time;
  u.pxPerRad.value = pxPerRadian(ctx);
  u.dpr.value = ctx.dpr;
}

/** Kasten & Young (1989) relative airmass; altitude in degrees, clamped ≥ 0. */
export function airmassNode(altDeg: F): F {
  const h = max(altDeg, 0);
  return float(1).div(sin(h.mul(DEG)).add(pow(h.add(6.07995), -1.6364).mul(0.50572)));
}

/** Per-channel transmission relative to the zenith for airmass X (mild reddening). */
export function transmissionNode(x: F): V3 {
  const dx = x.sub(1);
  return pow(vec3(10), vec3(K_RGB[0], K_RGB[1], K_RGB[2]).mul(dx).mul(-0.4));
}

export interface PointSourceInput {
  /** Apparent (refracted) WORLD unit direction. Evaluated in the vertex stage. */
  dir: V3;
  /** Apparent visual magnitude above the atmosphere. */
  mag: F;
  /** Unit-luminance linear colour (Rec.709 luminance 1). */
  color: V3;
  /** 0..1 per-source random (scintillation phase). */
  seed: F;
  /** Extra 0..1 visibility factor (tier fade etc.). */
  fade?: F;
  /** World distance of the sprite from the camera. */
  radius: number;
}

/**
 * Build a PointsNodeMaterial for an instanced Sprite. Photometry (vertex stage):
 *   altitude h from dir.y → airmass X (Kasten–Young) → Δm_ext = K_V·(X − 1)
 *   Δ   = lim − (m + Δm_ext)                         magnitudes above the threshold
 *   vis = smoothstep(−0.3, 0.8, Δ) · horizon fade · fade
 *   F   = T · 10^(0.4·Δ) · vis · (1 + scint)         peak, scene-linear
 * PSF (fragment, r in CSS px):
 *   I(r) = P·[exp(−r²/2σ²) + spikes] + P_halo·[a1·(1+(r/r1)²)^−2 + a2·(1+(r/r2)²)^−1.4]
 *   σ, r1, r2 grow ∝ log2 F; spikes only for the brightest; halo colour is more saturated.
 */
export function createPointSourceMaterial(u: PointUniforms, input: PointSourceInput) {
  const { dir, mag, color, seed } = input;
  const altDeg = dir.y
    .clamp(-1, 1)
    .asin()
    .mul(1 / DEG);
  const x = airmassNode(altDeg);
  const delta = u.lim.sub(mag.add(x.sub(1).mul(K_V)));
  const horizonFade = smoothstep(-0.3, 0.4, altDeg);
  let vis = smoothstep(-0.3, 0.8, delta).mul(horizonFade);
  if (input.fade) vis = vis.mul(input.fade);

  // Scintillation: three incommensurate sines per source, amplitude grows with airmass.
  const t = u.time;
  const ph = seed.mul(6.2831853);
  const wobble = sin(t.mul(seed.mul(7).add(9)).add(ph))
    .mul(0.5)
    .add(sin(t.mul(seed.mul(11).add(17)).add(ph.mul(3.1))).mul(0.3))
    .add(sin(t.mul(seed.mul(5).add(27)).add(ph.mul(5.3))).mul(0.2));
  const scintAmp = min(x.sub(1).mul(0.035).add(0.025), 0.35).mul(u.flicker);

  const peakRaw = u.threshold
    .mul(pow(float(10), delta.mul(0.4)))
    .mul(vis)
    .mul(wobble.mul(scintAmp).add(1));
  const peak = min(
    peakRaw,
    log(max(peakRaw.div(PEAK_KNEE), 1))
      .add(1)
      .mul(PEAK_KNEE),
  );
  const l2 = log2(max(peak.mul(4), 1)); // grows above F ≈ 0.25 (≈ 2.5 mag at night)
  // Photographic PSF, layered like a real lens + sensor: a tight core whose saturated area grows
  // slowly, a soft inner halo, a wide faint glow carrying the star's colour, and thin diffraction
  // spikes on the very brightest sources.
  const sigma0 = float(SIGMA0_DEV).div(u.dpr);
  // Everything else (core cap, halo radii, spike length) shrinks with the core so bright stars
  // keep their proportion to the faint ones (≈ 0.55× on a 2× screen, ≈ 0.9× at 1×).
  const sz = pow(sigma0.div(SIGMA_REF), 0.7);
  // Core grows smoothly with brightness so 2–4 mag stars get intermediate sizes.
  const sigma = min(sigma0.mul(l2.mul(0.6).add(1)), sz.mul(SIGMA_MAX));
  // The narrow-core gain is for faint points only; it fades out by log2(4F) ≈ 5.
  const coreGain = mix(
    min(pow(float(SIGMA_REF).div(sigma0), 2), CORE_GAIN_MAX),
    float(1),
    smoothstep(1, 5, l2),
  );
  const corePeak = peak.mul(coreGain);
  // Halos belong to bright stars only; faint ones stay clean points.
  const a1 = peak.mul(HALO1_AMP).mul(smoothstep(1, 4, l2));
  const rh1 = l2.mul(0.35).add(1).mul(HALO1_R0).mul(sz);
  const a2 = peak.mul(HALO2_AMP).mul(smoothstep(2, 6, l2));
  const rh2 = l2.mul(0.2).add(0.6).mul(HALO2_R0).mul(sz);
  const spikeW = smoothstep(6, 10, l2);
  const aS = peak.mul(SPIKE_AMP).mul(spikeW);
  const ls = l2.mul(0.9).add(2).mul(sz);
  // Sprite radius: where each component drops below its cut.
  const rCore = sigma.mul(sqrt(max(log2(max(corePeak, EPS).div(EPS)).mul(2 * Math.LN2), 0)));
  const rH1 = rh1.mul(sqrt(max(pow(max(a1, EPS).div(EPS), 1 / 2).sub(1), 0)));
  const rH2 = rh2.mul(sqrt(max(pow(max(a2, EPS).div(EPS), 1 / 1.4).sub(1), 0)));
  const rSp = ls.mul(max(pow(max(aS, SPIKE_EPS).div(SPIKE_EPS), 1 / 2.5).sub(1), 0));
  const radiusPx = max(max(rCore, rH1), max(rH2, rSp)).add(0.75);
  const visible = peak.greaterThan(EPS);
  const sizePx = visible.select(min(radiusPx.mul(2), SIZE_MAX), float(0));

  // Reddening near the horizon, renormalised to V so the magnitude stays the V magnitude.
  const tr = transmissionNode(x);
  const trV = pow(float(10), x.sub(1).mul(K_V).mul(-0.4));
  const tint = tr.div(trV);
  // Faint stars: a little extra chroma, since their small cores read paler than big ones.
  const cSat = mix(float(1.35), float(1), smoothstep(0, 4, l2));
  const base = max(color.sub(1).mul(cSat).add(1), vec3(0)).mul(tint);
  // Halo colour: more saturated than the (AgX-whitened) core, as star halos look in photos.
  const hc = pow(max(base, 1e-4), vec3(1.6));
  const hLum = hc.x.mul(0.2126).add(hc.y.mul(0.7152)).add(hc.z.mul(0.0722));
  const haloColor = hc.div(max(hLum, 1e-3));

  const vColor = varying(base.mul(peak), "vPsfColor") as unknown as V3;
  const vHaloColor = varying(haloColor.mul(peak), "vPsfHaloColor") as unknown as V3;
  // x: σ, y: inner-halo amp ratio, z: inner radius, w: outer amp ratio
  const vA = varying(
    vec4(sigma, a1.div(max(peak, 1e-6)), rh1, a2.div(max(peak, 1e-6))),
    "vPsfA",
  ) as unknown as Node<"vec4">;
  // x: outer radius, y: spike amp ratio, z: spike scale length, w: sprite size
  const vB = varying(
    vec4(rh2, aS.div(max(peak, 1e-6)), ls, sizePx),
    "vPsfB",
  ) as unknown as Node<"vec4">;

  const vGain = varying(coreGain, "vPsfGain") as unknown as F;

  const vSize = vB.w;
  const p = uv().sub(0.5).mul(vSize);
  const r = length(p);
  const core = exp(r.mul(r).div(vA.x.mul(vA.x).mul(-2)));
  const q1 = r.div(vA.z);
  const inner = pow(q1.mul(q1).add(1), -2).mul(vA.y);
  const q2 = r.div(vB.x);
  const outer = pow(q2.mul(q2).add(1), -1.4).mul(vA.w);
  // Spikes: thin (σ ≈ 0.6 px) lines along screen x and y, falling off as (1 + |s|/ℓ)^−2.5.
  const ax = abs(p.x);
  const ay = abs(p.y);
  const spikeX = exp(ay.mul(ay).mul(-1.4)).mul(pow(ax.div(vB.z).add(1), -2.5));
  const spikeY = exp(ax.mul(ax).mul(-1.4)).mul(pow(ay.div(vB.z).add(1), -2.5));
  const spikes = spikeX.add(spikeY).mul(vB.y);
  // Soft edge: wide fade so the large glow never shows a sprite boundary.
  const half = vSize.mul(0.5);
  const edge = float(1).sub(smoothstep(half.mul(0.6), half, r));
  const intensity = vColor
    .mul(core.mul(vGain).add(spikes))
    .add(vHaloColor.mul(inner.add(outer)))
    .mul(edge);

  const mat = new PointsNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: AdditiveBlending,
    sizeAttenuation: false,
  });
  mat.positionNode = dir.mul(input.radius);
  mat.sizeNode = sizePx;
  mat.colorNode = vec4(intensity, 1);
  return mat;
}

/** Desaturate a blackbody colour (stars look pale to the eye) and normalise to unit luminance. */
export function eyeColor(rgb: V3, saturation = 0.9): V3 {
  const c = mix(vec3(1), rgb, saturation);
  const lum = c.x.mul(0.2126).add(c.y.mul(0.7152)).add(c.z.mul(0.0722));
  return c.div(clamp(lum, 1e-3, 10));
}
