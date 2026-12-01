import type { Texture } from "three/webgpu";
import { SRGBColorSpace, TextureLoader } from "three/webgpu";
import type { ConstellationFile } from "../data/constellations";
import type { CometsResponse } from "../data/feeds";
import { type DecodedStars, decodeFaintStars, decodeStars } from "../data/stars-format";
import { createAtmosphere } from "./atmosphere";
import { createComets } from "./comets";
import { createConstellations } from "./constellations";
import { createGaia } from "./gaia";
import { createHorizon } from "./horizon";
import { createMeteors, type MeteorShowerFile } from "./meteors";
import { createMilkyWay } from "./milkyway";
import { createSatellites, type SatelliteSource, type SatellitesLayer } from "./satellites";
import { createSolarSystem } from "./solarsystem";
import { createBlackbodyTexture, createFaintStars, createStars } from "./stars";
import type { Layer } from "./types";

const STARS_URL = "/data/stars.v1.bin";
const MOON_URL = "/data/moon.v1.webp";
const SHOWERS_URL = "/data/meteor-showers.json";
const CONST_URL = "/data/constellations.v1.json";

async function loadConstellations(): Promise<ConstellationFile | null> {
  try {
    const res = await fetch(CONST_URL);
    return res.ok ? ((await res.json()) as ConstellationFile) : null;
  } catch {
    return null;
  }
}

async function loadShowers(): Promise<MeteorShowerFile | null> {
  try {
    const res = await fetch(SHOWERS_URL);
    return res.ok ? ((await res.json()) as MeteorShowerFile) : null;
  } catch {
    return null;
  }
}

const FAINT_URL = "/data/stars-faint.v1.bin";

/** Optional faint backdrop; skipped entirely when the tier would not draw it. */
async function loadFaintStars(): Promise<DecodedStars | null> {
  try {
    const res = await fetch(FAINT_URL);
    return res.ok ? decodeFaintStars(await res.arrayBuffer()) : null;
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
  /** Desktop `high` tier: full-resolution Milky Way from the start. */
  hiRes: boolean;
  /** GPU limit for 2D textures (8192 Milky Way needs ≥ 8192). */
  maxTextureSize: number;
  /** Tier draws stars fainter than 6.5 (photographic backdrop). */
  faintStars: boolean;
  satellites: SatelliteSource;
  comets: Promise<CometsResponse | null>;
  /** DOM overlay for constellation names (#sky-tags) and the page language. */
  labelRoot: HTMLElement | null;
  lang: "ja" | "en";
}

export interface SkyLayers {
  /** Draw order (back → front). */
  list: Layer[];
  stars: DecodedStars;
  satellites: SatellitesLayer;
}

/** Build all layers. */
export async function createLayers(src: LayerSources): Promise<SkyLayers> {
  // Moon/Milky Way maps, satellites and showers stream in after boot; only stars are awaited.
  const moonMap = loadMoon();
  const stars = await loadStars();
  const satellites = createSatellites(src.satellites);
  return {
    stars,
    satellites,
    list: [
      createAtmosphere(),
      createMilkyWay({ hiRes: src.hiRes, maxTextureSize: src.maxTextureSize }),
      createFaintStars(src.faintStars ? loadFaintStars() : Promise.resolve(null)),
      createConstellations(loadConstellations(), src.labelRoot, src.lang),
      createStars(stars, createBlackbodyTexture()),
      createGaia(),
      createSolarSystem(moonMap),
      createComets(src.comets),
      satellites,
      createMeteors(loadShowers()),
      createHorizon(),
    ],
  };
}
