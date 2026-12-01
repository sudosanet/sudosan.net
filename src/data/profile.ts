// Who sudosan is, in one place: rendered by the page (About, Hero, Links) and by the
// machine-readable outputs (JSON-LD, Markdown for agents, llms.txt, the agent skill).

export const SITE_URL = "https://sudosan.net";
export const NAME = "sudosan";

/** rel="me" profiles. */
export const PROFILE_LINKS = [
  { key: "GITHUB", handle: "sudosanet", url: "https://github.com/sudosanet" },
  { key: "X", handle: "@sudosan", url: "https://x.com/sudosan" },
] as const;

/** Skills grouped by role (About.astro maps each label to its icon). */
export const SKILL_GROUPS = [
  {
    key: "FRONTEND",
    items: [
      "TypeScript",
      "React",
      "Next.js",
      "TanStack",
      "Astro",
      "three.js",
      "WebGPU",
      "WebAssembly",
    ],
  },
  { key: "BACKEND", items: ["C#", "ASP.NET", "Python", "Ruby", "Rails", "Hono", "PostgreSQL"] },
  { key: "NATIVE", items: ["Swift", "SwiftUI", "Metal", "Rust"] },
  { key: "AI · ML", items: ["Core AI", "PyTorch", "ONNX Runtime", "Ollama"] },
  { key: "INFRA", items: ["Cloudflare Workers", "Docker", "Terraform", "GitHub Actions"] },
] as const;

export type SkillLabel = (typeof SKILL_GROUPS)[number]["items"][number];

/** robots.txt Content-Signal and the matching response header (SPEC §14). */
export const CONTENT_SIGNAL = "search=yes, ai-input=yes, ai-train=yes";
