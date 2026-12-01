/** GET /api/sats.json?groups=stations,visual,… — CelesTrak OMM records from KV (SPEC §8). */

import { env } from "cloudflare:workers";
import type { APIRoute } from "astro";
import {
  jsonResponse,
  KV_CACHE_TTL_S,
  parseGroupsParam,
  readSatsBundle,
  SATS_CACHE_CONTROL,
  unavailableResponse,
} from "../../lib/feeds/merge.ts";

export const prerender = false;

// The body is a plain concatenation of the stored per-group records (SatsBundle): no JSON
// parse/stringify of the multi-MB Starlink payload on the Worker. Clients merge and dedupe.
export const GET: APIRoute = async ({ url }) => {
  const groups = parseGroupsParam(url.searchParams.get("groups"));
  if (!groups) return jsonResponse(JSON.stringify({ error: "bad groups" }), 400, "no-store");
  const body = await readSatsBundle(
    (k) => env.SKYDATA.get(k, { cacheTtl: KV_CACHE_TTL_S }),
    groups,
  );
  return body ? jsonResponse(body, 200, SATS_CACHE_CONTROL) : unavailableResponse();
};
