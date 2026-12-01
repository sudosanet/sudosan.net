import { describe, expect, it } from "vitest";
import { dict, negotiateLang } from "../../src/i18n";

describe("negotiateLang", () => {
  it("cookie wins over Accept-Language", () => {
    expect(negotiateLang("en", "ja-JP,ja;q=0.9")).toBe("en");
    expect(negotiateLang("ja", "en-US")).toBe("ja");
  });
  it("ignores invalid cookie values", () => {
    expect(negotiateLang("fr", "ja")).toBe("ja");
  });
  it("ja* → ja, else en", () => {
    expect(negotiateLang(undefined, "ja-JP")).toBe("ja");
    expect(negotiateLang(undefined, "ja")).toBe("ja");
    expect(negotiateLang(undefined, "en-US,en;q=0.9")).toBe("en");
    expect(negotiateLang(undefined, "fr-FR")).toBe("en");
  });
  it("respects q ordering", () => {
    expect(negotiateLang(undefined, "en;q=0.5,ja;q=0.9")).toBe("ja");
    expect(negotiateLang(undefined, "ja;q=0.1,en")).toBe("en");
    expect(negotiateLang(undefined, "ja;q=0,en;q=0.2")).toBe("en");
  });
  it("defaults to en without header", () => {
    expect(negotiateLang(undefined, null)).toBe("en");
    expect(negotiateLang(undefined, "")).toBe("en");
    expect(negotiateLang(undefined, "*")).toBe("en");
  });
});

describe("dictionaries", () => {
  it("have identical keys", () => {
    expect(Object.keys(dict.en).sort()).toEqual(Object.keys(dict.ja).sort());
  });
  it("tagline is the English terminal line in both languages (user decision 2026-12-01)", () => {
    expect(dict.ja.tagline).toBe("Freelance engineer // compute where you are.");
    expect(dict.en.tagline).toBe(dict.ja.tagline);
    // Hero.astro types it with a fixed `--n: 44` (CSP forbids inline styles).
    expect(dict.en.tagline).toHaveLength(44);
  });
  it("meta description keeps the descriptive copy (SPEC §6.1)", () => {
    expect(dict.ja["meta.description"]).toBe(
      "フリーランスのエンジニア。趣味でオンデバイスなものを作っています。",
    );
    expect(dict.en["meta.description"]).toBe(
      "Freelance engineer, building on-device things for fun.",
    );
  });
});
