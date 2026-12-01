/**
 * Footer NEXT EVENT (SPEC §5.8): the next visible event first, then "more" with 5 others.
 * Each entry is a real <button>; clicking jumps the sim clock to the event time (the HUD then
 * shows the sim time and a LIVE button). Explore mode (Phase 4) also turns the camera; this
 * module announces `sky:event` with the event so it can.
 */
import { type Lang, t } from "../i18n";
import type { SkyEvent } from "./events/types";

const MORE = 5;

export function formatEventTime(iso: string, lang: Lang, now = new Date()): string {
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

/** First visible event at/after `now`, then the next MORE events (visible or not). */
export function pickEvents(events: SkyEvent[], now: Date): { next?: SkyEvent; more: SkyEvent[] } {
  const upcoming = events
    .filter((e) => Date.parse(e.end ?? e.time) >= now.getTime())
    .sort((a, b) => Date.parse(a.time) - Date.parse(b.time));
  const next = upcoming.find((e) => e.visible) ?? upcoming[0];
  return { next, more: upcoming.filter((e) => e !== next).slice(0, MORE) };
}

export function mountEvents(onJump: (e: SkyEvent) => void) {
  const host = document.querySelector<HTMLElement>("[data-next-event]");
  const lang: Lang = document.documentElement.lang === "ja" ? "ja" : "en";
  if (host) host.textContent = t(lang, "footer.events.loading");

  const button = (e: SkyEvent): HTMLButtonElement => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "ev-btn";
    b.title = t(lang, "footer.events.jump");
    const time = document.createElement("span");
    time.className = "ev-time";
    time.textContent = formatEventTime(e.time, lang);
    const name = document.createElement("span");
    name.className = e.visible ? "ev-name" : "ev-name ev-hidden";
    name.textContent = e.name[lang];
    b.appendChild(time);
    b.appendChild(document.createTextNode(" "));
    b.appendChild(name);
    if (e.detail) {
      const d = document.createElement("span");
      d.className = "ev-detail";
      d.textContent = ` ${e.detail[lang]}`;
      b.appendChild(d);
    }
    b.addEventListener("click", () => {
      onJump(e);
      document.dispatchEvent(new CustomEvent("sky:event", { detail: e }));
    });
    return b;
  };

  return {
    render(events: SkyEvent[] | null) {
      if (!host) return;
      const { next, more } = pickEvents(events ?? [], new Date());
      host.replaceChildren();
      if (!next) {
        host.textContent = t(lang, "footer.events.none");
        return;
      }
      host.appendChild(button(next));
      if (more.length === 0) return;
      const det = document.createElement("details");
      det.className = "ev-more";
      const sum = document.createElement("summary");
      sum.textContent = t(lang, "footer.more");
      const list = document.createElement("ol");
      for (const e of more) {
        const li = document.createElement("li");
        li.appendChild(button(e));
        list.appendChild(li);
      }
      det.appendChild(sum);
      det.appendChild(list);
      host.appendChild(det);
    },
    fail() {
      if (host) host.textContent = "—";
    },
  };
}
