/**
 * Binary format of `public/data/stars.v1.bin` (SPEC §8). Shared by the build
 * script (scripts/build-stars.ts), the browser (layers/stars.ts) and tests.
 * Pure TS: no DOM, no Node APIs.
 *
 * Layout (all little-endian):
 *   header  (12 bytes)
 *     0  char[4]  magic "STR1"
 *     4  uint32   count  — number of star records
 *     8  uint32   stride — bytes per record (28 for v1)
 *   records (count × stride bytes), sorted by mag ascending (brightest first)
 *     0  float32  x    ┐
 *     4  float32  y    │ J2000 equatorial (EQJ) unit vector:
 *     8  float32  z    ┘ x = cosδ·cosα, y = cosδ·sinα, z = sinδ
 *    12  float32  mag    apparent visual magnitude
 *    16  float32  bv     B−V colour index (0.65 when unknown)
 *    20  float32  pmRa   proper motion in RA, μα·cosδ (mas/yr) — as given by HYG/Hipparcos
 *    24  float32  pmDec  proper motion in Dec, μδ (mas/yr)
 *
 * Positions are epoch J2000.0 (HYG v4 uses epoch = equinox = 2000.0).
 * A decoder must use `stride` from the header and ignore trailing fields it
 * does not know, so fields can be appended without bumping the magic.
 */

export const STARS_MAGIC = "STR1";
export const STARS_HEADER_BYTES = 12;
export const STARS_FIELDS = ["x", "y", "z", "mag", "bv", "pmRa", "pmDec"] as const;
export const STARS_STRIDE = STARS_FIELDS.length * 4;
/** B−V used when the catalogue has no colour index (≈ solar). */
export const STARS_DEFAULT_BV = 0.65;

export interface StarRecord {
  x: number;
  y: number;
  z: number;
  mag: number;
  bv: number;
  pmRa: number;
  pmDec: number;
}

export interface DecodedStars {
  count: number;
  /** Interleaved EQJ unit vectors, length = count × 3. */
  positions: Float32Array;
  mag: Float32Array;
  bv: Float32Array;
  /** μα·cosδ, mas/yr. */
  pmRa: Float32Array;
  /** μδ, mas/yr. */
  pmDec: Float32Array;
}

export function encodeStars(stars: readonly StarRecord[]): ArrayBuffer {
  const buf = new ArrayBuffer(STARS_HEADER_BYTES + stars.length * STARS_STRIDE);
  const view = new DataView(buf);
  for (let i = 0; i < 4; i++) view.setUint8(i, STARS_MAGIC.charCodeAt(i));
  view.setUint32(4, stars.length, true);
  view.setUint32(8, STARS_STRIDE, true);
  let o = STARS_HEADER_BYTES;
  for (const s of stars) {
    for (const f of STARS_FIELDS) {
      view.setFloat32(o, s[f], true);
      o += 4;
    }
  }
  return buf;
}

export function decodeStars(buf: ArrayBuffer): DecodedStars {
  if (buf.byteLength < STARS_HEADER_BYTES) throw new Error("stars: buffer too small");
  const view = new DataView(buf);
  let magic = "";
  for (let i = 0; i < 4; i++) magic += String.fromCharCode(view.getUint8(i));
  if (magic !== STARS_MAGIC) throw new Error(`stars: bad magic "${magic}"`);
  const count = view.getUint32(4, true);
  const stride = view.getUint32(8, true);
  if (stride < STARS_STRIDE) throw new Error(`stars: stride ${stride} < ${STARS_STRIDE}`);
  if (buf.byteLength < STARS_HEADER_BYTES + count * stride) {
    throw new Error("stars: truncated buffer");
  }
  const positions = new Float32Array(count * 3);
  const mag = new Float32Array(count);
  const bv = new Float32Array(count);
  const pmRa = new Float32Array(count);
  const pmDec = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const o = STARS_HEADER_BYTES + i * stride;
    positions[i * 3] = view.getFloat32(o, true);
    positions[i * 3 + 1] = view.getFloat32(o + 4, true);
    positions[i * 3 + 2] = view.getFloat32(o + 8, true);
    mag[i] = view.getFloat32(o + 12, true);
    bv[i] = view.getFloat32(o + 16, true);
    pmRa[i] = view.getFloat32(o + 20, true);
    pmDec[i] = view.getFloat32(o + 24, true);
  }
  return { count, positions, mag, bv, pmRa, pmDec };
}

/** Entry of `public/data/starnames.v1.json` (array indexed like the bin). Empty fields omitted. */
export interface StarNameEntry {
  /** IAU WGSN proper name. */
  proper?: string;
  /** Bayer/Flamsteed as in HYG, e.g. "9Alp CMa". */
  bf?: string;
  hip?: number;
  /** Spectral type. */
  spect?: string;
  /** Distance, parsecs. */
  pc?: number;
  /** Distance, light years. */
  ly?: number;
}
