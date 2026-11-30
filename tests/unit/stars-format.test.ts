import { describe, expect, it } from "vitest";
import {
  decodeStars,
  encodeStars,
  STARS_HEADER_BYTES,
  STARS_MAGIC,
  STARS_STRIDE,
  type StarRecord,
} from "../../src/sky/data/stars-format.ts";

const sample: StarRecord[] = [
  { x: 1, y: 0, z: 0, mag: -1.44, bv: 0.009, pmRa: -546.01, pmDec: -1223.07 },
  { x: 0, y: 0.6, z: 0.8, mag: 0.03, bv: 0.65, pmRa: 0, pmDec: 0 },
  { x: -0.5, y: -0.5, z: Math.SQRT1_2, mag: 6.5, bv: 1.6, pmRa: 44.22, pmDec: -11.74 },
];

describe("stars-format", () => {
  it("writes the header", () => {
    const buf = encodeStars(sample);
    const view = new DataView(buf);
    const magic = String.fromCharCode(...new Uint8Array(buf, 0, 4));
    expect(magic).toBe(STARS_MAGIC);
    expect(view.getUint32(4, true)).toBe(3);
    expect(view.getUint32(8, true)).toBe(STARS_STRIDE);
    expect(buf.byteLength).toBe(STARS_HEADER_BYTES + 3 * STARS_STRIDE);
  });

  it("round-trips records", () => {
    const d = decodeStars(encodeStars(sample));
    expect(d.count).toBe(3);
    sample.forEach((s, i) => {
      expect(d.positions[i * 3]).toBeCloseTo(s.x, 6);
      expect(d.positions[i * 3 + 1]).toBeCloseTo(s.y, 6);
      expect(d.positions[i * 3 + 2]).toBeCloseTo(s.z, 6);
      expect(d.mag[i]).toBeCloseTo(s.mag, 5);
      expect(d.bv[i]).toBeCloseTo(s.bv, 5);
      expect(d.pmRa[i]).toBeCloseTo(s.pmRa, 3);
      expect(d.pmDec[i]).toBeCloseTo(s.pmDec, 3);
    });
  });

  it("accepts a larger stride (forward-compatible) and rejects bad input", () => {
    const stride = STARS_STRIDE + 4;
    const buf = new ArrayBuffer(STARS_HEADER_BYTES + stride);
    const v = new DataView(buf);
    for (let i = 0; i < 4; i++) v.setUint8(i, STARS_MAGIC.charCodeAt(i));
    v.setUint32(4, 1, true);
    v.setUint32(8, stride, true);
    v.setFloat32(STARS_HEADER_BYTES + 12, 2.5, true);
    expect(decodeStars(buf).mag[0]).toBeCloseTo(2.5);

    const bad = encodeStars(sample);
    new DataView(bad).setUint8(0, 0x58);
    expect(() => decodeStars(bad)).toThrow(/magic/);
    expect(() => decodeStars(encodeStars(sample).slice(0, 40))).toThrow(/truncated/);
  });
});
