/**
 * Local dev: fill the LOCAL wrangler KV `SKYDATA` with real CelesTrak + MPC data,
 * using the same parsers as workers/data-cron.
 *
 *   pnpm data:seed [--refresh] [--persist-to <dir>]
 *
 * Serve the built site against this state with
 *   wrangler dev -c dist/server/wrangler.json --persist-to "$PWD/.wrangler/state"
 * (without --persist-to, wrangler uses dist/server/.wrangler/state, which stays empty).
 *
 * Downloads are cached in .cache/data/feeds/ and CelesTrak is never re-fetched
 * within 2 h (their usage policy), even with --refresh.
 */
import { spawnSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import {
  celestrakUrl,
  parseCelestrakGroup,
  RAW_GROUPS,
  rawGroupRecordText,
  SAT_MIN_REFETCH_MS,
  USER_AGENT,
} from "../../src/lib/feeds/celestrak.ts";
import { COMETS_KEY, type FeedMeta, satKey } from "../../src/lib/feeds/merge.ts";
import { MPC_COMETELS_URL, parseCometEls } from "../../src/lib/feeds/mpc.ts";
import type { CometsResponse, SatGroupRecord } from "../../src/sky/data/feeds.ts";
import { SAT_GROUPS } from "../../src/sky/data/feeds.ts";
import { CACHE_DIR, ROOT, wantRefresh } from "../lib/cache.ts";

const FEEDS_DIR = join(CACHE_DIR, "feeds");
const persistIdx = process.argv.indexOf("--persist-to");
const persistTo = persistIdx > 0 ? process.argv[persistIdx + 1] : undefined;

/** Download `url` to the cache unless a copy younger than `minAgeMs` exists. */
async function download(url: string, name: string, minAgeMs: number, refresh: boolean) {
  const path = join(FEEDS_DIR, name);
  if (existsSync(path)) {
    const age = Date.now() - statSync(path).mtimeMs;
    if (age < minAgeMs || !refresh)
      return { text: await readFile(path, "utf8"), mtime: statSync(path).mtime };
  }
  await mkdir(FEEDS_DIR, { recursive: true });
  console.log(`download ${url}`);
  const res = await fetch(url, { headers: { "User-Agent": USER_AGENT } });
  if (res.status !== 200) throw new Error(`GET ${url} → HTTP ${res.status}`);
  const text = await res.text();
  await writeFile(path, text);
  return { text, mtime: new Date() };
}

const tmp = await mkdtemp(join(tmpdir(), "sudosan-seed-"));

function kvPut(key: string, file: string, meta: FeedMeta) {
  const args = ["kv", "key", "put", key, "--path", file, "--binding", "SKYDATA", "--local"];
  args.push("--metadata", JSON.stringify(meta), "-c", join(ROOT, "wrangler.jsonc"));
  if (persistTo) args.push("--persist-to", persistTo);
  const r = spawnSync(join(ROOT, "node_modules", ".bin", "wrangler"), args, {
    cwd: ROOT,
    stdio: ["ignore", "ignore", "inherit"],
  });
  if (r.status !== 0) throw new Error(`wrangler kv key put ${key} failed (${r.status})`);
}

async function put(key: string, value: unknown, meta: FeedMeta) {
  const json = typeof value === "string" ? value : JSON.stringify(value);
  const file = join(tmp, `${key.replace(/[^a-z0-9]/gi, "_")}.json`);
  await writeFile(file, json);
  kvPut(key, file, meta);
  const gz = gzipSync(json).length;
  console.log(`${key}: ${meta.count} records, ${json.length} B (${gz} B gz)`);
}

let failed = false;
try {
  for (const group of SAT_GROUPS) {
    try {
      const { text, mtime } = await download(
        celestrakUrl(group),
        `celestrak-${group}.json`,
        SAT_MIN_REFETCH_MS,
        wantRefresh,
      );
      const fetchedAt = mtime.toISOString();
      if (RAW_GROUPS.includes(group)) {
        // Same verbatim path as workers/data-cron (no full parse).
        const raw = rawGroupRecordText(text, group, fetchedAt);
        await put(satKey(group), raw.text, { fetchedAt, count: raw.count });
      } else {
        const omm = parseCelestrakGroup(text, group);
        const rec: SatGroupRecord = { group, fetchedAt, omm };
        await put(satKey(group), rec, { fetchedAt, count: omm.length });
      }
    } catch (err) {
      failed = true;
      console.error(`sats:${group}: ${(err as Error).message}`);
      if (/HTTP (301|403|404)/.test((err as Error).message)) break; // don't hammer CelesTrak
    }
  }
  try {
    const { text, mtime } = await download(MPC_COMETELS_URL, "CometEls.txt", 0, wantRefresh);
    const comets = parseCometEls(text, new Date());
    const fetchedAt = mtime.toISOString();
    const rec: CometsResponse = { fetchedAt, comets };
    await put(COMETS_KEY, rec, { fetchedAt, count: comets.length });
  } catch (err) {
    failed = true;
    console.error(`comets: ${(err as Error).message}`);
  }
} finally {
  await rm(tmp, { recursive: true, force: true });
}
if (failed) process.exitCode = 1;
