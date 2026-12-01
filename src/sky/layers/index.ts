import type { Texture } from "three/webgpu";
import { SRGBColorSpace, TextureLoader } from "three/webgpu";
import type { CometsResponse } from "../data/feeds";
import { decodeStars } from "../data/stars-format";
import type { SkyRenderer } from "../renderer";
import { createAtmosphere } from "./atmosphere";
import { createComets } from "./comets";
import { createHorizon } from "./horizon";
import { createMeteors, type MeteorShowerFile } from "./meteors";
import { createMilkyWay } from "./milkyway";
import { createSatellites, type SatelliteSource } from "./satellites";
import { createSolarSystem } from "./solarsystem";
import { createBlackbodyTexture, createStars } from "./stars";
import type { Layer } from "./types";

const STARS_URL = "/data/stars.v1.bin";
const MOON_URL = "/data/moon.v1.webp";
const SHOWERS_URL = "/data/meteor-showers.json";

async function loadShowers(): Promise<MeteorShowerFile | null> {
  try {
    const res = await fetch(SHOWERS_URL);
    return res.ok ? ((await res.json()) as MeteorShowerFile) : null;
  } catch {
    return null;
  }
}

async function loadStars() {
  const res = await fetch(STARS_URL);
  if (!res.ok) throw new Error(`stars: HTTP ${res.status}`);
  return decodeStars(await res.arrayBuffer());
}

/** Moon map is optional: on failure the Moon is drawn as a uniform-albedo sphere. */
async function loadMoon(): Promise<Texture | null> {
  try {
    const tex = await new TextureLoader().loadAsync(MOON_URL);
    tex.colorSpace = SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  } catch (err) {
    console.info("[sky] moon texture unavailable", err);
    return null;
  }
}

export interface LayerSources {
  satellites: SatelliteSource;
  comets: Promise<CometsResponse | null>;
}

/** Build all background-mode layers. Order = draw order (back → front). */
export async function createLayers(r: SkyRenderer, src: LayerSources): Promise<Layer[]> {
  // Moon/Milky Way maps, satellites and showers stream in after boot; only stars are awaited.
  const moonMap = loadMoon();
  const stars = await loadStars();
  return [
    createAtmosphere(),
    createMilkyWay(),
    createStars(stars, createBlackbodyTexture()),
    createSolarSystem(moonMap),
    createComets(src.comets),
    createSatellites(src.satellites),
    createMeteors(loadShowers()),
    createHorizon(),
  ];
}
