import type { APIRoute } from "astro";
import { buildSkillMd, SKILL_DESCRIPTION, SKILL_NAME } from "../../../lib/agent-markdown";
import { loadWorks } from "../../../lib/works";

export const prerender = true;

// Agent Skills Discovery v0.2.0. The digest is over the exact bytes SKILL.md.ts serves.
export const GET: APIRoute = async () => {
  const bytes = new TextEncoder().encode(buildSkillMd(await loadWorks()));
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const hex = Array.from(hash, (b) => b.toString(16).padStart(2, "0")).join("");
  const index = {
    $schema: "https://schemas.agentskills.io/discovery/0.2.0/schema.json",
    skills: [
      {
        name: SKILL_NAME,
        type: "skill-md",
        description: SKILL_DESCRIPTION,
        url: `/.well-known/agent-skills/${SKILL_NAME}/SKILL.md`,
        digest: `sha256:${hex}`,
      },
    ],
  };
  return new Response(`${JSON.stringify(index, null, 2)}\n`, {
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
};
