import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { SkyEvent } from "../../src/sky/events/types";
import { eventIcon, formatEventWhen, pickEvents } from "../../src/sky/events-ui";
import { activeShower, type MeteorShowerFile } from "../../src/sky/layers/meteors";

const file = JSON.parse(
  readFileSync(new URL("../../public/data/meteor-showers.json", import.meta.url), "utf8"),
) as MeteorShowerFile;

describe("activeShower", () => {
  it("Perseids dominate at their 2027 peak with ZHR ≈ table value", () => {
    const per = file.showers.find((s) => s.code === "PER");
    const peak = per?.peaks.find((p) => p.year === 2027)?.date;
    if (!per || !peak) throw new Error("no PER 2027");
    const a = activeShower(file, new Date(peak));
    expect(a?.shower.code).toBe("PER");
    expect(a?.zhr).toBeCloseTo(per.zhr, 5);
    // Three days later activity has dropped by 10^(−0.75).
    const b = activeShower(file, new Date(Date.parse(peak) + 3 * 86_400_000));
    expect(b?.zhr ?? 0).toBeLessThan(per.zhr * 0.2);
  });

  it("returns null outside every activity window (or only weak minor showers)", () => {
    const a = activeShower(file, new Date("2027-03-01T12:00:00Z"));
    expect(a === null || a.zhr < 10).toBe(true);
  });
});

const ev = (time: string, visible: boolean, id = time): SkyEvent => ({
  id,
  kind: "conjunction",
  time,
  name: { ja: id, en: id },
  visible,
  alt: 20,
  az: 180,
});

describe("pickEvents", () => {
  it("shows the next visible event first and up to 5 others in time order", () => {
    const now = new Date("2027-01-01T00:00:00Z");
    const list = [
      ev("2026-12-30T00:00:00Z", true, "past"),
      ev("2027-01-02T00:00:00Z", false, "a"),
      ev("2027-01-03T00:00:00Z", true, "b"),
      ...["c", "d", "e", "f", "g", "h"].map((x, i) => ev(`2027-02-0${i + 1}T00:00:00Z`, true, x)),
    ];
    const { next, more } = pickEvents(list, now);
    expect(next?.id).toBe("b");
    expect(more.map((e) => e.id)).toEqual(["a", "c", "d", "e", "f"]);
  });
  it("falls back to the next event when none is visible", () => {
    const { next } = pickEvents([ev("2027-01-02T00:00:00Z", false, "x")], new Date("2027-01-01"));
    expect(next?.id).toBe("x");
  });
});

describe("formatEventWhen (HUD NEXT)", () => {
  // 2026-12-02 03:47 JST.
  const now = new Date("2026-12-01T18:47:00Z");
  const f = (iso: string, lang: "ja" | "en" = "ja") =>
    formatEventWhen(iso, lang, now, "Asia/Tokyo");
  it("night within 24 h → 今夜 / Tonight", () => {
    expect(f("2026-12-01T19:18:00Z")).toBe("今夜 04:18");
    expect(f("2026-12-02T12:30:00Z", "en")).toBe("Tonight 21:30");
  });
  it("daytime today / tomorrow", () => {
    expect(f("2026-12-02T03:00:00Z")).toBe("今日 12:00");
    expect(f("2026-12-03T03:00:00Z", "en")).toBe("Tomorrow 12:00");
  });
  it("later: date only", () => {
    expect(f("2026-12-14T10:00:00Z")).toBe("12/14");
  });
});

describe("eventIcon", () => {
  it("returns a decorative SVG for every kind", () => {
    for (const k of [
      "meteor",
      "lunar-eclipse",
      "solar-eclipse",
      "conjunction",
      "occultation",
      "sat-pass",
      "comet",
    ] as const)
      expect(eventIcon(k)).toMatch(/^<svg class="ev-ico".*aria-hidden="true">.+<\/svg>$/);
  });
});
