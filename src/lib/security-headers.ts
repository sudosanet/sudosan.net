// SPEC §10. Main CSP (script/style hashes) is emitted by Astro as <meta> (astro.config.mjs).
// frame-ancestors is header-only, so it is sent here as a second, non-conflicting policy.
export const securityHeaders: Record<string, string> = {
  "Content-Security-Policy": "frame-ancestors 'none'",
  "Permissions-Policy": "geolocation=(self), camera=(), microphone=()",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Content-Type-Options": "nosniff",
};
