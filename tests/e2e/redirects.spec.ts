import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

// docs/old-urls.txt is produced by the (user-run) Contentful backup. Fall back to pattern samples.
function oldUrls(): string[] {
  try {
    const lines = readFileSync("docs/old-urls.txt", "utf8")
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith("#"))
      .map((l) => new URL(l, "https://sudosan.net").pathname)
      .filter((p) => p !== "/");
    if (lines.length) return lines.filter((_, i) => i % Math.ceil(lines.length / 20) === 0);
  } catch {}
  return ["/blog", "/blog/some-post", "/blog/2020/01/x/", "/tags/webgpu", "/category/dev/"];
}

for (const path of oldUrls()) {
  test(`301 ${path} → /`, async ({ request }) => {
    const res = await request.get(path, { maxRedirects: 0 });
    expect(res.status()).toBe(301);
    expect(new URL(res.headers().location ?? "", "http://x").pathname).toBe("/");
  });
}
