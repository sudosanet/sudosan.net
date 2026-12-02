import { expect, test } from "@playwright/test";

test.describe("content without JS", () => {
  test.use({ javaScriptEnabled: false, locale: "ja-JP" });

  test("renders every section", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("h1")).toContainText("sudosan");
    await expect(page.locator(".tagline")).toContainText("compute where you are.");
    await expect(page.getByRole("heading", { name: "01 / ABOUT" })).toBeVisible();
    // Skills are part of About (a sub-heading in the same panel).
    await expect(page.getByRole("heading", { name: "SKILLS", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "02 / WORKS", exact: true })).toBeVisible();
    for (const name of ["RingoMate", "端末格付けチェック", "pic2meas"]) {
      await expect(page.getByRole("link", { name, exact: true })).toBeVisible();
    }
    await expect(page.getByRole("link", { name: "github.com/sudosanet" })).toHaveAttribute(
      "href",
      "https://github.com/sudosanet",
    );
    await expect(page.getByRole("link", { name: /x\.com\/sudosan/ })).toHaveAttribute(
      "href",
      "https://x.com/sudosan",
    );
    await expect(page.locator("[data-utc]")).toHaveText(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
    await expect(page.locator("[data-lst]")).toHaveText(/^\d{2}:\d{2}:\d{2}$/);
    await expect(page.locator("[data-renderer]")).toHaveText("STATIC");
  });

  test("no-JS language toggle works via link", async ({ page }) => {
    await page.goto("/");
    await page.locator("[data-lang-switch]").click();
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.locator(".tagline")).toContainText(
      "Freelance engineer // compute where you are.",
    );
  });
});

test.describe("static renderer fallback", () => {
  test("shows STATIC and fallback image without console errors", async ({ browser }) => {
    const context = await browser.newContext();
    // Simulate a device with neither WebGPU nor WebGL2.
    await context.addInitScript(() => {
      Object.defineProperty(navigator, "gpu", { value: undefined });
      const orig = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (
        this: HTMLCanvasElement,
        type: string,
        ...rest: unknown[]
      ) {
        if (type === "webgl2" || type === "webgl" || type === "webgpu") return null;
        // biome-ignore lint/suspicious/noExplicitAny: test shim
        return (orig as any).call(this, type, ...rest);
      } as typeof orig;
    });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.goto("/");
    // markStatic() runs once the idle boot has found no GPU (the label is STATIC from the start).
    await expect(page.locator("html")).toHaveClass(/\bsky-static\b/, { timeout: 10_000 });
    await expect(page.locator("[data-renderer]")).toHaveText("STATIC");
    const bg = await page.locator("#sky").evaluate((el) => getComputedStyle(el).backgroundImage);
    expect(bg).toContain("sky-fallback.webp");
    expect(errors).toEqual([]);
    await context.close();
  });
});
