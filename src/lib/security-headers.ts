// SPEC §10. Main CSP (script/style hashes, astro.config.mjs) is sent by Astro as a
// Content-Security-Policy response header on rendered pages. frame-ancestors is added here as a
// second, non-conflicting policy (the middleware appends it).
// Static assets don't pass through the Worker: public/_headers carries the same basics for them.
export const securityHeaders: Record<string, string> = {
  "Content-Security-Policy": "frame-ancestors 'none'",
  "Permissions-Policy": "geolocation=(self), camera=(), microphone=()",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "X-Content-Type-Options": "nosniff",
};
