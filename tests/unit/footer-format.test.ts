import { describe, expect, it } from "vitest";
import { moonPath } from "../../src/lib/footer-format";

describe("moonPath", () => {
  it("draws the lit limb on the right while waxing and on the left while waning", () => {
    expect(moonPath(45, 10)).toContain("A10 10 0 0 1 0 10"); // right limb, clockwise
    expect(moonPath(315, 10)).toContain("A10 10 0 0 0 0 10"); // left limb
  });
  it("terminator: crescent vs gibbous, straight at the quarters, full disc at 180°", () => {
    expect(moonPath(45, 10)).toMatch(/A7\.07 10 0 0 0 0 -10Z$/);
    expect(moonPath(135, 10)).toMatch(/A7\.07 10 0 0 1 0 -10Z$/);
    expect(moonPath(90, 10)).toMatch(/A0 10 /);
    expect(moonPath(180, 10)).toMatch(/A10 10 0 0 0 0 -10Z$/);
  });
});
