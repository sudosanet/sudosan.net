import { createHash } from "node:crypto";
import { expect, test } from "@playwright/test";

// SPEC §14: SEO & agent readiness, against the built worker (static files + middleware).

test("robots.txt: content signals, AI groups, sitemap", async ({ request }) => {
  const res = await request.get("/robots.txt");
  expect(res.status()).toBe(200);
  expect(res.headers()["content-type"]).toContain("text/plain");
  const body = await res.text();
  expect(body).toContain("Content-Signal: search=yes, ai-input=yes, ai-train=yes");
  for (const ua of ["*", "GPTBot", "ClaudeBot", "OAI-SearchBot", "Claude-SearchBot"]) {
    expect(body).toContain(`User-agent: ${ua}\n`);
  }
  expect(body).toContain("Sitemap: https://sudosan.net/sitemap.xml");
});

test("sitemap.xml lists /", async ({ request }) => {
  const res = await request.get("/sitemap.xml", { maxRedirects: 0 });
  expect(res.status()).toBe(200);
  expect(res.headers()["content-type"]).toContain("xml");
  expect(await res.text()).toContain("<loc>https://sudosan.net/</loc>");
});

test("llms.txt and llms-full.txt", async ({ request }) => {
  const llms = await request.get("/llms.txt");
  expect(llms.status()).toBe(200);
  expect(llms.headers()["content-type"]).toContain("text/plain");
  expect(await llms.text()).toMatch(/^# sudosan\n\n> /);
  const full = await request.get("/llms-full.txt");
  expect(await full.text()).toContain("## Works");
});

test("Accept: text/markdown on / returns the page as Markdown", async ({ request }) => {
  const res = await request.get("/", {
    headers: { Accept: "text/markdown", "Accept-Language": "ja" },
  });
  expect(res.status()).toBe(200);
  const h = res.headers();
  expect(h["content-type"]).toContain("text/markdown");
  expect(Number(h["x-markdown-tokens"])).toBeGreaterThan(0);
  expect(h.vary).toContain("Accept");
  expect(h["content-language"]).toBe("ja");
  const body = await res.text();
  expect(body).toContain("# sudosan");
  expect(body).toContain("## Works");
  expect(body).toContain("lang: ja");
});

test("HTML / has Link headers, meta and JSON-LD", async ({ page, request }) => {
  const res = await request.get("/", { headers: { "Accept-Language": "en" } });
  expect(res.headers()["content-type"]).toContain("text/html");
  const link = res.headers().link ?? "";
  expect(link).toContain('</llms.txt>; rel="describedby"');
  expect(link).toContain("</.well-known/agent-skills/index.json>");
  expect(link).toContain('rel="sitemap"');

  await page.goto("/");
  await expect(page).toHaveTitle(/^sudosan — /);
  await expect(page.locator('meta[property="og:locale"]')).toHaveCount(1);
  await expect(page.locator('meta[property="og:image:alt"]')).toHaveCount(1);
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveCount(1);
  await expect(page.locator('link[rel="alternate"][hreflang]')).toHaveCount(0); // SPEC §6.3
  const raw = await page.locator('script[type="application/ld+json"]').textContent();
  const ld = JSON.parse(raw ?? "{}") as { "@graph": { "@type": string; sameAs?: string[] }[] };
  const person = ld["@graph"].find((n) => n["@type"] === "Person");
  expect(person?.sameAs).toContain("https://github.com/sudosanet");
  expect(ld["@graph"].filter((n) => n["@type"] === "SoftwareApplication").length).toBeGreaterThan(
    0,
  );
});

test("agent skills index: digest matches SKILL.md", async ({ request }) => {
  const res = await request.get("/.well-known/agent-skills/index.json");
  expect(res.status()).toBe(200);
  expect(res.headers()["content-type"]).toContain("application/json");
  expect(res.headers()["access-control-allow-origin"]).toBe("*");
  const index = (await res.json()) as {
    $schema: string;
    skills: { name: string; type: string; url: string; digest: string }[];
  };
  expect(index.$schema).toBe("https://schemas.agentskills.io/discovery/0.2.0/schema.json");
  const [skill] = index.skills;
  expect(skill?.type).toBe("skill-md");
  const md = await request.get(skill?.url ?? "");
  expect(md.status()).toBe(200);
  const hex = createHash("sha256")
    .update(await md.body())
    .digest("hex");
  expect(skill?.digest).toBe(`sha256:${hex}`);
});

test("unknown paths are a real 404, noindex", async ({ page }) => {
  const res = await page.goto("/no-such-page-xyz");
  expect(res?.status()).toBe(404);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex");
  await expect(page.locator('script[type="application/ld+json"]')).toHaveCount(0);
});

test("old sitemap-index.xml still redirects", async ({ request }) => {
  const res = await request.get("/sitemap-index.xml", { maxRedirects: 0 });
  expect(res.status()).toBe(301);
});
