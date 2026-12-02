/**
 * HUD NEXT (SPEC §5.8; compact since 2026-12-02): only the next visible event — a kind icon,
 * its short name and a relative time ("今夜 04:18" / "明日 21:30" / "12/14"); the full name,
 * details and exact time are in the tooltip / accessible name.
 * Each entry is a real <button>; clicking jumps the sim clock to the event time and opens
 * explore mode facing the event with its label (SPEC §5.8). Also announces `sky:event`.
 */
import { type Lang, t } from "../i18n";
import type { EventKind, SkyEvent } from "./events/types";

/** Relative times ("in 3 h", 今夜) go stale: re-render this often. */
const REFRESH_MS = 60_000;

function formatEventTime(iso: string, lang: Lang, now = new Date()): string {
  const d = new Date(iso);
  const sameYear = d.getFullYear() === now.getFullYear();
  return new Intl.DateTimeFormat(lang === "ja" ? "ja-JP" : "en-GB", {
    year: sameYear ? undefined : "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(d);
}

/**
 * Compact local time for the HUD, decided by calendar date so a label never reads as past:
 * "今夜 / Tonight HH:MM" for today from 17:00, or for today before 06:00 while it is still
 * before 06:00 now; otherwise "今日 / Today", "明日 / Tomorrow" (also tomorrow's small hours:
 * at 06:02 a 04:55 pass the next morning is "明日 04:55", not "今夜"); later just "MM/DD"
 * (the exact time is in the tooltip).
 */
export function formatEventWhen(
  iso: string,
  lang: Lang,
  now = new Date(),
  timeZone?: string,
): string {
  const d = new Date(iso);
  const part = (date: Date, o: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat("en-CA", { timeZone, ...o }).format(date);
  const ymd = (date: Date) => part(date, { year: "numeric", month: "2-digit", day: "2-digit" });
  const hm = new Intl.DateTimeFormat(lang === "ja" ? "ja-JP" : "en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(d);
  const hourOf = (date: Date) => Number(part(date, { hour: "2-digit", hourCycle: "h23" }));
  const hour = hourOf(d);
  const tomorrow = new Date(now.getTime() + 86_400_000);
  const L =
    lang === "ja"
      ? { tonight: "今夜", today: "今日", tomorrow: "明日" }
      : { tonight: "Tonight", today: "Today", tomorrow: "Tomorrow" };
  if (ymd(d) === ymd(now)) {
    const tonight = hour >= 17 || (hour < 6 && hourOf(now) < 6);
    return `${tonight ? L.tonight : L.today} ${hm}`;
  }
  if (ymd(d) === ymd(tomorrow)) return `${L.tomorrow} ${hm}`;
  return new Intl.DateTimeFormat(lang === "ja" ? "ja-JP" : "en-GB", {
    timeZone,
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

/** Small monochrome glyph per event kind (currentColor; viewBox −8…8). Decorative. */
const KIND_ICON: Record<EventKind, string> = {
  // Satellite: body + two solar panels, tilted.
  "sat-pass":
    '<g transform="rotate(-35)"><rect x="-1.8" y="-1.8" width="3.6" height="3.6"/><rect x="-7.2" y="-1.3" width="4.2" height="2.6" fill="none" stroke="currentColor" stroke-width="0.9"/><rect x="3" y="-1.3" width="4.2" height="2.6" fill="none" stroke="currentColor" stroke-width="0.9"/></g>',
  // Meteor: streak with a bright head.
  meteor:
    '<path d="M-6.5-6.5 3 3" stroke="currentColor" stroke-width="1" stroke-linecap="round" opacity=".6"/><circle cx="4" cy="4" r="2.2"/>',
  // Lunar eclipse: Moon with Earth's shadow over most of it.
  "lunar-eclipse":
    '<circle r="5.5" fill="none" stroke="currentColor" stroke-width="1"/><path d="M-1.5-5.3A5.5 5.5 0 1 0 5.3 1.5 5 5 0 0 1-1.5-5.3Z"/>',
  // Solar eclipse: dark Moon over the Sun's ring.
  "solar-eclipse":
    '<path fill-rule="evenodd" d="M-5.8 0a5.8 5.8 0 1 0 11.6 0a5.8 5.8 0 1 0-11.6 0ZM-3.4-.6a4.6 4.6 0 1 0 9.2 0a4.6 4.6 0 1 0-9.2 0Z"/>',
  // Conjunction: two close points.
  conjunction: '<circle cx="-3" cy="1.5" r="2.6"/><circle cx="3.4" cy="-2" r="1.8"/>',
  // Occultation: crescent Moon and a star at its limb.
  occultation:
    '<path d="M2-6A6.3 6.3 0 1 0 2 6A8 8 0 0 1 2-6Z"/><circle cx="5.4" cy="-1" r="1.3"/>',
  // Comet: head and a fanned tail.
  comet:
    '<path d="M2.5 2.5-6.5-3.5M2.5 2.5-4-6.5M2.5 2.5-7 0" stroke="currentColor" stroke-width="0.9" stroke-linecap="round" opacity=".6"/><circle cx="3.6" cy="3.6" r="2.3"/>',
};

export function eventIcon(kind: EventKind): string {
  return `<svg class="ev-ico" viewBox="-8 -8 16 16" fill="currentColor" aria-hidden="true">${KIND_ICON[kind] ?? KIND_ICON.conjunction}</svg>`;
}

/** First visible event not yet over at `now`, else the first event of any kind. */
export function nextEvent(events: readonly SkyEvent[], now: Date): SkyEvent | undefined {
  const upcoming = events
    .filter((e) => Date.parse(e.end ?? e.time) >= now.getTime())
    .sort((a, b) => Date.parse(a.time) - Date.parse(b.time));
  return upcoming.find((e) => e.visible) ?? upcoming[0];
}

export function mountEvents(onJump: (e: SkyEvent, button: HTMLButtonElement) => void) {
  // Every NEXT slot: the first screen's sky line and the explore-mode HUD line.
  const hosts = [...document.querySelectorAll<HTMLElement>("[data-next-event]")];
  const lang: Lang = document.documentElement.lang === "ja" ? "ja" : "en";
  for (const host of hosts) host.textContent = t(lang, "footer.events.loading");

  const button = (e: SkyEvent): HTMLButtonElement => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "ev-btn";
    // Full name, details and exact time: tooltip and accessible name (the row itself is compact).
    const full = `${e.name[lang]}${e.detail ? ` — ${e.detail[lang]}` : ""} · ${formatEventTime(e.time, lang)}`;
    b.title = `${full}\n${t(lang, "footer.events.jump")}`;
    b.setAttribute("aria-label", `${full}. ${t(lang, "footer.events.jump")}`);
    // Static, trusted markup (no event data).
    const ico = document.createElement("span");
    ico.className = "ev-ico-wrap";
    ico.innerHTML = eventIcon(e.kind);
    const name = document.createElement("span");
    name.className = e.visible ? "ev-name" : "ev-name ev-hidden";
    name.textContent = (e.short ?? e.name)[lang];
    const time = document.createElement("span");
    time.className = "ev-time";
    time.textContent = formatEventWhen(e.time, lang);
    const go = document.createElement("span");
    go.className = "ev-go";
    go.setAttribute("aria-hidden", "true");
    go.textContent = "→";
    b.appendChild(ico);
    b.appendChild(name);
    b.appendChild(time);
    b.appendChild(go);
    b.addEventListener("click", () => {
      onJump(e, b);
      document.dispatchEvent(new CustomEvent("sky:event", { detail: e }));
    });
    return b;
  };

  let list: SkyEvent[] = [];
  let timer: ReturnType<typeof setInterval> | null = null;
  const show = () => {
    const next = nextEvent(list, new Date());
    for (const host of hosts) {
      const hadFocus = host.contains(document.activeElement);
      host.replaceChildren();
      if (!next) {
        host.textContent = t(lang, "footer.events.none");
        continue;
      }
      const b = button(next);
      host.appendChild(b);
      if (hadFocus) b.focus(); // a refresh must not drop keyboard focus
    }
  };

  return {
    render(events: SkyEvent[] | null) {
      list = events ?? [];
      show();
      // Keep the relative time and the choice of event current in a long-lived tab.
      timer ??= setInterval(() => {
        if (!document.hidden) show();
      }, REFRESH_MS);
    },
    fail() {
      list = [];
      if (timer) clearInterval(timer);
      timer = null;
      for (const host of hosts) host.textContent = "—";
    },
  };
}
