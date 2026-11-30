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
        "connect-src 'self' https://cloudflareinsights.com",
        "worker-src 'self' blob:",
        "base-uri 'self'",
        "form-action 'self'",
      ],
      scriptDirective: { resources: ["'self'", "https://static.cloudflareinsights.com"] },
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
  },
});
