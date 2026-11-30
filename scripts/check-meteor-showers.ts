/**
 * pnpm data:check — CI guard for the hand-maintained public/data/meteor-showers.json (SPEC §8).
 * Exits non-zero when the file is malformed or has no shower peak later than today + 180 days
 * (i.e. it is time to transcribe next year's IMO Meteor Shower Calendar).
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ROOT } from "./lib/cache.ts";

const HORIZON_DAYS = 180;

interface Shower {
  code: string;
  peaks: { year: number; date: string; solarLongitude: number }[];
}

const file = join(ROOT, "public", "data", "meteor-showers.json");
const doc = JSON.parse(await readFile(file, "utf8")) as { showers?: Shower[] };
const showers = doc.showers ?? [];
const problems: string[] = [];
if (showers.length === 0) problems.push("no showers");

const now = process.env.CHECK_DATE ? Date.parse(process.env.CHECK_DATE) : Date.now();
const horizon = now + HORIZON_DAYS * 86_400_000;
let latest = Number.NEGATIVE_INFINITY;
for (const s of showers) {
  for (const p of s.peaks ?? []) {
    const t = Date.parse(p.date);
    if (Number.isNaN(t)) problems.push(`${s.code}: bad peak date ${p.date}`);
    else latest = Math.max(latest, t);
  }
}
if (!(latest > horizon)) {
  problems.push(
    `no peak after ${new Date(horizon).toISOString().slice(0, 10)} (today+${HORIZON_DAYS}d); ` +
      `latest is ${Number.isFinite(latest) ? new Date(latest).toISOString() : "none"} — ` +
      "add next year's IMO calendar",
  );
}

if (problems.length) {
  for (const p of problems) console.error(`meteor-showers.json: ${p}`);
  process.exit(1);
}
console.log(
  `meteor-showers.json OK: ${showers.length} showers, latest peak ${new Date(latest).toISOString()}`,
);
