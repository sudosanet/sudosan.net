import { defineMiddleware } from "astro:middleware";
import { negotiateLang } from "./i18n";
import { isOldBlogPath } from "./lib/old-urls";
import { securityHeaders } from "./lib/security-headers";
import { observerFromCf } from "./lib/server-observer";

const ONE_YEAR = 60 * 60 * 24 * 365;

export const onRequest = defineMiddleware(async (context, next) => {
  const { request, cookies, url } = context;

  // www → apex (SPEC §10). Only reaches Worker-handled paths: static files on www are served
  // before the Worker, so production also needs a zone Redirect Rule (see wrangler.jsonc).
  if (url.hostname === "www.sudosan.net") {
    const to = new URL(url);
    to.hostname = "sudosan.net";
    return Response.redirect(to.toString(), 301);
  }

  // Old Gatsby/Contentful blog URLs → 301 / (SPEC §10).
  if (isOldBlogPath(url.pathname)) return context.redirect("/", 301);

  // No-JS language toggle: /?lang=xx sets the cookie, then back to / (SPEC §6.3).
  const q = url.searchParams.get("lang");
  if (url.pathname === "/" && (q === "ja" || q === "en")) {
    cookies.set("lang", q, {
      path: "/",
      maxAge: ONE_YEAR,
      sameSite: "lax",
      secure: url.protocol === "https:",
    });
    return context.redirect("/", 303);
  }

  const lang = negotiateLang(cookies.get("lang")?.value, request.headers.get("accept-language"));
  context.locals.lang = lang;
  // request.cf exists only on Cloudflare (and workerd dev). Never logged or stored.
  const cf = (request as { cf?: unknown }).cf as Parameters<typeof observerFromCf>[0];
  context.locals.serverObserver = observerFromCf(cf);

  const response = await next();
  const type = response.headers.get("content-type") ?? "";
  if (type.includes("text/html")) {
    response.headers.set("Content-Language", lang);
    response.headers.set("Vary", "Accept-Language, Cookie");
    // HTML varies by language and carries per-visitor coarse location → never shared caches.
    response.headers.set("Cache-Control", "private, no-cache");
  }
  for (const [k, v] of Object.entries(securityHeaders)) {
    // Astro already sets the hashed CSP header on pages; append ours as a second policy.
    if (k === "Content-Security-Policy") response.headers.append(k, v);
    else response.headers.set(k, v);
  }
  return response;
});
