import { afterEach, describe, expect, it, vi } from "vitest";
import {
  blurEquirect,
  downsample,
  galacticToEquatorial,
  linearToSrgb,
  srgbToLinear,
} from "../../scripts/lib/equirect.ts";
import { readFitsImage } from "../../scripts/lib/fits.ts";
import {
  cityName,
  iso6709,
  parseBackward,
  parseCoords,
  parseTab,
  resolveLinks,
} from "../../scripts/lib/tz.ts";
import { DownloadError, dms, hms, kib, lcg, r2, softFail } from "../../scripts/lib/util.ts";

/** Minimal FITS file: 2880-byte header blocks + big-endian data. */
function fits(cards: string[], data: ArrayBuffer): Uint8Array {
  const header = [...cards, "END"].map((c) => c.padEnd(80)).join("");
  const hLen = Math.ceil(header.length / 2880) * 2880;
  const out = new Uint8Array(hLen + Math.ceil(data.byteLength / 2880) * 2880);
  out.set(new TextEncoder().encode(header.padEnd(hLen)));
  out.set(new Uint8Array(data), hLen);
  return out;
}

describe("readFitsImage", () => {
  it("reads a float32 image with BSCALE/BZERO and a quoted string card", () => {
    const dv = new DataView(new ArrayBuffer(4 * 6));
    [1, 2, 3, 4, 5, 6].forEach((v, i) => {
      dv.setFloat32(i * 4, v, false);
    });
    const img = readFitsImage(
      fits(
        [
          "SIMPLE  =                    T",
          "BITPIX  =                  -32",
          "NAXIS   =                    2",
          "NAXIS1  =                    3",
          "NAXIS2  =                    2",
          "BSCALE  =                    2 / scale",
          "BZERO   =                   10",
          "ORIGIN  = 'CDS ''HiPS''' / quoted",
        ],
        dv.buffer,
      ),
    );
    expect([img.width, img.height]).toEqual([3, 2]);
    expect([...img.data]).toEqual([12, 14, 16, 18, 20, 22]);
    expect(img.header.get("ORIGIN")).toBe("CDS 'HiPS'");
  });

  it("rejects truncated or implausible files", () => {
    expect(() => readFitsImage(new Uint8Array(100))).toThrow(/truncated header/);
    const bad = fits(
      [
        "SIMPLE  =                    T",
        "BITPIX  =                  -32",
        "NAXIS   =                    2",
        "NAXIS1  =                    4",
        "NAXIS2  =                    4",
      ],
      new ArrayBuffer(0),
    );
    expect(() => readFitsImage(bad)).toThrow(/truncated data/);
  });
});

describe("equirect", () => {
  it("maps the galactic centre and north pole", () => {
    const gc = galacticToEquatorial(0, 0);
    expect(gc.ra).toBeCloseTo(266.405, 2);
    expect(gc.dec).toBeCloseTo(-28.936, 2);
    const ngp = galacticToEquatorial(0, 90);
    expect(ngp.ra).toBeCloseTo(192.859, 2);
    expect(ngp.dec).toBeCloseTo(27.128, 2);
  });

  it("blur keeps a uniform map uniform", () => {
    const W = 64;
    const H = 32;
    const img = new Float32Array(W * H).fill(3);
    blurEquirect(img, W, H, 2);
    for (const v of img) expect(v).toBeCloseTo(3, 4);
  });

  it("downsample averages f×f blocks", () => {
    const img = Float32Array.from([1, 3, 5, 7, 1, 3, 5, 7]); // 4×2
    expect([...downsample(img, 4, 2, 2)]).toEqual([2, 6]);
  });

  it("sRGB transfer functions round-trip", () => {
    for (const x of [0, 0.001, 0.04, 0.2, 0.5, 1]) {
      expect(srgbToLinear(linearToSrgb(x))).toBeCloseTo(x, 6);
    }
    expect(linearToSrgb(2)).toBeCloseTo(1, 12); // clamped
  });
});

describe("tzdata parsers", () => {
  it("parses ISO 6709 coordinates", () => {
    expect(iso6709("+3541", 2)).toBeCloseTo(35 + 41 / 60, 9);
    expect(iso6709("-00345", 3)).toBeCloseTo(-(3 + 45 / 60), 9);
    expect(parseCoords("+353916+1394441").lon).toBeCloseTo(139 + 44 / 60 + 41 / 3600, 9);
    expect(() => parseCoords("3541+13946")).toThrow();
  });

  it("parses zone tables and resolves backward links (chains included)", () => {
    const tab =
      "# comment\nJP\t+353916+1394441\tAsia/Tokyo\t\nAR\t-3436-05827\tAmerica/Argentina/Buenos_Aires\n";
    const map = new Map(parseTab(tab));
    expect(map.get("Asia/Tokyo")).toEqual({ name: "Tokyo", lat: 35.65, lon: 139.74 });
    expect(cityName("America/Argentina/Buenos_Aires")).toBe("Buenos Aires");
    const links = parseBackward("Link\tAsia/Tokyo\tJapan # old\nLink\tJapan\tJST-9\n# x\n");
    expect(resolveLinks(map, links)).toBe(2);
    expect(map.get("JST-9")?.name).toBe("Tokyo");
  });
});

describe("util", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("parses sexagesimal RA/Dec", () => {
    expect(hms("05:35:17.3")).toBeCloseTo(83.822, 3);
    expect(dms("-05:23:28")).toBeCloseTo(-5.391, 3);
    expect(dms("-00:30:00")).toBeCloseTo(-0.5, 9);
    expect(dms("+41:16:09")).toBeCloseTo(41.269, 3);
  });

  it("formats and rounds", () => {
    expect(kib(2048)).toBe("2.0 KiB");
    expect(kib(1536, 0)).toBe("2 KiB");
    expect(r2(1.23456)).toBe(1.23);
  });

  it("lcg is deterministic and in [0, 1)", () => {
    const a = lcg(42);
    const b = lcg(42);
    for (let i = 0; i < 100; i++) {
      const x = a();
      expect(x).toBe(b());
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
    }
  });

  it("softFail downgrades only download errors, and nothing under STRICT=1", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const dl = new DownloadError("https://x.test/", new Error("HTTP 503"));
    expect(() => softFail(dl, true, "skipped")).not.toThrow();
    expect(warn).toHaveBeenCalledOnce();
    expect(() => softFail(new TypeError("bug"), true, "skipped")).toThrow(TypeError);
    expect(() => softFail(dl, false, "skipped")).toThrow(DownloadError);
    vi.stubEnv("STRICT", "1");
    expect(() => softFail(dl, true, "skipped")).toThrow(DownloadError);
  });
});
