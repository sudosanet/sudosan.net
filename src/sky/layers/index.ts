import type { Texture } from "three/webgpu";
import type { CometsResponse } from "../../lib/feeds/types";
import type { ConstellationFile } from "../data/constellations";
import { loadImageTexture } from "../data/image-texture";
import { type DecodedStars, decodeFaintStars, decodeStars } from "../data/stars-format";
import type { MeteorShowersFile } from "../events/types";
import {
  CONST_URL,
  FAINT_GZ_URL,
  FAINT_URL,
  fetchStarBinary,
  MOON_URL,
  SHOWERS_URL,
  STARS_GZ_URL,
  STARS_URL,
  take,
} from "../prefetch";
import { createAtmosphere } from "./atmosphere";
import { createComets } from "./comets";
import { createConstellations } from "./constellations";
import { createDeepSky } from "./deep-sky";
import { createGaia } from "./gaia";
import { createHorizon } from "./horizon";
import { createMeteors } from "./meteors";
import { createMilkyWay } from "./milkyway";
import { createPlanetDiscs } from "./planet-discs";
import { createSatellites, type SatelliteSource, type SatellitesLayer } from "./satellites";
import { createSolarSystem } from "./solarsystem";
import { blackbodyTexture, createFaintStars, createStars } from "./stars";
import type { Layer } from "./types";

async function loadConstellations(): Promise<ConstellationFile | null> {
  try {
    const res = await take(CONST_URL);
    return res.ok ? ((await res.json()) as ConstellationFile) : null;
  } catch {
    return null;
  }
}

async function loadShowers(): Promise<MeteorShowersFile | null> {
  try {
    const res = await take(SHOWERS_URL);
    return res.ok ? ((await res.json()) as MeteorShowersFile) : null;
  } catch {
    return null;
  }
}

/** Optional faint backdrop; skipped entirely when the tier would not draw it. */
async function loadFaintStars(): Promise<DecodedStars | null> {
  try {
    return decodeFaintStars(await fetchStarBinary(FAINT_URL, FAINT_GZ_URL));
  } catch {
    return null;
  }
}

async function loadStars() {
  return decodeStars(await fetchStarBinary(STARS_URL, STARS_GZ_URL));
}

/** Moon map is optional: on failure the Moon is drawn as a uniform-albedo sphere. */
async function loadMoon(): Promise<Texture | null> {
  try {
    const tex = await loadImageTexture(MOON_URL, { flipY: true });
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
  /** Meteor shower table (shared with the events finder; null if unavailable). */
  showers: Promise<MeteorShowersFile | null>;
}

/** Build all layers. */
export async function createLayers(src: LayerSources): Promise<SkyLayers> {
  // Moon/Milky Way maps, satellites and showers stream in after boot; only stars are awaited.
  const moonMap = loadMoon();
  const stars = await loadStars();
  const satellites = createSatellites(src.satellites);
  // Updated before the solar system: its planet points fade as the telescopic discs fade in.
  const discs = createPlanetDiscs();
  const showers = loadShowers();
  return {
    stars,
    satellites,
    showers,
    list: [
      createAtmosphere(),
      createMilkyWay({ hiRes: src.hiRes, maxTextureSize: src.maxTextureSize }),
      createDeepSky(),
      createFaintStars(src.faintStars ? loadFaintStars() : Promise.resolve(null)),
      createConstellations(loadConstellations(), src.labelRoot, src.lang),
      createStars(stars, blackbodyTexture()),
      createGaia(),
      discs,
      createSolarSystem(moonMap, (id) => (id === "Sun" || id === "Moon" ? 1 : discs.pointFade(id))),
      createComets(src.comets),
      satellites,
      createMeteors(showers),
      createHorizon(),
    ],
  };
}
