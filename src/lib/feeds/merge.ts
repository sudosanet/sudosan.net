/**
 * KV record helpers shared by the cron refresh (refresh.ts) and the site API routes. Pure: no
 * I/O beyond the injected KV getter.
 */
import { type CometsResponse, SAT_GROUPS, type SatGroup } from "./types.ts";

export const satKey = (group: SatGroup) => `sats:${group}`;
export const COMETS_KEY = "comets";

/** KV metadata written alongside each value (lets the cron read fetchedAt cheaply). */
export interface FeedMeta {
  fetchedAt: string;
  count: number;
}

/** True if `fetchedAt` is younger than `minAgeMs` (→ skip re-fetch). */
export function isFresh(fetchedAt: string | undefined, now: number, minAgeMs: number): boolean {
  if (!fetchedAt) return false;
  const t = Date.parse(fetchedAt);
  return Number.isFinite(t) && now - t < minAgeMs;
}

/** `?groups=a,b` → validated list in SAT_GROUPS order; default all; null if any is unknown. */
export function parseGroupsParam(param: string | null): SatGroup[] | null {
  if (param === null || param.trim() === "") return [...SAT_GROUPS];
  const wanted = new Set(
    param
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  );
  for (const g of wanted) if (!(SAT_GROUPS as readonly string[]).includes(g)) return null;
  return SAT_GROUPS.filter((g) => wanted.has(g));
}

/**
 * Cheap shape check of a stored `sats:{group}` text without parsing it: every writer
 * (cron refresh, seed script) serialises the record with `group` first and `omm` last.
 */
export function looksLikeSatRecord(text: string | null, group: SatGroup): text is string {
  return (
    typeof text === "string" &&
    text.startsWith(`{"group":"${group}","fetchedAt":"`) &&
    text.includes(`"omm":[`) &&
    text.endsWith("]}")
  );
}

export type KvGetText = (key: string) => Promise<string | null>;

function parseJson(text: string | null): unknown {
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * Read `sats:{group}` in parallel and concatenate into a SatsBundle JSON text — string
 * operations only, no JSON.parse (CPU budget). null when no group has data.
 */
export async function readSatsBundle(get: KvGetText, groups: SatGroup[]): Promise<string | null> {
  const texts = await Promise.all(groups.map(async (g) => [g, await get(satKey(g))] as const));
  const ok = texts.filter(([g, t]) => looksLikeSatRecord(t, g)).map(([, t]) => t as string);
  return ok.length > 0 ? `{"records":[${ok.join(",")}]}` : null;
}

/** Read KV `comets`; null when missing/corrupt. Returned as stored text (no re-encode). */
export async function readComets(get: KvGetText): Promise<string | null> {
  const text = await get(COMETS_KEY);
  const v = parseJson(text) as Partial<CometsResponse> | null;
  return v && typeof v.fetchedAt === "string" && Array.isArray(v.comets) ? text : null;
}

export const SATS_CACHE_CONTROL = "public, max-age=3600";
export const COMETS_CACHE_CONTROL = "public, max-age=3600";
/** KV edge-cache TTL for the API reads (s): feeds change at most every 2 h. */
export const KV_CACHE_TTL_S = 3600;

export function jsonResponse(body: string, status: number, cacheControl: string): Response {
  return new Response(body, {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": cacheControl },
  });
}

export const unavailableResponse = () =>
  jsonResponse(JSON.stringify({ error: "unavailable" }), 503, "no-store");
