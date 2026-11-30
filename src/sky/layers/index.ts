import type { Texture } from "three/webgpu";
import { SRGBColorSpace, TextureLoader } from "three/webgpu";
import { decodeStars } from "../data/stars-format";
import type { SkyRenderer } from "../renderer";
import { createAtmosphere } from "./atmosphere";
import { createHorizon } from "./horizon";
import { createMilkyWay } from "./milkyway";
import { createSolarSystem } from "./solarsystem";
import { createBlackbodyTexture, createStars } from "./stars";
import type { Layer } from "./types";

const STARS_URL = "/data/stars.v1.bin";
const MOON_URL = "/data/moon.v1.webp";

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

/** Build all background-mode layers. Order = draw order (back → front). */
export async function createLayers(r: SkyRenderer): Promise<Layer[]> {
  // Moon and Milky Way maps stream in after boot; only the star catalogue is awaited.
  const moonMap = loadMoon();
  const stars = await loadStars();
  return [
    createAtmosphere(),
    createMilkyWay(r.renderer),
    createStars(stars, createBlackbodyTexture()),
    createSolarSystem(moonMap),
    createHorizon(),
  ];
}
