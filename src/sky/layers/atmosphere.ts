/**
 * Atmosphere (SPEC §5.4): three.js TSL `SkyMesh` (Preetham) for day + sunset scattering,
 * driven by the real (refracted) Sun direction, plus a small analytic twilight / night model:
 *
 *   L = (SkyMesh·gain·warm·dayW               Preetham fades out ≈ −4°; its low-sun Mie halo is
 *        + twilight)·shade                    warmed to a golden cast instead of blowing out white
 *     where twilight = deep ozone-blue zenith (thinned under the sunward glow)
 *                    + layered sunward glow (red → orange → yellow, narrowing with depression)
 *                    + purple light (d ≈ 3–6°) + Belt of Venus (anti-sun, d ≲ 6°),
 *       and shade darkens the sky under Earth's shadow on the anti-sun side
 *       (its top rises ≈ 0.9° per degree of solar depression). All → 0 by −18°.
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
  mix,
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
const LOW_SUN_BOOST = 1.0;

export function createAtmosphere(): Layer {
  const sky = new SkyMesh();
  sky.name = "atmosphere";
  sky.scale.setScalar(4000);
  sky.frustumCulled = false;
  sky.renderOrder = -10;
  sky.turbidity.value = 2.2;
  sky.rayleigh.value = 1.6;
  sky.mieCoefficient.value = 0.0018;
  sky.mieDirectionalG.value = 0.78;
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

  // Low-sun shaping, in terms of solar depression d (deg, 0 while the Sun is up), view
  // altitude h (sin alt ≈ rad near the horizon) and sunward azimuth weight.
  const d = uSunAlt.negate().max(0);
  const lowSun = float(1).sub(smoothstep(0, 10, uSunAlt)); // 1 at/below the horizon
  const toSun = azCos.mul(0.5).add(0.5); // 1 toward the Sun's azimuth, 0 opposite
  const antiSun = float(1).sub(toSun);

  // Day: Preetham, faded out as the sun goes below ≈ −2° (where it would go black anyway).
  // Near the horizon on the sunward side its white Mie halo is warmed to a golden-hour cast.
  const dayW = smoothstep(-4.0, 1.5, uSunAlt);
  const gain = float(1)
    .sub(smoothstep(0, 25, uSunAlt))
    .mul(LOW_SUN_BOOST)
    .add(1)
    .mul(DAY_GAIN);
  const warmW = lowSun.mul(pow(toSun, 2)).mul(exp(alt.negate().div(0.35)));
  const nearSun = pow(max(dot(dir, uSun), 0), 40).mul(lowSun);
  const warm = vec3(1)
    .add(vec3(0.12, -0.14, -0.4).mul(warmW))
    .mul(vec3(1).sub(vec3(0.15, 0.4, 0.7).mul(nearSun)));
  const day = (preetham.rgb as unknown as V3).mul(gain).mul(warm).mul(dayW);

  // Twilight (sun ≲ +8°): a deep, ozone-saturated blue zenith, a layered sunward glow
  // (red at the horizon → orange → yellow, narrowing and reddening with depression), the
  // "purple light" high above the set Sun, and on the opposite side Earth's shadow rising
  // under the pink Belt of Venus. Each piece fades with depression on its own scale.
  const tw = float(1).sub(uDark);
  const twW = pow(tw, 1.5);
  const horizonLift = pow(float(1).sub(alt), 3).mul(1.2).add(1);
  // Zenith twilight dims ≈ ×e per 7° of solar depression (≈ 1 mag / 6.4°).
  const zenithBase = vec3(0.012, 0.036, 0.115)
    .mul(exp(uSunAlt.min(0).div(7)))
    .mul(horizonLift)
    .mul(float(1).sub(dayW.mul(0.6)));
  // Sunward glow: height scale H and azimuth width shrink as the Sun sinks.
  const glowH = exp(d.negate().div(4)).mul(0.09).add(0.045);
  const glowK = d.mul(0.5).add(2.6);
  const glowBand = exp(alt.negate().div(glowH));
  const glowAz = pow(toSun, glowK);
  const glowAmp = exp(d.negate().div(3.3))
    .mul(float(1).sub(smoothstep(3, 9, uSunAlt)))
    .mul(1.1);
  const hT = smoothstep(0, glowH.mul(2.2), alt);
  const red = mix(vec3(1.0, 0.2, 0.025), vec3(0.8, 0.1, 0.02), smoothstep(4, 12, d));
  const glowCol = mix(red, vec3(1.0, 0.52, 0.1), hT);
  const glow = glowCol.mul(glowAmp).mul(glowBand).mul(glowAz);
  // The long sunward path near the horizon has lost its blue: thin the zenith blue under the
  // glow so orange stays orange instead of mixing to pink.
  const blueLoss = exp(alt.negate().div(glowH.mul(1.6)))
    .mul(pow(toSun, glowK.mul(0.6)))
    .mul(glowAmp.mul(2).min(1))
    .mul(0.85);
  const zenith = zenithBase.mul(float(1).sub(blueLoss));
  // Purple light: a diffuse rose patch ~15–25° above the Sun, strongest at d ≈ 3–6°.
  const purpleW = smoothstep(1.5, 3.5, d).mul(float(1).sub(smoothstep(5.5, 8.5, d)));
  const pz = alt.sub(0.24).div(0.2);
  const purple = vec3(0.03, 0.011, 0.03)
    .mul(exp(pz.mul(pz).negate()))
    .mul(pow(toSun, 3))
    .mul(purpleW);
  // Belt of Venus: pink band just above Earth's shadow on the anti-sun side.
  const beltW = smoothstep(-1.0, 0.8, d).mul(float(1).sub(smoothstep(3.5, 7.5, d)));
  const shadowTop = d
    .mul(0.9)
    .add(1.2)
    .mul(Math.PI / 180);
  const anti = pow(antiSun, 1.5).mul(beltW);
  const beltProfile = exp(alt.sub(shadowTop).negate().div(0.08)).mul(
    smoothstep(shadowTop.sub(0.01), shadowTop.add(0.045), alt),
  );
  const belt = vec3(0.15, 0.06, 0.055).mul(beltProfile).mul(anti);
  const twilight = zenith.add(glow).add(purple).add(belt).mul(twW);
  // Earth's shadow: the sky below its top edge is darker and bluer (applied to day + twilight).
  const shadowMask = float(1).sub(smoothstep(shadowTop.sub(0.015), shadowTop.add(0.03), alt));
  const shade = vec3(1).sub(vec3(0.55, 0.58, 0.7).mul(shadowMask).mul(anti));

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
  const rgb = day
    .add(twilight)
    .mul(shade)
    .add(moonSky)
    .mul(uExposure)
    .add(airglow)
    .mul(air)
    .add(night);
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
