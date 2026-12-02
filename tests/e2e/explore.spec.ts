import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";

// Explore mode needs a live renderer: force WebGL2 through SwiftShader (works headless on CI).
test.use({
  locale: "en-US",
  launchOptions: { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] },
});
test.describe.configure({ timeout: 60_000 });

/** Fixed sky time/observer so runs are deterministic; WebGPU hidden to pin the WebGL2 path. */
const SKY_URL = "/?skytime=2027-01-25T12:00:00Z&obs=35.86,139.65";

async function open(page: Page, hash = "") {
  await page.addInitScript(() => {
    // biome-ignore lint/suspicious/noExplicitAny: test shim
    delete (Navigator.prototype as any).gpu;
  });
  await page.goto(SKY_URL + hash);
}

const exploreBtn = (page: Page) => page.locator("[data-explore]");
const region = (page: Page) => page.locator("#explore");

test("enter via button, Esc exits and focus returns to the button", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await open(page);
  await expect(page.locator("[data-renderer]")).toHaveText("WebGL2", { timeout: 30_000 });
  await expect(exploreBtn(page)).toBeVisible();
  await exploreBtn(page).click();
  await expect(region(page)).toBeVisible();
  await expect(page).toHaveURL(/#sky$/);
  await expect(page.locator("#main")).toHaveJSProperty("inert", true);
  await expect(page.getByRole("button", { name: "EXIT" })).toBeFocused();
  // Keyboard controls are real: zoom changes the FOV readout.
  const fov0 = await page.locator("[data-explore-fov]").textContent();
  await page.keyboard.press("+");
  await expect(page.locator("[data-explore-fov]")).not.toHaveText(fov0 ?? "", { timeout: 5_000 });
  await page.keyboard.press("Escape");
  await expect(region(page)).toBeHidden();
  await expect(page).not.toHaveURL(/#sky/);
  await expect(page.locator("#main")).toHaveJSProperty("inert", false);
  await expect(exploreBtn(page)).toBeFocused();
  expect(errors).toEqual([]);
});

test("enter via #sky, EXIT button exits", async ({ page }) => {
  await open(page, "#sky");
  await expect(region(page)).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "EXIT" }).click();
  await expect(region(page)).toBeHidden();
  await expect(page).not.toHaveURL(/#sky/);
});

test("browser back exits explore mode", async ({ page }) => {
  await open(page);
  await expect(exploreBtn(page)).toBeVisible({ timeout: 30_000 });
  await exploreBtn(page).click();
  await expect(region(page)).toBeVisible();
  await page.goBack();
  await expect(region(page)).toBeHidden();
});

test("time slider scrubs the sim clock and LIVE returns", async ({ page }) => {
  await open(page, "#sky");
  await expect(region(page)).toBeVisible({ timeout: 30_000 });
  const slider = page.locator("[data-explore-time]");
  await slider.fill("6");
  await expect(page.locator("[data-utc]")).toContainText("2027-01-25 18:0");
  await page.locator("[data-explore-live]").click();
  await expect(page.locator("[data-utc]")).not.toContainText("2027-01-25");
});

test("footer event opens explore mode at the event with its label", async ({ page }) => {
  await open(page);
  const ev = page.locator(".hud [data-next-event] > .ev-btn");
  await expect(ev).toBeVisible({ timeout: 45_000 });
  await ev.click();
  await expect(region(page)).toBeVisible();
  await expect(page.locator(".xl-target")).toBeVisible({ timeout: 10_000 });
  await page.keyboard.press("Escape");
  await expect(ev).toBeFocused();
});

test("Gaia HiPS tiles load only when zoomed below 20° FOV", async ({ page }) => {
  const tile = readFileSync(
    new URL("../fixtures/gaia/Norder2-Npix130.tsv", import.meta.url),
    "utf8",
  );
  const requested: string[] = [];
  // The CDS service is external: serve a real (fixture) tile for every request.
  await page.route(/hipscat\.cds\.unistra\.fr/, (route) => {
    requested.push(route.request().url());
    return route.fulfill({
      status: 200,
      contentType: "text/tab-separated-values",
      headers: { "Access-Control-Allow-Origin": "*" },
      body: tile,
    });
  });
  await open(page, "#sky");
  await expect(region(page)).toBeVisible({ timeout: 30_000 });
  // Let the engine run ~60 frames at the wide default FOV: Gaia must not request tiles there.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        let n = 0;
        const f = () => (++n >= 60 ? resolve() : requestAnimationFrame(f));
        requestAnimationFrame(f);
      }),
  );
  expect(requested).toEqual([]);
  for (let i = 0; i < 6; i++) await page.keyboard.press("+");
  await expect(page.locator("[data-explore-fov]")).toHaveText(/^1?\d(\.\d)?°$/, {
    timeout: 10_000,
  });
  await expect.poll(() => requested.length, { timeout: 15_000 }).toBeGreaterThan(0);
  expect(requested.every((u) => /\/Norder\d+\/Dir\d+\/Npix\d+\.tsv$/.test(u))).toBe(true);
});
