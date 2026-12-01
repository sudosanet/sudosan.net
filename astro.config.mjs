// @ts-check
import cloudflare from "@astrojs/cloudflare";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "astro/config";

/**
 * Fontsource's @font-face rules list a woff2 source and then a woff fallback. Every browser this
 * site supports picks the woff2 (woff2 predates WebGL2/WebGPU support everywhere), so the woff
 * entries are dead weight. Strip them right after Tailwind has inlined the @imports and before
 * Vite resolves url()s: the .woff files are then never emitted and the CSS hash covers the
 * result. Rendering is unchanged. Must come after tailwindcss() (both run as `pre`).
 */
function woff2Only() {
  const woffSrc = /,\s*url\(\s*["']?[^"')]+\.woff["']?\s*\)\s*format\(\s*["']woff["']\s*\)/g;
  return {
    name: "sudosan:woff2-only",
    enforce: /** @type {const} */ ("pre"),
    /**
     * @param {string} code
     * @param {string} id
     */
    transform(code, id) {
      if (!/\.css(\?|$)/.test(id) || !code.includes(".woff")) return null;
      return { code: code.replace(woffSrc, ""), map: null };
    },
  };
}

export default defineConfig({
  site: "https://sudosan.net",
  output: "server",
  session: false,
  // CSP with automatic hashes for Astro's inlined scripts/styles (SPEC §10).
  // Sent as a response header (server output); frame-ancestors is appended by middleware.
  security: {
    csp: {
      directives: [
        "default-src 'self'",
        "img-src 'self' data: blob:",
        "media-src 'self'",
        "font-src 'self'",
        // blob: — GLTFLoader reads the model's embedded textures through same-origin blob URLs.
        "connect-src 'self' blob: https://cloudflareinsights.com https://hipscat.cds.unistra.fr",
        "worker-src 'self' blob:",
        "base-uri 'self'",
        "form-action 'self'",
      ],
      // No 'wasm-unsafe-eval': nothing shipped compiles WebAssembly (the Milky Way is WebP, not
      // KTX2, and satellite.js's WASM propagator is not imported).
      scriptDirective: {
        resources: ["'self'", "https://static.cloudflareinsights.com"],
      },
      styleDirective: { resources: ["'self'"] },
    },
  },
  adapter: cloudflare({
    imageService: "passthrough",
  }),
  vite: {
    plugins: [tailwindcss(), woff2Only()],
    // Never inline assets as data: URIs (keeps CSP font-src/img-src 'self' strict).
    build: { assetsInlineLimit: 0 },
    // Module workers (sgp4/events): satellite.js ships a top-level-await WASM entry that the
    // default `iife` worker format rejects. All target browsers support module workers.
    worker: { format: "es" },
  },
});
