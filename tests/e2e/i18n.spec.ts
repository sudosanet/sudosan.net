import { expect, test } from "@playwright/test";

test.describe("en", () => {
  test.use({ locale: "en-US" });
  test("Accept-Language en-US → English", async ({ page }) => {
    const res = await page.goto("/");
    expect(res?.headers()["content-language"]).toBe("en");
    expect(res?.headers().vary).toMatch(/Accept-Language/);
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(
      page.getByText("A freelance engineer based in Saitama, Japan.", { exact: false }),
    ).toBeVisible();
  });
});

test.describe("ja", () => {
  test.use({ locale: "ja-JP" });
  test("Accept-Language ja-JP → Japanese, toggle persists", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute("lang", "ja");
    await expect(
      page.getByText("埼玉県在住のフリーランスのエンジニアです。", { exact: false }),
    ).toBeVisible();

    await page.locator("[data-lang-switch]").click();
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute("lang", "en");

    await page.locator("[data-lang-switch]").click();
    await expect(page.locator("html")).toHaveAttribute("lang", "ja");
  });
});
