/**
 * Astronomical events contract (SPEC §5.8). Pure data, structured-cloneable (worker ⇄ main).
 */

import type { CometsResponse, SatsResponse } from "../../lib/feeds/types";
import type { Bilingual } from "../astro/summary";
import type { Observer } from "../astro/types";

export type EventKind =
  | "meteor"
  | "lunar-eclipse"
  | "solar-eclipse"
  | "conjunction"
  | "occultation"
  | "sat-pass"
  | "comet";

export interface SkyEvent {
  /** Stable: `${kind}:${subject}:${time to the minute}`. */
  id: string;
  kind: EventKind;
  /** ISO UTC — the moment to jump the sky to (see each finder for the exact definition). */
  time: string;
  /** Optional ISO start (satellite rise, occultation disappearance, eclipse first contact). */
  start?: string;
  /** Optional ISO end (satellite set, occultation reappearance, eclipse last contact). */
  end?: string;
  name: Bilingual;
  /** Compact label for the HUD (the kind is shown as an icon there); falls back to `name`. */
  short?: Bilingual;
  detail?: Bilingual;
  /** Visible from the observer per the SPEC §5.8 rules (documented per finder). */
  visible: boolean;
  /** Where to point the camera at `time` (apparent horizontal, deg; az N→E). May be < 0. */
  alt: number;
  az: number;
  mag?: number;
}

/** One entry of public/data/meteor-showers.json `showers[]`. */
export interface MeteorShower {
  code: string;
  name: Bilingual;
  /** J2000 radiant at the peak, deg. */
  radiant: { ra: number; dec: number };
  /** Radiant drift, deg/day. */
  drift?: { ra: number; dec: number };
  peaks: { year: number; date: string; solarLongitude: number }[];
  zhr: number;
  active: { year: number; start: string; end: string }[];
  /** Geocentric entry velocity, km/s. */
  velocity: number;
  /** Population index. */
  r: number;
}

/** Shape of public/data/meteor-showers.json. */
export interface MeteorShowersFile {
  source?: string;
  generated?: string;
  notes?: string[];
  showers: MeteorShower[];
}

/** Bright star for occultations: J2000 (proper motion already applied to ~the window epoch). */
export interface BrightStar {
  name: Bilingual;
  /** deg */
  ra: number;
  /** deg */
  dec: number;
  mag: number;
}

export interface EventsInput {
  observer: Observer;
  start: Date;
  /** Window length, days (365 in production). */
  days: number;
  meteorShowers: MeteorShowersFile;
  /** mag ≤ 3.5 (see brightStarsFromCatalog). */
  brightStars: BrightStar[];
  /** Only ISS (25544) and CSS/Tianhe (48274) are used; passes for the first 10 days. */
  sats?: SatsResponse | null;
  comets?: CometsResponse | null;
}
