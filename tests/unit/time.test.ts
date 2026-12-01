import { describe, expect, it } from "vitest";
import { SimClock } from "../../src/sky/time";

describe("SimClock", () => {
  it("live / jump / scrub / live", () => {
    let wall = 1_000_000;
    const c = new SimClock(() => wall);
    expect(c.now().getTime()).toBe(1_000_000);
    c.jumpTo(new Date(5_000_000));
    wall += 1000;
    expect(c.now().getTime()).toBe(5_001_000);
    expect(c.mode).toBe("jump");
    // Scrub is centred on the jumped-to time and clamped to ±12 h.
    c.scrub(30);
    expect(c.now().getTime()).toBe(5_001_000 + 12 * 3_600_000);
    expect(c.mode).toBe("scrub");
    expect(c.scrubHours).toBe(12);
    c.scrub(0);
    expect(c.mode).toBe("jump");
    expect(c.now().getTime()).toBe(5_001_000);
    c.live();
    expect(c.now().getTime()).toBe(wall);
    c.scrub(-1);
    expect(c.now().getTime()).toBe(wall - 3_600_000);
    c.scrub(0);
    expect(c.mode).toBe("live");
  });
});
