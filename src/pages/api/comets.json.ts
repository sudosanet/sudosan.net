/** GET /api/comets.json — MPC comet elements from KV (SPEC §8). */

import { env } from "cloudflare:workers";
import type { APIRoute } from "astro";
import { jsonResponse, readComets, unavailableResponse } from "../../lib/feeds/merge.ts";

export const prerender = false;

export const GET: APIRoute = async () => {
  const body = await readComets((k) => env.SKYDATA.get(k));
  return body ? jsonResponse(body, 200, "public, max-age=3600") : unavailableResponse();
};
