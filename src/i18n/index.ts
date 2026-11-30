import { en } from "./en";
import { ja } from "./ja";

export type Lang = "ja" | "en";
export type StringKey = keyof typeof ja;
export type Strings = { readonly [K in StringKey]: string };

export const LANGS: readonly Lang[] = ["ja", "en"];
export const dict: Record<Lang, Strings> = { ja, en };

export function t(lang: Lang, key: StringKey): string {
  return dict[lang][key];
}

/**
 * Language negotiation (SPEC §6.3): cookie `lang` > Accept-Language (ja* → ja, else en).
 * Only the highest-q tag in Accept-Language decides.
 */
export function negotiateLang(
  cookieLang: string | undefined | null,
  acceptLanguage: string | null,
): Lang {
  if (cookieLang === "ja" || cookieLang === "en") return cookieLang;
  if (!acceptLanguage) return "en";
  const ranked = acceptLanguage
    .split(",")
    .map((part, i) => {
      const [tag = "", ...params] = part.trim().split(";");
      const qParam = params.find((p) => p.trim().startsWith("q="));
      const q = qParam ? Number.parseFloat(qParam.trim().slice(2)) : 1;
      return { tag: tag.trim().toLowerCase(), q: Number.isFinite(q) ? q : 0, i };
    })
    .filter((x) => x.tag && x.tag !== "*" && x.q > 0)
    .sort((a, b) => b.q - a.q || a.i - b.i);
  const top = ranked[0];
  return top?.tag.startsWith("ja") ? "ja" : "en";
}
