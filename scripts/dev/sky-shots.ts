/**
 * Local-only visual check of the sky engine (not part of `pnpm test` / `pnpm e2e`).
 *
 *   pnpm build
 *   node_modules/.bin/wrangler dev -c dist/server/wrangler.json --port 4339 --ip 127.0.0.1 \
 *     --show-interactive-dev-session=false &
 *   node scripts/dev/sky-shots.ts --out <dir> [--backend webgpu|webgl2|both] [--sky-only]
 *          [--scene name=ISO ...] [--base http://127.0.0.1:4339]
 *
 * Uses the dev hook in src/sky/index.ts (`?skytime=<ISO>&obs=lat,lon&skytier=…&skydebug`).
 * Prints console errors/warnings, the backend label, renderer.info and rAF frame times.
 */
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import { cliArgs } from "../lib/util.ts";

const a = cliArgs({
  base: { type: "string", default: "http://127.0.0.1:4339" },
  out: { type: "string", default: "test-results/sky-shots" },
  backend: { type: "string", default: "both" },
  "sky-only": { type: "boolean", default: false },
  obs: { type: "string", default: "35.86,139.65" },
  w: { type: "string", default: "1440" },
  h: { type: "string", default: "900" },
  /** az,alt,fovDeg */
  look: { type: "string" },
  tier: { type: "string" },
  wait: { type: "string", default: "6000" },
  /** name=ISO, repeatable */
  scene: { type: "string", multiple: true },
});
const { base, out, obs } = a;
const backendArg = a.backend;
const skyOnly = a["sky-only"];
const width = Number(a.w);
const height = Number(a.h);
const look = a.look?.split(",").map(Number) as [number, number, number] | undefined;

const DEFAULT_SCENES: Record<string, string> = {
  night: "2027-01-25T12:00:00Z",
  nautical: "2027-01-25T08:45:00Z",
  civil: "2027-01-25T08:15:00Z",
  day: "2027-01-26T03:00:00Z",
  moon: "2027-02-20T15:00:00Z",
};
const scenes: Record<string, string> = {};
for (const sc of a.scene ?? []) {
  const [k, v] = sc.split("=");
  if (k && v) scenes[k] = v;
}
if (Object.keys(scenes).length === 0) Object.assign(scenes, DEFAULT_SCENES);

const backends = backendArg === "both" ? ["webgpu", "webgl2"] : [backendArg];

await mkdir(out, { recursive: true });
for (const backend of backends) {
  const browser = await chromium.launch({
    headless: true,
    args:
      backend === "webgpu"
        ? [
            "--enable-unsafe-webgpu",
            "--enable-features=Vulkan",
            "--use-angle=swiftshader",
            "--enable-unsafe-swiftshader",
          ]
        : ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
  });
  for (const [name, iso] of Object.entries(scenes)) {
    const page = await browser.newPage({
      viewport: { width, height },
      deviceScaleFactor: 1,
      bypassCSP: true,
    });
    if (backend === "webgl2") {
      await page.addInitScript(() => {
        // Force the WebGL2 path: no WebGPU entry point at all.
        // biome-ignore lint/suspicious/noExplicitAny: test shim
        delete (Navigator.prototype as any).gpu;
      });
    }
    const logs: string[] = [];
    page.on("console", (m) => {
      if (m.type() === "error" || m.type() === "warning") logs.push(`[${m.type()}] ${m.text()}`);
    });
    page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
    // Pin the tier the device would start at (SwiftShader is slow enough to trigger the
    // frame-time auto-downgrade otherwise): desktop WebGPU → high, WebGL2 → mid.
    const tier = a.tier ?? (backend === "webgpu" ? "high" : "mid");
    const url = `${base}/?skytime=${encodeURIComponent(iso)}&obs=${obs}&skytier=${tier}&skydebug`;
    await page.goto(url, { waitUntil: "load" });
    await page.waitForTimeout(Number(a.wait));
    if (look) {
      // Re-aim the camera (debug hook) to inspect e.g. the Moon at a narrow FOV.
      await page.evaluate(([az, alt, fov]) => {
        // biome-ignore lint/suspicious/noExplicitAny: debug hook
        const cam = (window as any).__sky?.camera;
        if (!cam) return;
        const a = (alt * Math.PI) / 180;
        const z = (az * Math.PI) / 180;
        cam.fov = fov;
        cam.lookAt(Math.cos(a) * Math.sin(z), Math.sin(a), -Math.cos(a) * Math.cos(z));
        cam.updateProjectionMatrix();
      }, look);
      await page.waitForTimeout(1500);
    }
    if (skyOnly) {
      await page.addStyleTag({ content: "body > *:not(canvas#sky){visibility:hidden !important}" });
    }
    const file = join(out, `${backend}-${name}${skyOnly ? "-sky" : ""}.png`);
    await page.screenshot({ path: file });
    const label = await page
      .locator("[data-renderer]")
      .first()
      .textContent()
      .catch(() => null);
    const stats = await page.evaluate(async () => {
      // biome-ignore lint/suspicious/noExplicitAny: debug hook
      const sky = (window as any).__sky;
      const times: number[] = [];
      let last = performance.now();
      await new Promise<void>((res) => {
        let n = 0;
        const f = (t: number) => {
          times.push(t - last);
          last = t;
          if (++n < 60) requestAnimationFrame(f);
          else res();
        };
        requestAnimationFrame(f);
      });
      times.sort((a, b) => a - b);
      const info = sky?.renderer?.info?.render;
      return {
        medianFrameMs: times[times.length >> 1],
        drawCalls: info?.drawCalls ?? info?.calls,
        triangles: info?.triangles,
      };
    });
    console.log(
      `${backend}/${tier} ${name} ${iso} label=${label?.trim()} ${JSON.stringify(stats)} → ${file}`,
    );
    for (const l of logs) console.log(`   ${l}`);
    await page.close();
  }
  await browser.close();
}
