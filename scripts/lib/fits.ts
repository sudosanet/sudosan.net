/**
 * Minimal FITS primary-image reader for build-time data (HiPS FITS tiles).
 * Input is untrusted: only header cards are parsed as text and the data unit
 * is read as numbers; nothing in the file is ever evaluated.
 */

export interface FitsImage {
  width: number;
  height: number;
  /** Row-major, FITS order: row 0 is the first stored row (bottom in FITS convention). */
  data: Float32Array;
  header: Map<string, string>;
}

const BLOCK = 2880;
const CARD = 80;

export function readFitsImage(buf: Uint8Array): FitsImage {
  const header = new Map<string, string>();
  let off = 0;
  let ended = false;
  while (!ended) {
    if (off + BLOCK > buf.length) throw new Error("FITS: truncated header");
    for (let c = 0; c < BLOCK / CARD; c++) {
      const card = new TextDecoder("ascii").decode(
        buf.subarray(off + c * CARD, off + (c + 1) * CARD),
      );
      const key = card.slice(0, 8).trim();
      if (key === "END") {
        ended = true;
        break;
      }
      if (card[8] === "=") {
        // Strip inline comment (outside quotes) and quotes.
        let v = card.slice(10);
        if (v.trimStart().startsWith("'")) {
          const m = /'((?:[^']|'')*)'/.exec(v);
          v = m ? (m[1] ?? "").replace(/''/g, "'").trim() : v.trim();
        } else {
          v = (v.split("/")[0] ?? "").trim();
        }
        header.set(key, v);
      }
    }
    off += BLOCK;
  }
  const int = (k: string) => {
    const n = Number(header.get(k));
    if (!Number.isInteger(n)) throw new Error(`FITS: bad ${k}`);
    return n;
  };
  const bitpix = int("BITPIX");
  if (int("NAXIS") !== 2) throw new Error("FITS: expected NAXIS = 2");
  const width = int("NAXIS1");
  const height = int("NAXIS2");
  if (width <= 0 || height <= 0 || width > 1 << 14 || height > 1 << 14) {
    throw new Error("FITS: implausible image size");
  }
  const bscale = header.has("BSCALE") ? Number(header.get("BSCALE")) : 1;
  const bzero = header.has("BZERO") ? Number(header.get("BZERO")) : 0;
  const bytes = Math.abs(bitpix) / 8;
  const n = width * height;
  if (off + n * bytes > buf.length) throw new Error("FITS: truncated data");
  const dv = new DataView(buf.buffer, buf.byteOffset + off, n * bytes);
  const data = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let v: number;
    switch (bitpix) {
      case -32:
        v = dv.getFloat32(i * 4, false);
        break;
      case -64:
        v = dv.getFloat64(i * 8, false);
        break;
      case 16:
        v = dv.getInt16(i * 2, false);
        break;
      case 32:
        v = dv.getInt32(i * 4, false);
        break;
      case 8:
        v = dv.getUint8(i);
        break;
      default:
        throw new Error(`FITS: unsupported BITPIX ${bitpix}`);
    }
    data[i] = v * bscale + bzero;
  }
  return { width, height, data, header };
}
