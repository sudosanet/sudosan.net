/**
 * sudosan-data-cron (SPEC §8, §10): Cron Triggers → KV `SKYDATA`.
 *   "0 *\/2 * * *"  satellites: CelesTrak GP groups → `sats:{group}` (SatGroupRecord)
 *   "17 3 * * *"   comets: MPC CometEls.txt → `comets` (CometsResponse)
 * Failures keep the last good value and are logged (Workers Logs).
 */
import {
  celestrakUrl,
  parseCelestrakGroup,
  RAW_GROUPS,
  rawGroupRecordText,
  SAT_MIN_REFETCH_MS,
  USER_AGENT,
} from "../../../src/lib/feeds/celestrak.ts";
import { COMETS_KEY, type FeedMeta, isFresh, satKey } from "../../../src/lib/feeds/merge.ts";
import {
  COMET_MIN_REFETCH_MS,
  MPC_COMETELS_URL,
  parseCometEls,
} from "../../../src/lib/feeds/mpc.ts";
import {
  type CometsResponse,
  SAT_GROUPS,
  type SatGroupRecord,
} from "../../../src/sky/data/feeds.ts";

const CRON_SATS = "0 */2 * * *";
const CRON_COMETS = "17 3 * * *";

class HttpError extends Error {
  readonly status: number;
  constructor(url: string, status: number) {
    super(`GET ${url} → HTTP ${status}`);
    this.status = status;
  }
}

async function getText(url: string): Promise<string> {
  const res = await fetch(url, {
    headers: { "User-Agent": USER_AGENT, Accept: "application/json, text/plain" },
  });
  if (res.status !== 200) {
    await res.body?.cancel();
    throw new HttpError(url, res.status);
  }
  return res.text();
}

/** fetchedAt per key from KV list metadata (no large value reads). */
async function fetchedAtByKey(kv: KVNamespace): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const list = await kv.list<FeedMeta>();
  for (const k of list.keys) if (k.metadata?.fetchedAt) out[k.name] = k.metadata.fetchedAt;
  return out;
}

async function putJson(kv: KVNamespace, key: string, value: unknown, meta: FeedMeta) {
  await kv.put(key, JSON.stringify(value), { metadata: meta });
}

async function refreshSats(env: Env, now = Date.now()): Promise<void> {
  const fetched = await fetchedAtByKey(env.SKYDATA);
  for (const group of SAT_GROUPS) {
    const key = satKey(group);
    if (isFresh(fetched[key], now, SAT_MIN_REFETCH_MS)) {
      console.log(`sats:${group} fresh (${fetched[key]}), skipped`);
      continue;
    }
    try {
      const body = await getText(celestrakUrl(group));
      const fetchedAt = new Date(now).toISOString();
      if (RAW_GROUPS.includes(group)) {
        // Verbatim (CPU budget): cheap validation only, see rawGroupRecordText.
        const { text, count } = rawGroupRecordText(body, group, fetchedAt);
        await env.SKYDATA.put(key, text, { metadata: { fetchedAt, count } satisfies FeedMeta });
        console.log(`sats:${group} stored ${count} (raw)`);
      } else {
        const omm = parseCelestrakGroup(body, group);
        // Key order matters: readers check `{"group":…,"fetchedAt":…,"omm":[…]}` textually.
        const rec: SatGroupRecord = { group, fetchedAt, omm };
        await putJson(env.SKYDATA, key, rec, { fetchedAt, count: omm.length });
        console.log(`sats:${group} stored ${omm.length}`);
      }
    } catch (err) {
      console.error(`sats:${group} failed, keeping last good: ${(err as Error).message}`);
      // CelesTrak: 301/403/404 will not change on retry and count towards an IP block.
      // Stop this run instead of hitting the remaining groups.
      if (err instanceof HttpError && [301, 403, 404].includes(err.status)) return;
    }
  }
}

async function refreshComets(env: Env, now = Date.now()): Promise<void> {
  const fetched = await fetchedAtByKey(env.SKYDATA);
  if (isFresh(fetched[COMETS_KEY], now, COMET_MIN_REFETCH_MS)) {
    console.log(`comets fresh (${fetched[COMETS_KEY]}), skipped`);
    return;
  }
  try {
    const comets = parseCometEls(await getText(MPC_COMETELS_URL), new Date(now));
    if (comets.length === 0) throw new Error("no valid comet lines");
    const fetchedAt = new Date(now).toISOString();
    const rec: CometsResponse = { fetchedAt, comets };
    await putJson(env.SKYDATA, COMETS_KEY, rec, { fetchedAt, count: comets.length });
    console.log(`comets stored ${comets.length}`);
  } catch (err) {
    console.error(`comets failed, keeping last good: ${(err as Error).message}`);
  }
}

export default {
  async scheduled(controller, env, ctx) {
    if (controller.cron === CRON_SATS) ctx.waitUntil(refreshSats(env, controller.scheduledTime));
    else if (controller.cron === CRON_COMETS)
      ctx.waitUntil(refreshComets(env, controller.scheduledTime));
    else console.error(`unknown cron "${controller.cron}"`);
  },
  // Status only; HTTP never triggers upstream fetches.
  async fetch(request, env) {
    if (new URL(request.url).pathname !== "/status")
      return new Response("Not found", { status: 404 });
    return Response.json(await fetchedAtByKey(env.SKYDATA), {
      headers: { "Cache-Control": "no-store" },
    });
  },
} satisfies ExportedHandler<Env>;
