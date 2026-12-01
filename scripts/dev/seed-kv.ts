/**
 * Local dev: fill the LOCAL wrangler KV `SKYDATA` with real CelesTrak + MPC data,
 * using the same parsers as the cron refresh (src/lib/feeds/refresh.ts).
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
import { mkdtemp, rm, writeFile } from "node:fs/promises";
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
import type { CometsResponse, SatGroupRecord } from "../../src/lib/feeds/types.ts";
import { SAT_GROUPS } from "../../src/lib/feeds/types.ts";
import { cachedAt, cachedDownload, ROOT, wantRefresh } from "../lib/cache.ts";
import { cliArgs } from "../lib/util.ts";

const { "persist-to": persistTo } = cliArgs({
  refresh: { type: "boolean" },
  "persist-to": { type: "string" },
});

/** Download `url` to .cache/data/feeds/ unless a copy younger than `minRefetchMs` exists. */
async function download(url: string, name: string, minRefetchMs: number, refresh: boolean) {
  const file = `feeds/${name}`;
  const buf = await cachedDownload(url, file, {
    refresh,
    minRefetchMs,
    headers: { "User-Agent": USER_AGENT },
  });
  return { text: buf.toString("utf8"), mtime: cachedAt(file) };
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
        // Same verbatim path as the cron refresh (no full parse).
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
      if (/→ (301|403|404)\b/.test((err as Error).message)) break; // don't hammer CelesTrak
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
