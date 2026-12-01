import { describe, expect, it } from "vitest";
import { CONTENT_SIGNAL, PROFILE_LINKS, SKILL_GROUPS } from "../../src/data/profile";
import {
  buildJsonLd,
  buildLlmsFullTxt,
  buildLlmsTxt,
  buildPageMarkdown,
  buildSkillMd,
  jsonLdScript,
  SKILL_NAME,
  type WorkInfo,
  wantsMarkdown,
} from "../../src/lib/agent-markdown";

const works: WorkInfo[] = [
  {
    id: "OBJ-002",
    order: 2,
    name: { ja: "B", en: "Bee" },
    desc: { ja: "説明B", en: "Desc B" },
    stack: ["x"],
    env: ["Web"],
    url: "https://b.example",
  },
  {
    id: "OBJ-001",
    order: 1,
    name: { ja: "A", en: "Ay" },
    desc: { ja: "説明A </script>", en: "Desc A" },
    stack: ["y"],
    env: ["macOS"],
    url: "https://a.example",
    repo: "https://github.com/x/a",
  },
];

describe("buildPageMarkdown", () => {
  it("has the page sections in the requested language, works in order", () => {
    const en = buildPageMarkdown("en", works);
    expect(en).toMatch(/^---\ntitle: sudosan — Freelance engineer/);
    for (const h of ["# sudosan", "## About", "### Skills", "## Works", "## Links"]) {
      expect(en).toContain(h);
    }
    expect(en.indexOf("### Ay")).toBeLessThan(en.indexOf("### Bee"));
    expect(en).toContain("- Source: https://github.com/x/a");
    for (const l of PROFILE_LINKS) expect(en).toContain(l.url);
    for (const g of SKILL_GROUPS) expect(en).toContain(g.items.join(", "));
    expect(buildPageMarkdown("ja", works)).toContain("### A\n\n説明A");
  });
  it("llms-full has both languages; llms.txt links the full text and the skill", () => {
    const full = buildLlmsFullTxt(works);
    expect(full).toContain("lang: en");
    expect(full).toContain("lang: ja");
    const llms = buildLlmsTxt(works);
    expect(llms).toMatch(/^# sudosan\n\n> /);
    expect(llms).toContain("https://sudosan.net/llms-full.txt");
    expect(llms).toContain(`/.well-known/agent-skills/${SKILL_NAME}/SKILL.md`);
  });
  it("SKILL.md has agentskills.io frontmatter", () => {
    const md = buildSkillMd(works);
    expect(md).toMatch(new RegExp(`^---\\nname: ${SKILL_NAME}\\ndescription: .{1,1024}\\n---\\n`));
    expect(SKILL_NAME).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    expect(md).toContain(CONTENT_SIGNAL);
  });
});

describe("JSON-LD", () => {
  it("describes the person with sameAs and one app per work", () => {
    const ld = buildJsonLd("en", works) as { "@graph": { "@type": string; sameAs?: string[] }[] };
    const types = ld["@graph"].map((n) => n["@type"]);
    expect(types).toEqual([
      "WebSite",
      "ProfilePage",
      "Person",
      "SoftwareApplication",
      "SoftwareApplication",
    ]);
    const person = ld["@graph"].find((n) => n["@type"] === "Person");
    expect(person?.sameAs).toEqual(PROFILE_LINKS.map((l) => l.url));
  });
  it("cannot close the script tag", () => {
    const s = jsonLdScript(buildJsonLd("ja", works));
    expect(s).not.toContain("<");
    expect(JSON.parse(s)).toBeTruthy();
  });
});

describe("wantsMarkdown", () => {
  it.each([
    ["text/markdown", true],
    ["text/markdown, text/html;q=0.9", true],
    ["text/html, text/markdown;q=0.5", false],
    ["text/markdown;q=0", false],
    ["text/html,application/xhtml+xml,*/*;q=0.8", false],
    [null, false],
  ])("%s → %s", (accept, expected) => {
    expect(wantsMarkdown(accept)).toBe(expected);
  });
});
