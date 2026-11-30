// Old Gatsby/Contentful blog paths → 301 "/" (SPEC §10).
// docs/old-urls.txt (from the user-run Contentful backup) is the reference list; add any
// non-matching paths from it to OLD_EXACT.
const OLD_PREFIXES = ["/blog", "/tags", "/category", "/posts", "/page"];
const OLD_EXACT = new Set<string>(["/rss.xml", "/sitemap.xml", "/sitemap-index.xml", "/404"]);

export function isOldBlogPath(pathname: string): boolean {
  const p = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  if (OLD_EXACT.has(p)) return true;
  return OLD_PREFIXES.some((prefix) => p === prefix || p.startsWith(`${prefix}/`));
}
