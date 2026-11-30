/**
 * Download helper for the build-time data pipeline. Third-party data is
 * untrusted: it is stored under .cache/data/ and only ever parsed as data.
 */
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const CACHE_DIR = join(ROOT, ".cache", "data");

/** Fetch `url` into .cache/data/<name> (reused unless `refresh`). Returns the bytes. */
export async function cachedDownload(url: string, name: string, refresh = false): Promise<Buffer> {
  const path = join(CACHE_DIR, name);
  if (!refresh && existsSync(path)) return readFile(path);
  await mkdir(dirname(path), { recursive: true });
  console.log(`download ${url}`);
  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok) throw new Error(`GET ${url} → ${res.status} ${res.statusText}`);
  const buf = Buffer.from(await res.arrayBuffer());
  await writeFile(path, buf);
  return buf;
}

export const wantRefresh = process.argv.includes("--refresh");
