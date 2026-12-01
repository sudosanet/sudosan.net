import { describe, expect, it } from "vitest";
import { formatHms, formatLocal, formatObs, gmstHours, lstHours } from "../../src/lib/sidereal";

describe("sidereal", () => {
  it("GMST at J2000.0 is 18.697374558 h", () => {
    expect(gmstHours(new Date("2000-01-01T12:00:00Z"))).toBeCloseTo(18.697374558, 6);
  });
  it("USNO example: 1994-06-16 18:00 UT → GMST 11:39:05.08", () => {
    const h = gmstHours(new Date("1994-06-16T18:00:00Z"));
    expect(Math.abs(h * 3600 - (11 * 3600 + 39 * 60 + 5.08))).toBeLessThan(0.1);
  });
  it("LST wraps", () => {
    const d = new Date("2026-12-01T00:00:00Z");
    expect(lstHours(d, 180)).toBeGreaterThanOrEqual(0);
    expect(lstHours(d, 180)).toBeLessThan(24);
  });
  it("formats", () => {
    expect(formatHms(1.5)).toBe("01:30:00");
    expect(formatObs("Saitama", 35.861, 139.645)).toBe("SAITAMA 35.86N 139.65E");
    expect(formatObs("Lima", -12.05, -77.04)).toBe("LIMA 12.05S 77.04W");
  });
  it("formats local time with its UTC offset", () => {
    const d = new Date("2026-12-01T06:04:05Z");
    expect(formatLocal(d, "Asia/Tokyo")).toBe("15:04:05 UTC+9");
    expect(formatLocal(d, "Asia/Kolkata")).toBe("11:34:05 UTC+5:30");
    expect(formatLocal(d, "UTC")).toBe("06:04:05 UTC");
    expect(formatLocal(d, "Not/AZone")).toBe("06:04:05 UTC");
  });
});
