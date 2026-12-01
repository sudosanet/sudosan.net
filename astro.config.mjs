// @ts-check
import cloudflare from "@astrojs/cloudflare";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "astro/config";

export default defineConfig({
  site: "https://sudosan.net",
  output: "server",
  session: false,
  // CSP with automatic hashes for Astro's inlined scripts/styles (SPEC §10).
  // frame-ancestors can't live in <meta>; it is sent as a header by middleware.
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
      // 'wasm-unsafe-eval' permits WebAssembly compilation only (Basis/KTX2 transcoder for the
      // Milky Way texture); it does not allow JS eval.
      scriptDirective: {
        resources: ["'self'", "'wasm-unsafe-eval'", "https://static.cloudflareinsights.com"],
      },
      styleDirective: { resources: ["'self'"] },
    },
  },
  adapter: cloudflare({
    imageService: "passthrough",
  }),
  vite: {
    plugins: [tailwindcss()],
    // Never inline assets as data: URIs (keeps CSP font-src/img-src 'self' strict).
    build: { assetsInlineLimit: 0 },
    // Module workers (sgp4/events): satellite.js ships a top-level-await WASM entry that the
    // default `iife` worker format rejects. All target browsers support module workers.
    worker: { format: "es" },
  },
});
