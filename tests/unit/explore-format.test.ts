import { describe, expect, it } from "vitest";
import { bayerLabel } from "../../src/sky/events/stars";
import { effectiveFov, zoomForFov } from "../../src/sky/explore/controls";
import { markerName } from "../../src/sky/explore/index";
import { formatDec, formatRa } from "../../src/sky/explore/panel";

describe("explore formatting", () => {
  it("RA/Dec sexagesimal with carries", () => {
    expect(formatRa(6.7525)).toBe("06h 45m 09s");
    expect(formatRa(23.99999)).toBe("00h 00m 00s");
    expect(formatDec(-16.7161)).toBe("−16° 42′ 58″");
    expect(formatDec(89.99999)).toBe("+90° 00′ 00″");
  });
  it("GEO/QZSS marker names", () => {
    expect(markerName("HIMAWARI-9", "ja")).toBe("ひまわり9号");
    expect(markerName("HIMAWARI-8", "en")).toBe("Himawari-8");
    expect(markerName("QZS-1R (QZSS/PRN 196)", "ja")).toBe("みちびき1R号機");
    expect(markerName("QZS-2 (QZSS/PRN 184)", "en")).toBe("QZS-2");
  });
  it("Bayer labels incl. mixed-case constellation abbreviations", () => {
    expect(bayerLabel("9Alp CMa")).toBe("α CMa");
    expect(bayerLabel("16Alp Boo")).toBe("α Boo");
    expect(bayerLabel("Alp1Cen")).toBe("α1 Cen");
  });
  it("zoom ↔ effective FOV round-trips over 120°…1°", () => {
    for (const f of [120, 70, 20, 1]) expect(effectiveFov(70, zoomForFov(70, f))).toBeCloseTo(f, 6);
  });
});
