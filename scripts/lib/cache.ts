/**
 * Download helper for the build-time data pipeline. Third-party data is
 * untrusted: it is stored under .cache/data/ and only ever parsed as data.
 */
import { existsSync, statSync } from "node:fs";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const CACHE_DIR = join(ROOT, ".cache", "data");

/** Whole-request timeout (headers + body). Generous: the largest inputs are tens of MB. */
const DEFAULT_TIMEOUT_MS = 5 * 60_000;

export interface DownloadOptions {
  /** Re-download even if cached. */
  refresh?: boolean;
  /** Never re-download a cached copy younger than this, even with `refresh` (usage policies). */
  minRefetchMs?: number;
  headers?: Record<string, string>;
  timeoutMs?: number;
}

/**
 * Fetch `url` into .cache/data/<name> (reused unless `refresh`). Returns the bytes.
 * Writes to a temporary file and renames it, so an interrupted download never leaves a
 * truncated cache entry behind.
 */
export async function cachedDownload(
  url: string,
  name: string,
  opts: boolean | DownloadOptions = false,
): Promise<Buffer> {
  const o: DownloadOptions = typeof opts === "boolean" ? { refresh: opts } : opts;
  const path = join(CACHE_DIR, name);
  if (existsSync(path)) {
    const young =
      o.minRefetchMs !== undefined && Date.now() - statSync(path).mtimeMs < o.minRefetchMs;
    if (!o.refresh || young) return readFile(path);
  }
  await mkdir(dirname(path), { recursive: true });
  console.log(`download ${url}`);
  const res = await fetch(url, {
    redirect: "follow",
    headers: o.headers,
    signal: AbortSignal.timeout(o.timeoutMs ?? DEFAULT_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`GET ${url} → ${res.status} ${res.statusText}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const tmp = `${path}.${process.pid}.tmp`;
  try {
    await writeFile(tmp, buf);
    await rename(tmp, path);
  } finally {
    await rm(tmp, { force: true });
  }
  return buf;
}

/** mtime of a cached file (when it was downloaded). */
export const cachedAt = (name: string): Date => statSync(join(CACHE_DIR, name)).mtime;

export const wantRefresh = process.argv.includes("--refresh");
