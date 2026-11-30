import { describe, expect, it } from "vitest";
import { isOldBlogPath } from "../../src/lib/old-urls";

describe("isOldBlogPath", () => {
  it("matches old blog paths", () => {
    for (const p of ["/blog", "/blog/", "/blog/a/b", "/tags/x", "/category/y/", "/rss.xml"]) {
      expect(isOldBlogPath(p)).toBe(true);
    }
  });
  it("does not match site paths", () => {
    for (const p of ["/", "/api/sats.json", "/data/stars.v1.bin", "/blogger", "/_astro/x.js"]) {
      expect(isOldBlogPath(p)).toBe(false);
    }
  });
});
