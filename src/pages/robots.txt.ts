import type { APIRoute } from "astro";
import { CONTENT_SIGNAL, SITE_URL } from "../data/profile";

export const prerender = true;

// SPEC §14: everything allowed for search, AI answers and training; /api/ is sky data, not content.
const AI_SEARCH = ["OAI-SearchBot", "Claude-SearchBot", "PerplexityBot"];
const AI_TRAINING = [
  "GPTBot",
  "ClaudeBot",
  "Google-Extended",
  "Applebot-Extended",
  "CCBot",
  "Amazonbot",
];
const AI_USER = ["ChatGPT-User", "Claude-User", "Perplexity-User"];

const group = (agents: string[]) =>
  `${agents.map((a) => `User-agent: ${a}`).join("\n")}\nContent-Signal: ${CONTENT_SIGNAL}\nAllow: /\nDisallow: /api/\n`;

export const GET: APIRoute = () =>
  new Response(
    `# sudosan.net — content signals: https://contentsignals.org/
${group(["*"])}
# AI search crawlers
${group(AI_SEARCH)}
# AI training crawlers
${group(AI_TRAINING)}
# User-triggered fetchers
${group(AI_USER)}
Sitemap: ${SITE_URL}/sitemap.xml
`,
    { headers: { "Content-Type": "text/plain; charset=utf-8" } },
  );
