import type { APIRoute } from "astro";
import { buildSkillMd } from "../../../../lib/agent-markdown";
import { loadWorks } from "../../../../lib/works";

export const prerender = true;

export const GET: APIRoute = async () =>
  new Response(buildSkillMd(await loadWorks()), {
    headers: { "Content-Type": "text/markdown; charset=utf-8" },
  });
