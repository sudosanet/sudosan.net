// Machine-readable views of the page (SPEC §14): Markdown for `Accept: text/markdown`, llms.txt,
// llms-full.txt, the agent skill and JSON-LD. Pure functions over the same data the page renders
// (src/data/profile.ts, i18n, the works collection) so the HTML and these never drift.
import { CONTENT_SIGNAL, NAME, PROFILE_LINKS, SITE_URL, SKILL_GROUPS } from "../data/profile";
import { type Lang, t } from "../i18n";

export interface WorkInfo {
  id: string;
  order: number;
  name: { ja: string; en: string };
  desc: { ja: string; en: string };
  stack: readonly string[];
  env: readonly string[];
  url: string;
  repo?: string;
  published?: Date;
}

const byOrder = (works: readonly WorkInfo[]) => [...works].sort((a, b) => a.order - b.order);

function worksSection(lang: Lang, works: readonly WorkInfo[]): string {
  return byOrder(works)
    .map((w) => {
      const lines = [
        `### ${w.name[lang]}`,
        "",
        w.desc[lang],
        "",
        `- URL: ${w.url}`,
        ...(w.repo ? [`- Source: ${w.repo}`] : []),
        `- Stack: ${w.stack.join(", ")}`,
        `- Runs on: ${w.env.join(", ")}`,
      ];
      return lines.join("\n");
    })
    .join("\n\n");
}

/** The whole page `/` as Markdown, in one language. */
export function buildPageMarkdown(lang: Lang, works: readonly WorkInfo[]): string {
  const skills = SKILL_GROUPS.map((g) => `- ${g.key}: ${g.items.join(", ")}`).join("\n");
  const links = PROFILE_LINKS.map((l) => `- ${l.key}: [${l.handle}](${l.url})`).join("\n");
  return `---
title: ${t(lang, "meta.title")}
description: ${t(lang, "meta.description")}
url: ${SITE_URL}/
lang: ${lang}
---

# ${NAME}

${t(lang, "tagline")}

## About

${t(lang, "about.body")}

- Location: ${t(lang, "about.locFull")}
- Role: ${t(lang, "about.role")}

### Skills

${skills}

## Works

${worksSection(lang, works)}

## Links

${links}
`;
}

/** /llms.txt (llmstxt.org): title, summary, then link lists. */
export function buildLlmsTxt(works: readonly WorkInfo[]): string {
  const workLinks = byOrder(works)
    .map((w) => `- [${w.name.en}](${w.url}): ${w.desc.en}`)
    .join("\n");
  const profiles = PROFILE_LINKS.map((l) => `- [${l.key} (${l.handle})](${l.url})`).join("\n");
  return `# ${NAME}

> ${t("en", "meta.description")}

The site is a single page with a live, real-time sky behind it. The page content is available as Markdown by requesting ${SITE_URL}/ with \`Accept: text/markdown\` (English or Japanese, by \`Accept-Language\`).

## Site

- [Full text (English and Japanese)](${SITE_URL}/llms-full.txt): everything on the page as Markdown
- [Agent skill](${SITE_URL}/.well-known/agent-skills/sudosan-profile/SKILL.md): who sudosan is and how to get in touch

## Works

${workLinks}

## Profiles

${profiles}
`;
}

/** /llms-full.txt: the page in English, then in Japanese. */
export function buildLlmsFullTxt(works: readonly WorkInfo[]): string {
  return `${buildPageMarkdown("en", works)}\n---\n\n${buildPageMarkdown("ja", works)}`;
}

export const SKILL_NAME = "sudosan-profile";
export const SKILL_DESCRIPTION =
  "Facts about sudosan, a freelance engineer in Saitama, Japan: skills, published works, and how to get in touch. Use when asked who sudosan is, what they build, or whether they can help with a project.";

/** /.well-known/agent-skills/sudosan-profile/SKILL.md (agentskills.io format). */
export function buildSkillMd(works: readonly WorkInfo[]): string {
  const workLines = byOrder(works)
    .map((w) => `- **${w.name.en}** (${w.url}): ${w.desc.en}`)
    .join("\n");
  const skills = SKILL_GROUPS.map((g) => `- ${g.key}: ${g.items.join(", ")}`).join("\n");
  const contact = PROFILE_LINKS.map((l) => `- ${l.key}: ${l.url}`).join("\n");
  return `---
name: ${SKILL_NAME}
description: ${SKILL_DESCRIPTION}
---

# sudosan

${t("en", "about.body")}

## Skills

${skills}

## Works

${workLines}

## Contact

The best way to reach sudosan is a direct message on X (DMs open).

${contact}

## Reading more

- ${SITE_URL}/ with \`Accept: text/markdown\` returns the page as Markdown (\`Accept-Language: ja\` for Japanese).
- ${SITE_URL}/llms.txt and ${SITE_URL}/llms-full.txt summarise the site.
- Content signals: ${CONTENT_SIGNAL}.
`;
}

/** True when the client asks for Markdown (e.g. `Accept: text/markdown`), not HTML first. */
export function wantsMarkdown(accept: string | null): boolean {
  if (!accept) return false;
  const types = accept.split(",").map((p) => {
    const [type = "", ...params] = p.trim().toLowerCase().split(";");
    const q = params.map((x) => x.trim()).find((x) => x.startsWith("q="));
    return { type: type.trim(), q: q ? Number.parseFloat(q.slice(2)) : 1 };
  });
  const md = types.find((x) => x.type === "text/markdown");
  if (!md || !(md.q > 0)) return false;
  const html = types.find((x) => x.type === "text/html");
  return !html || md.q >= html.q;
}

/** Rough token count for `x-markdown-tokens` (about 4 characters per token). */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

/** JSON-LD @graph for the page head. */
export function buildJsonLd(lang: Lang, works: readonly WorkInfo[]): object {
  const personId = `${SITE_URL}/#person`;
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebSite",
        "@id": `${SITE_URL}/#website`,
        url: `${SITE_URL}/`,
        name: NAME,
        inLanguage: ["ja", "en"],
        publisher: { "@id": personId },
      },
      {
        "@type": "ProfilePage",
        "@id": `${SITE_URL}/#profile`,
        url: `${SITE_URL}/`,
        name: t(lang, "meta.title"),
        description: t(lang, "meta.description"),
        inLanguage: lang,
        isPartOf: { "@id": `${SITE_URL}/#website` },
        mainEntity: { "@id": personId },
      },
      {
        "@type": "Person",
        "@id": personId,
        name: NAME,
        alternateName: PROFILE_LINKS.map((l) => l.handle),
        url: `${SITE_URL}/`,
        image: `${SITE_URL}/icon.png`,
        jobTitle: "Freelance engineer",
        description: t(lang, "about.body"),
        homeLocation: { "@type": "Place", name: t("en", "about.locFull") },
        knowsAbout: SKILL_GROUPS.flatMap((g) => g.items),
        sameAs: PROFILE_LINKS.map((l) => l.url),
      },
      ...byOrder(works).map((w) => ({
        "@type": "SoftwareApplication",
        "@id": `${SITE_URL}/#${w.id.toLowerCase()}`,
        name: w.name[lang],
        description: w.desc[lang],
        url: w.url,
        operatingSystem: w.env.join(", "),
        applicationCategory: "UtilitiesApplication",
        author: { "@id": personId },
        ...(w.repo ? { codeRepository: w.repo } : {}),
        ...(w.published ? { datePublished: w.published.toISOString().slice(0, 10) } : {}),
      })),
    ],
  };
}

/** JSON for an inline <script type="application/ld+json">: no `<` so it cannot close the tag. */
export function jsonLdScript(data: object): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}
