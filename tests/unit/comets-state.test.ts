import { describe, expect, it } from "vitest";
import type { CometElements } from "../../src/lib/feeds/types";
import { cometState, perifocalPosition } from "../../src/sky/astro/comets";
import fixture from "../fixtures/events/comets-horizons.json";

const DEG = Math.PI / 180;

function sepArcmin(ra1: number, dec1: number, ra2: number, dec2: number): number {
  const c =
    Math.sin(dec1 * DEG) * Math.sin(dec2 * DEG) +
    Math.cos(dec1 * DEG) * Math.cos(dec2 * DEG) * Math.cos((ra1 - ra2) * DEG);
  return (Math.acos(Math.min(1, c)) / DEG) * 60;
}

describe("perifocalPosition (universal-variable Kepler)", () => {
  it("is at perihelion at Δt = 0", () => {
    const [x, y] = perifocalPosition(0.5, 0.7, 0);
    expect(x).toBeCloseTo(0.5, 12);
    expect(y).toBeCloseTo(0, 12);
  });

  it("matches the classical elliptic solution", () => {
    const q = 1;
    const e = 0.5;
    const a = q / (1 - e);
    const n = 0.01720209895 / a ** 1.5;
    const dt = 100;
    const M = n * dt;
    let E = M;
    for (let i = 0; i < 50; i++) E -= (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
    const [x, y] = perifocalPosition(q, e, dt);
    expect(x).toBeCloseTo(a * (Math.cos(E) - e), 10);
    expect(y).toBeCloseTo(a * Math.sqrt(1 - e * e) * Math.sin(E), 10);
  });

  it("matches Barker's equation for a parabola, and is continuous across e = 1", () => {
    const q = 0.4;
    const dt = 30;
    // Barker: tan(ν/2) + tan³(ν/2)/3 = k·Δt / √(2q³)
    const B = (0.01720209895 * dt) / Math.sqrt(2 * q ** 3);
    const W = 1.5 * B; // s³ + 3s − 3B = 0 (Cardano)
    const Y = Math.cbrt(W + Math.sqrt(W * W + 1));
    const tanHalf = Y - 1 / Y;
    const nu = 2 * Math.atan(tanHalf);
    const r = q * (1 + tanHalf * tanHalf);
    const [x, y] = perifocalPosition(q, 1, dt);
    expect(x).toBeCloseTo(r * Math.cos(nu), 10);
    expect(y).toBeCloseTo(r * Math.sin(nu), 10);
    const [xh, yh] = perifocalPosition(q, 1 + 1e-9, dt);
    const [xe, ye] = perifocalPosition(q, 1 - 1e-9, dt);
    expect(Math.hypot(xh - x, yh - y)).toBeLessThan(1e-8);
    expect(Math.hypot(xe - x, ye - y)).toBeLessThan(1e-8);
  });

  it("matches the classical hyperbolic solution and is symmetric in time", () => {
    const q = 1;
    const e = 1.5;
    const a = q / (1 - e); // negative
    const n = 0.01720209895 / (-a) ** 1.5;
    const dt = 200;
    const M = n * dt;
    let H = Math.asinh(M / e);
    for (let i = 0; i < 50; i++) H -= (e * Math.sinh(H) - H - M) / (e * Math.cosh(H) - 1);
    const [x, y] = perifocalPosition(q, e, dt);
    expect(x).toBeCloseTo(a * (Math.cosh(H) - e), 9);
    expect(y).toBeCloseTo(-a * Math.sqrt(e * e - 1) * Math.sinh(H), 9);
    const [xm, ym] = perifocalPosition(q, e, -dt);
    expect(xm).toBeCloseTo(x, 10);
    expect(ym).toBeCloseTo(-y, 10);
  });
});

describe("cometState vs JPL Horizons (two-body from osculating elements)", () => {
  for (const c of fixture.comets) {
    it(`${c.elements.name}: astrometric RA/Dec within 0.5′ (measured ≲ 3″), r/Δ within 1e-3 au`, () => {
      for (const [utc, ra, dec, r, delta] of c.ephemeris as [
        string,
        number,
        number,
        number,
        number,
      ][]) {
        const s = cometState(c.elements as CometElements, new Date(utc));
        expect(sepArcmin(s.ra * 15, s.dec, ra, dec)).toBeLessThan(0.5);
        expect(Math.abs(s.r - r)).toBeLessThan(1e-3);
        expect(Math.abs(s.delta - delta)).toBeLessThan(1e-3);
        expect(Math.hypot(...s.dirEqj)).toBeCloseTo(1, 12);
      }
    });
  }

  it("gives alt/az and magnitude for an observer", () => {
    const c = fixture.comets[0];
    const s = cometState(c.elements as CometElements, new Date("2024-10-14T09:30:00Z"), {
      lat: 35.86,
      lon: 139.65,
      elevation: 0,
    });
    // C/2023 A3 was low in the west after sunset from Japan in mid-October 2024.
    expect(s.alt).toBeGreaterThan(0);
    expect(s.alt).toBeLessThan(30);
    expect(s.az).toBeGreaterThan(240);
    expect(s.az).toBeLessThan(300);
    expect(s.mag).toBeCloseTo(8.9 + 5 * Math.log10(s.delta) + 2.5 * 2.2 * Math.log10(s.r), 10);
  });
});
