/**
 * Run the KTX-Software `ktx` CLI (pinned v4.4.2) for build-time texture encoding.
 * Uses a local `ktx` on PATH if it reports the pinned version; otherwise runs the
 * official Linux release binaries inside a throwaway Docker container
 * (debian:bookworm-slim, --network none, only the work dir mounted).
 * The release tarball is cached under .cache/data/ktx-software/ and its SHA-1 is
 * checked against the value published next to it on GitHub.
 */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { CACHE_DIR, cachedDownload } from "./cache.ts";

const run = promisify(execFile);

export const KTX_VERSION = "4.4.2";
const RELEASE = `https://github.com/KhronosGroup/KTX-Software/releases/download/v${KTX_VERSION}`;
const DOCKER_IMAGE = "debian:bookworm-slim";

async function localKtxOk(): Promise<boolean> {
  try {
    const { stdout } = await run("ktx", ["--version"]);
    return stdout.includes(`v${KTX_VERSION}`);
  } catch {
    return false;
  }
}

async function dockerKtxDir(): Promise<string> {
  const { stdout } = await run("docker", ["version", "--format", "{{.Server.Arch}}"]);
  const arch = stdout.trim() === "arm64" ? "arm64" : "x86_64";
  const base = `KTX-Software-${KTX_VERSION}-Linux-${arch}`;
  const dir = join(CACHE_DIR, "ktx-software");
  const extracted = join(dir, base);
  if (existsSync(join(extracted, "bin", "ktx"))) return extracted;
  const tarball = await cachedDownload(
    `${RELEASE}/${base}.tar.bz2`,
    `ktx-software/${base}.tar.bz2`,
  );
  const sha1 = (
    await cachedDownload(`${RELEASE}/${base}.tar.bz2.sha1`, `ktx-software/${base}.sha1`)
  )
    .toString("utf8")
    .trim()
    .split(/\s+/)[0];
  const got = createHash("sha1").update(tarball).digest("hex");
  if (got !== sha1) throw new Error(`KTX-Software tarball SHA-1 mismatch: ${got} ≠ ${sha1}`);
  await mkdir(dir, { recursive: true });
  await run("tar", ["-xjf", join(dir, `${base}.tar.bz2`), "-C", dir]);
  return extracted;
}

/**
 * `ktx create …args` with all file paths relative to `workDir`.
 * Returns the tool's stdout.
 */
export async function ktxCreate(workDir: string, args: string[]): Promise<string> {
  if (await localKtxOk()) {
    const { stdout } = await run("ktx", ["create", ...args], { cwd: workDir, maxBuffer: 1 << 26 });
    return stdout;
  }
  const ktxDir = await dockerKtxDir();
  const { stdout } = await run(
    "docker",
    [
      "run",
      "--rm",
      "--network",
      "none",
      ...(process.getuid && process.getgid
        ? ["--user", `${process.getuid()}:${process.getgid()}`]
        : []),
      "-v",
      `${ktxDir}:/ktx:ro`,
      "-v",
      `${workDir}:/work`,
      "-w",
      "/work",
      "-e",
      "LD_LIBRARY_PATH=/ktx/lib",
      DOCKER_IMAGE,
      "/ktx/bin/ktx",
      "create",
      ...args,
    ],
    { maxBuffer: 1 << 26 },
  );
  return stdout;
}
