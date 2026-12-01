import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  cometDesignation,
  parseCometEls,
  parseCometLine,
  perihelionIso,
} from "../../src/lib/feeds/mpc.ts";
import { cometMagnitude } from "../../src/lib/feeds/types.ts";

const text = readFileSync(new URL("../fixtures/feeds/CometEls.txt", import.meta.url), "utf8");
const lines = text.split("\n").filter(Boolean);
const line = (needle: string) => {
  const l = lines.find((x) => x.includes(needle));
  if (!l) throw new Error(`fixture lacks ${needle}`);
  return l;
};

describe("MPC CometEls.txt", () => {
  it("parses 1P/Halley per the MPC column spec", () => {
    expect(parseCometLine(line("1P/Halley"))).toEqual({
      designation: "1P",
      name: "1P/Halley",
      // 2061 07 30.7605 TT → 0.7605 d = 18:15:07.2
      perihelion: "2061-07-30T18:15:07.000Z",
      q: 0.57075,
      e: 0.968041,
      peri: 112.1227,
      node: 59.2218,
      incl: 162.1968,
      H: 5.5,
      K: 3.2,
    });
  });

  it("parses provisional designations and fragments", () => {
    const a3 = parseCometLine(line("C/2023 A3 "));
    expect(a3?.designation).toBe("C/2023 A3");
    expect(a3?.name).toBe("C/2023 A3 (Tsuchinshan-ATLAS)");
    expect(a3?.perihelion).toBe("2024-09-27T20:26:53.000Z");
    expect(a3?.e).toBeCloseTo(1.000185, 9);
    expect(parseCometLine(line("73P-BT/"))?.designation).toBe("73P-BT");
    expect(cometDesignation("A/2018 W3")).toBe("A/2018 W3");
    expect(cometDesignation("1I/`Oumuamua")).toBe("1I");
  });

  it("rejects malformed lines and lines missing H/K", () => {
    expect(parseCometLine("")).toBeNull();
    expect(parseCometLine("garbage")).toBeNull();
    const l = line("2P/Encke");
    const noHK = `${l.slice(0, 91)}         ${l.slice(100)}`;
    expect(noHK.length).toBe(l.length);
    expect(parseCometLine(noHK)).toBeNull();
  });

  it("keeps only perihelia within ±10 years", () => {
    const now = new Date("2026-12-01T00:00:00Z");
    const all = parseCometEls(text, now, 1000);
    expect(all.length).toBe(lines.length);
    const near = parseCometEls(text, now);
    expect(near.some((c) => c.designation === "1P")).toBe(false); // 2061
    expect(near.some((c) => c.designation === "12P")).toBe(true); // 2024
    expect(near.length).toBeLessThan(all.length);
  });

  it("perihelionIso handles day rollover and whole days", () => {
    expect(perihelionIso(2026, 3, 1)).toBe("2026-03-01T00:00:00.000Z");
    expect(perihelionIso(2026, 2, 28.5)).toBe("2026-02-28T12:00:00.000Z");
  });
});

describe("cometMagnitude", () => {
  it("m = H + 5 log Δ + 2.5 K log r", () => {
    expect(cometMagnitude({ H: 5.5, K: 3.2 }, 1, 1)).toBe(5.5);
    expect(cometMagnitude({ H: 5, K: 4 }, 2, 1)).toBeCloseTo(5 + 10 * Math.log10(2), 12);
    expect(cometMagnitude({ H: 5, K: 4 }, 1, 10)).toBeCloseTo(10, 12);
  });
});
