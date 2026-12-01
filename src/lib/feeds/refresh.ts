/**
 * Cron refresh of the runtime feeds (SPEC §8, §10), run by the site Worker's `scheduled`
 * handler (src/worker.ts):
 *   "0 *\/2 * * *"  satellites: CelesTrak GP groups → KV `sats:{group}` (SatGroupRecord)
 *   "17 3 * * *"   comets: MPC CometEls.txt → KV `comets` (CometsResponse)
 * A failed source keeps its last good value and is logged (Workers Logs); the run still
 * rejects at the end so the invocation shows as failed in the Cron Events dashboard.
 */
import {
  celestrakUrl,
  parseCelestrakGroup,
  RAW_GROUPS,
  rawGroupRecordText,
  SAT_MIN_REFETCH_MS,
  USER_AGENT,
} from "./celestrak.ts";
import { COMETS_KEY, type FeedMeta, isFresh, satKey } from "./merge.ts";
import { COMET_MIN_REFETCH_MS, MPC_COMETELS_URL, parseCometEls } from "./mpc.ts";
import { type CometsResponse, SAT_GROUPS, type SatGroupRecord } from "./types.ts";

export const CRON_SATS = "0 */2 * * *";
export const CRON_COMETS = "17 3 * * *";

/** Per-request upstream timeout (Starlink is ~5 MB). */
export const FETCH_TIMEOUT_MS = 30_000;
/** Wait before the single retry of a transient failure (5xx, network, timeout). */
export const RETRY_DELAY_MS = 10_000;

export class HttpError extends Error {
  readonly status: number;
  constructor(url: string, status: number) {
    super(`GET ${url} → HTTP ${status}`);
    this.status = status;
  }
}

/** CelesTrak: these will not change on retry and count towards an IP block. */
const FATAL_STATUS = [301, 403, 404];

/** Injectable I/O (tests). */
export interface RefreshDeps {
  kv: KVNamespace;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  timeoutMs?: number;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function isTransient(err: unknown): boolean {
  if (err instanceof HttpError) return err.status >= 500 || err.status === 429;
  return true; // network error, timeout (AbortSignal), truncated body
}

/** GET `url` as text; one delayed retry on a transient failure, never on 301/403/404. */
export async function getText(url: string, deps: Omit<RefreshDeps, "kv"> = {}): Promise<string> {
  const doFetch = deps.fetch ?? fetch;
  const once = async () => {
    const res = await doFetch(url, {
      headers: { "User-Agent": USER_AGENT, Accept: "application/json, text/plain" },
      signal: AbortSignal.timeout(deps.timeoutMs ?? FETCH_TIMEOUT_MS),
    });
    if (res.status !== 200) {
      await res.body?.cancel();
      throw new HttpError(url, res.status);
    }
    return res.text();
  };
  try {
    return await once();
  } catch (err) {
    if (!isTransient(err)) throw err;
    console.warn(`${(err as Error).message}; retrying once`);
    await (deps.sleep ?? defaultSleep)(RETRY_DELAY_MS);
    return once();
  }
}

/** fetchedAt per key from KV list metadata (no large value reads). */
export async function fetchedAtByKey(kv: KVNamespace): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const list = await kv.list<FeedMeta>();
  for (const k of list.keys) if (k.metadata?.fetchedAt) out[k.name] = k.metadata.fetchedAt;
  return out;
}

/** Refresh stale satellite groups. Resolves to the number of groups that failed. */
export async function refreshSats(deps: RefreshDeps, now = Date.now()): Promise<number> {
  const { kv } = deps;
  const fetched = await fetchedAtByKey(kv);
  let failed = 0;
  for (const group of SAT_GROUPS) {
    const key = satKey(group);
    if (isFresh(fetched[key], now, SAT_MIN_REFETCH_MS)) {
      console.log(`sats:${group} fresh (${fetched[key]}), skipped`);
      continue;
    }
    try {
      const body = await getText(celestrakUrl(group), deps);
      const fetchedAt = new Date(now).toISOString();
      if (RAW_GROUPS.includes(group)) {
        // Verbatim (CPU budget): cheap validation only, see rawGroupRecordText.
        const { text, count } = rawGroupRecordText(body, group, fetchedAt);
        await kv.put(key, text, { metadata: { fetchedAt, count } satisfies FeedMeta });
        console.log(`sats:${group} stored ${count} (raw)`);
      } else {
        const omm = parseCelestrakGroup(body, group);
        // Key order matters: readers check `{"group":…,"fetchedAt":…,"omm":[…]}` textually.
        const rec: SatGroupRecord = { group, fetchedAt, omm };
        await kv.put(key, JSON.stringify(rec), {
          metadata: { fetchedAt, count: omm.length } satisfies FeedMeta,
        });
        console.log(`sats:${group} stored ${omm.length}`);
      }
    } catch (err) {
      failed++;
      console.error(`sats:${group} failed, keeping last good: ${(err as Error).message}`);
      // Stop this run instead of hitting the remaining groups.
      if (err instanceof HttpError && FATAL_STATUS.includes(err.status)) break;
    }
  }
  return failed;
}

/** Refresh the comet list if stale. Resolves to the number of failures (0 or 1). */
export async function refreshComets(deps: RefreshDeps, now = Date.now()): Promise<number> {
  const { kv } = deps;
  const fetched = await fetchedAtByKey(kv);
  if (isFresh(fetched[COMETS_KEY], now, COMET_MIN_REFETCH_MS)) {
    console.log(`comets fresh (${fetched[COMETS_KEY]}), skipped`);
    return 0;
  }
  try {
    const comets = parseCometEls(await getText(MPC_COMETELS_URL, deps), new Date(now));
    if (comets.length === 0) throw new Error("no valid comet lines");
    const fetchedAt = new Date(now).toISOString();
    const rec: CometsResponse = { fetchedAt, comets };
    await kv.put(COMETS_KEY, JSON.stringify(rec), {
      metadata: { fetchedAt, count: comets.length } satisfies FeedMeta,
    });
    console.log(`comets stored ${comets.length}`);
    return 0;
  } catch (err) {
    console.error(`comets failed, keeping last good: ${(err as Error).message}`);
    return 1;
  }
}

/** Dispatch one cron invocation; rejects when any source failed (old values are kept). */
export async function runScheduled(cron: string, deps: RefreshDeps, now: number): Promise<void> {
  let failed: number;
  if (cron === CRON_SATS) failed = await refreshSats(deps, now);
  else if (cron === CRON_COMETS) failed = await refreshComets(deps, now);
  else throw new Error(`unknown cron "${cron}"`);
  if (failed > 0) throw new Error(`${cron}: ${failed} source(s) failed, last good values kept`);
}
