/**
 * Shared point-source rendering (stars + planets): photometry → PSF sprite, all in TSL.
 * See the exposure / HDR model documented at the top of ./stars.ts.
 */
import {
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
import type { SkyFrame } from "../astro/types";
import type { FrameContext } from "./types";

type F = Node<"float">;
type V3 = Node<"vec3">;

const DEG = Math.PI / 180;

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
/** PSF core σ in CSS px for faint sources; floor keeps sub-pixel stars from aliasing. */
const SIGMA0 = 0.75;
/** Halo (wide Moffat wing) amplitude relative to peak and its core radius in CSS px. */
const HALO_AMP = 0.03;
const HALO_R0 = 2.4;
/** Intensity below which the PSF is cut (sizes the sprite). */
const EPS = 0.0012;
/** Sprite diameter cap, CSS px. */
const SIZE_MAX = 72;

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
}

export function createPointUniforms(): PointUniforms {
  return {
    lim: uniform(LIM_NIGHT),
    threshold: uniform(T_NIGHT),
    flicker: uniform(0),
    time: uniform(0),
    pxPerRad: uniform(600),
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

export function updatePointUniforms(u: PointUniforms, frame: SkyFrame, ctx: FrameContext): void {
  const lim = frame.limitingMag;
  u.threshold.value = thresholdPeak(lim);
  // Intro exposure (−4 EV → 0) shifts the effective limit: brightest stars appear first.
  u.lim.value =
    lim +
    2.5 * Math.log10(Math.max(ctx.exposure, 1e-4)) +
    PHOTO_BOOST * frame.darkness +
    zoomLimitBoost(ctx.fovDeg, ctx.mode);
  u.flicker.value = ctx.reducedMotion ? 0 : 1;
  u.time.value = ctx.time;
  u.pxPerRad.value = pxPerRadian(ctx);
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
 *   I(r) = P·exp(−r²/2σ²) + H·(1 + (r/r_h)²)^−2.5,   σ grows ∝ log2 F above F = 1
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
  const sigma = min(float(SIGMA0).mul(l2.mul(0.55).add(1)), 4.5);
  const halo = peak.mul(HALO_AMP);
  const rh = float(HALO_R0).mul(l2.mul(0.45).add(1));
  // Sprite radius: where the core or the halo drops below EPS.
  const rCore = sigma.mul(sqrt(max(log2(max(peak, EPS).div(EPS)).mul(2 * Math.LN2), 0)));
  const rHalo = rh.mul(sqrt(max(pow(max(halo, EPS).div(EPS), 1 / 2.5).sub(1), 0)));
  const radiusPx = max(rCore, rHalo).add(0.75);
  const visible = peak.greaterThan(EPS);
  const sizePx = visible.select(min(radiusPx.mul(2), SIZE_MAX), float(0));

  // Reddening near the horizon, renormalised to V so the magnitude stays the V magnitude.
  const tr = transmissionNode(x);
  const trV = pow(float(10), x.sub(1).mul(K_V).mul(-0.4));
  const tint = tr.div(trV);

  const vColor = varying(color.mul(tint).mul(peak), "vPsfColor") as unknown as V3;
  const vSigma = varying(sigma, "vPsfSigma") as unknown as F;
  const vHalo = varying(halo.div(max(peak, 1e-6)), "vPsfHalo") as unknown as F;
  const vRh = varying(rh, "vPsfRh") as unknown as F;
  const vSize = varying(sizePx, "vPsfSize") as unknown as F;

  const r = length(uv().sub(0.5)).mul(vSize);
  const core = exp(r.mul(r).div(vSigma.mul(vSigma).mul(-2)));
  const q = r.div(vRh);
  const wing = pow(q.mul(q).add(1), -2.5).mul(vHalo);
  // Soft edge so the sprite boundary never shows.
  const edge = float(1).sub(smoothstep(vSize.mul(0.5).sub(1.0), vSize.mul(0.5), r));
  const intensity = core.add(wing).mul(edge);

  const mat = new PointsNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: AdditiveBlending,
    sizeAttenuation: false,
  });
  mat.positionNode = dir.mul(input.radius);
  mat.sizeNode = sizePx;
  mat.colorNode = vec4(vColor.mul(intensity), 1);
  return mat;
}

/** Desaturate a blackbody colour (stars look pale to the eye) and normalise to unit luminance. */
export function eyeColor(rgb: V3, saturation = 0.9): V3 {
  const c = mix(vec3(1), rgb, saturation);
  const lum = c.x.mul(0.2126).add(c.y.mul(0.7152)).add(c.z.mul(0.0722));
  return c.div(clamp(lum, 1e-3, 10));
}
