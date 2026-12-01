/**
 * Atmosphere (SPEC §5.4): three.js TSL `SkyMesh` (Preetham) for day + sunset scattering,
 * driven by the real (refracted) Sun direction, plus a small analytic twilight / night model:
 *
 *   L = SkyMesh·gain(sunAlt)·dayW(sunAlt)        Preetham fades out ≈ −2° (its "earth shadow");
 *                                               gain rises for a low Sun (eye adaptation)
 *     + twilight(dir, sun)·(1 − darkness)^1.5    zenith blue + sunward horizon glow, → 0 at −18°
 *     + moonlight(dir)·darkness                  faint blue-grey moonlit sky + aureole
 *     + NIGHT_BG + airglow(alt)                  never pure black: NIGHT_BG → #020409 under AgX
 *
 * Exposure (intro) scales the day/twilight/moon terms only, so the first frames never dip
 * below the page background. Values follow the HDR model in ./stars.ts.
 */
import { SkyMesh } from "three/addons/objects/SkyMesh.js";
import {
  cameraPosition,
  dot,
  exp,
  float,
  max,
  normalize,
  positionWorld,
  pow,
  screenCoordinate,
  sin,
  smoothstep,
  uniform,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import type { Node } from "three/webgpu";
import { Vector3 } from "three/webgpu";
import type { SkyFrame } from "../astro/types";
import type { FrameContext, Layer } from "./types";

type V3 = Node<"vec3">;

/** Night sky background (scene-linear) → #020409 through AgX (see stars.ts header). */
export const NIGHT_BG: [number, number, number] = [0.0027, 0.0037, 0.0064];
/** Preetham output → scene-linear scale so the day zenith sits ≈ 0.3–0.5. */
const DAY_GAIN = 0.3;
/** Extra gain for a low Sun (adaptation), reached at sun altitude ≤ 0°. */
const LOW_SUN_BOOST = 1.3;

export function createAtmosphere(): Layer {
  const sky = new SkyMesh();
  sky.name = "atmosphere";
  sky.scale.setScalar(4000);
  sky.frustumCulled = false;
  sky.renderOrder = -10;
  sky.turbidity.value = 2.2;
  sky.rayleigh.value = 1.6;
  sky.mieCoefficient.value = 0.003;
  sky.mieDirectionalG.value = 0.82;
  sky.cloudCoverage.value = 0;
  sky.showSunDisc.value = 0; // solarsystem.ts draws the disc at its true size

  const uSun = uniform(new Vector3(0, 1, 0));
  const uSunAlt = uniform(30); // geometric, deg
  const uDark = uniform(0);
  const uAirless = uniform(0);
  const uExposure = uniform(1);
  const uMoon = uniform(new Vector3(0, -1, 0));
  const uMoonLight = uniform(0);

  const preetham = sky.material.colorNode as unknown as Node<"vec4">;
  const dir = normalize(positionWorld.sub(cameraPosition));
  const alt = max(dir.y, 0);
  const sunH = vec2(uSun.x, uSun.z);
  const dirH = vec2(dir.x, dir.z);
  const azCos = dot(normalize(dirH.add(vec2(1e-5, 0))), normalize(sunH.add(vec2(1e-5, 0))));

  // Day: Preetham, faded out as the sun goes below ≈ −2° (where it would go black anyway).
  const dayW = smoothstep(-3.5, 1.0, uSunAlt);
  const gain = float(1)
    .sub(smoothstep(0, 25, uSunAlt))
    .mul(LOW_SUN_BOOST)
    .add(1)
    .mul(DAY_GAIN);
  const day = (preetham.rgb as unknown as V3).mul(gain).mul(dayW);

  // Twilight: deep-blue zenith brightening toward the horizon + warm sunward glow.
  const tw = float(1).sub(uDark);
  const twW = pow(tw, 1.5).mul(float(1).sub(dayW));
  const horizonLift = pow(float(1).sub(alt), 3).mul(1.6).add(1);
  // Zenith twilight dims ≈ ×e per 7° of solar depression (≈ 1 mag / 6.4°) and matches
  // Preetham's low-sun zenith at 0°.
  const zenith = vec3(0.02, 0.045, 0.11)
    .mul(exp(uSunAlt.min(0).div(7)))
    .mul(horizonLift);
  const sunward = pow(azCos.mul(0.5).add(0.5), 3);
  const glowAmp = exp(uSunAlt.min(0).div(4.5)).mul(0.9); // sunAlt ≤ 0 here → fades with depression
  const glowBand = exp(alt.negate().div(0.09));
  const glow = vec3(0.55, 0.26, 0.09).mul(glowAmp).mul(glowBand).mul(sunward);
  const twilight = zenith.add(glow).mul(twW);

  // Moonlit night sky (blue-grey, brighter toward the horizon) + aureole around the Moon.
  const cosM = dot(dir, uMoon);
  const aureole = pow(max(cosM, 0), 60)
    .mul(0.6)
    .add(pow(max(cosM, 0), 6).mul(0.15));
  const moonSky = vec3(0.003, 0.005, 0.0095)
    .mul(pow(float(1).sub(alt), 2).mul(0.8).add(1))
    .add(vec3(0.01, 0.011, 0.012).mul(aureole))
    .mul(uMoonLight)
    .mul(uDark);

  // Airglow + distant-city glow near the horizon (very subtle), and the fixed night floor.
  // van Rhijn-like brightening toward the horizon, slightly blue so the dark sky has depth.
  const airglow = vec3(0.0017, 0.0021, 0.003)
    .mul(exp(alt.negate().div(0.2)))
    .mul(uDark);
  const night = vec3(NIGHT_BG[0], NIGHT_BG[1], NIGHT_BG[2]);

  // Airless daytime (astro/airless.ts): scattering and airglow vanish, only the night floor stays.
  const air = float(1).sub(uAirless);
  const rgb = day.add(twilight).add(moonSky).mul(uExposure).add(airglow).mul(air).add(night);
  // ±1.75 % multiplicative dither: breaks 8-bit banding of the smooth dark gradients.
  const n = sin(dot(screenCoordinate.xy, vec2(12.9898, 78.233)))
    .mul(43758.5453)
    .fract();
  sky.material.colorNode = vec4(rgb.mul(n.sub(0.5).mul(0.035).add(1)), 1);
  sky.material.needsUpdate = true;

  return {
    name: "atmosphere",
    object: sky,
    update(frame: SkyFrame, ctx: FrameContext) {
      const s = frame.sun;
      uSun.value.set(s.dir[0], s.dir[1], s.dir[2]);
      sky.sunPosition.value.copy(uSun.value);
      uSunAlt.value = s.altGeometric;
      uDark.value = frame.darkness;
      uAirless.value = frame.airless;
      uExposure.value = ctx.exposure;
      const m = frame.moon;
      uMoon.value.set(m.dir[0], m.dir[1], m.dir[2]);
      // Moonlight on the sky ∝ illum² (phase law, roughly) × altitude.
      uMoonLight.value =
        m.illumination ** 2 * Math.sin(Math.max(m.alt, 0) * (Math.PI / 180)) ** 0.5;
    },
    dispose() {
      sky.geometry.dispose();
      sky.material.dispose();
    },
  };
}
