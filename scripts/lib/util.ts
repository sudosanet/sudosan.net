/**
 * Small helpers shared by the build-time scripts.
 */
import { type ParseArgsConfig, parseArgs } from "node:util";

/**
 * Parse `process.argv` flags with node:util parseArgs. Unknown flags are an error, so a typo
 * (`--refrsh`) fails loudly instead of being ignored.
 */
export function cliArgs<const T extends NonNullable<ParseArgsConfig["options"]>>(options: T) {
  return parseArgs({ options, allowPositionals: false, strict: true }).values;
}

/** Human-readable size: `12.3 KiB`. */
export const kib = (bytes: number, digits = 1) => `${(bytes / 1024).toFixed(digits)} KiB`;

/** Round to 2 decimals (compact JSON coordinates). */
export const r2 = (n: number) => Math.round(n * 100) / 100;

/** Deterministic PRNG (32-bit LCG, Numerical Recipes constants) → [0, 1). */
export function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

/** Equatorial unit vector (x → RA 0h, z → north pole) from RA/Dec in radians. */
export function raDecToVec(ra: number, dec: number): [number, number, number] {
  const c = Math.cos(dec);
  return [c * Math.cos(ra), c * Math.sin(ra), Math.sin(dec)];
}

/** A failure to reach or download from a remote source (as opposed to a bug in the script). */
export class DownloadError extends Error {
  constructor(url: string, cause: unknown) {
    super(`GET ${url}: ${cause instanceof Error ? cause.message : String(cause)}`, { cause });
    this.name = "DownloadError";
  }
}

/**
 * `--soft` handling for optional build inputs: a DownloadError is downgraded to a warning (the
 * build continues without the input), any other error — or any error at all with STRICT=1,
 * as in the CI deploy job — is rethrown.
 */
export function softFail(err: unknown, soft: boolean, warning: string): void {
  const strict = process.env.STRICT === "1";
  if (soft && !strict && err instanceof DownloadError) {
    console.warn(`${warning} (${err.message})`);
    return;
  }
  throw err;
}
