import type { APIRoute } from "astro";
import { buildLlmsFullTxt } from "../lib/agent-markdown";
import { loadWorks } from "../lib/works";

export const prerender = true;

export const GET: APIRoute = async () =>
  new Response(buildLlmsFullTxt(await loadWorks()), {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
