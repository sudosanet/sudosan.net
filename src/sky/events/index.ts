/**
 * Astronomical events finder (SPEC §5.8). Pure and synchronous; runs in
 * workers/events.worker.ts. Each finder documents its own inclusion/visibility heuristic.
 */
import { findComets } from "./comets";
import { findConjunctions } from "./conjunctions";
import { findLunarEclipses, findSolarEclipses } from "./eclipses";
import { buildEphemeris } from "./ephem";
import { DAY_MS } from "./geom";
import { findMeteorShowers } from "./meteors";
import { findOccultations } from "./occultations";
import { findSatPasses } from "./passes";
import type { EventsInput, SkyEvent } from "./types";

export type {
  BrightStar,
  EventKind,
  EventsInput,
  MeteorShower,
  MeteorShowersFile,
  SkyEvent,
} from "./types";

export function findEvents(input: EventsInput): SkyEvent[] {
  const { observer } = input;
  const startMs = input.start.getTime();
  const endMs = startMs + input.days * DAY_MS;
  const eph = buildEphemeris(startMs, input.days);

  const occultations = findOccultations(eph, observer, input.brightStars, startMs, endMs);
  // A Moon–planet approach that is an occultation here is reported once, as the occultation.
  const conjunctions = findConjunctions(eph, observer, startMs, endMs).filter((c) => {
    const [, pair] = c.id.split(":");
    if (!pair.startsWith("Moon-")) return true;
    const planet = pair.slice(5);
    const t = Date.parse(c.time);
    return !occultations.some(
      (o) => o.id.split(":")[1] === planet && Math.abs(Date.parse(o.time) - t) < DAY_MS,
    );
  });

  const events = [
    ...findMeteorShowers(input.meteorShowers, observer, startMs, endMs),
    ...findLunarEclipses(observer, startMs, endMs),
    ...findSolarEclipses(observer, startMs, endMs),
    ...conjunctions,
    ...occultations,
    ...(input.sats ? findSatPasses(input.sats, observer, startMs, endMs) : []),
    ...(input.comets ? findComets(input.comets, observer, startMs, endMs) : []),
  ];
  return events.sort((a, b) => Date.parse(a.time) - Date.parse(b.time) || a.id.localeCompare(b.id));
}
