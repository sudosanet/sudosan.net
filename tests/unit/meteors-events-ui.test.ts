import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { MeteorShowersFile, SkyEvent } from "../../src/sky/events/types";
import { eventIcon, formatEventWhen, nextEvent } from "../../src/sky/events-ui";
import { activeShower } from "../../src/sky/layers/meteors";

const file = JSON.parse(
  readFileSync(new URL("../../public/data/meteor-showers.json", import.meta.url), "utf8"),
) as MeteorShowersFile;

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

describe("nextEvent", () => {
  it("picks the next visible event, skipping past and not-visible ones", () => {
    const now = new Date("2027-01-01T00:00:00Z");
    const list = [
      ev("2026-12-30T00:00:00Z", true, "past"),
      ev("2027-01-02T00:00:00Z", false, "a"),
      ev("2027-01-03T00:00:00Z", true, "b"),
      ...["c", "d", "e", "f", "g", "h"].map((x, i) => ev(`2027-02-0${i + 1}T00:00:00Z`, true, x)),
    ];
    expect(nextEvent(list, now)?.id).toBe("b");
  });
  it("falls back to the next event when none is visible", () => {
    const next = nextEvent([ev("2027-01-02T00:00:00Z", false, "x")], new Date("2027-01-01"));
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
  it("tomorrow's small hours are 明日, never 今夜 (seen as already past in the morning)", () => {
    // 2026-12-02 06:02 JST; Tiangong pass 2026-12-03 04:55 JST.
    const morning = new Date("2026-12-01T21:02:37Z");
    const g = (iso: string, lang: "ja" | "en" = "ja") =>
      formatEventWhen(iso, lang, morning, "Asia/Tokyo");
    expect(g("2026-12-02T19:55:07Z")).toBe("明日 04:55");
    expect(g("2026-12-02T19:55:07Z", "en")).toBe("Tomorrow 04:55");
    expect(g("2026-12-02T12:30:00Z")).toBe("今夜 21:30");
    // Late evening: the next small hours are tomorrow too.
    const evening = new Date("2026-12-02T13:00:00Z"); // 22:00 JST
    expect(formatEventWhen("2026-12-02T16:00:00Z", "ja", evening, "Asia/Tokyo")).toBe("明日 01:00");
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
