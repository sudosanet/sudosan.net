/** GET /api/comets.json — MPC comet elements from KV (SPEC §8). */

import { env } from "cloudflare:workers";
import type { APIRoute } from "astro";
import {
  COMETS_CACHE_CONTROL,
  jsonResponse,
  KV_CACHE_TTL_S,
  readComets,
  unavailableResponse,
} from "../../lib/feeds/merge.ts";

export const prerender = false;

export const GET: APIRoute = async () => {
  const body = await readComets((k) => env.SKYDATA.get(k, { cacheTtl: KV_CACHE_TTL_S }));
  return body ? jsonResponse(body, 200, COMETS_CACHE_CONTROL) : unavailableResponse();
};
