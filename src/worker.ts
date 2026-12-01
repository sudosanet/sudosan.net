/**
 * Site Worker entry (wrangler.jsonc `main`): Astro handles every request; the Cron Triggers
 * refresh the satellite and comet feeds in KV `SKYDATA` (src/lib/feeds/refresh.ts). One Worker
 * instead of a separate data-cron Worker (SPEC §8 VERIFY: @astrojs/cloudflare exposes
 * `handle` for custom entries).
 */
import { handle } from "@astrojs/cloudflare/handler";
import { runScheduled } from "./lib/feeds/refresh.ts";

export default {
  fetch: handle,
  async scheduled(controller, env) {
    await runScheduled(controller.cron, { kv: env.SKYDATA }, controller.scheduledTime);
  },
} satisfies ExportedHandler<Env>;
