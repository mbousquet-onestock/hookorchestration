// Trace of the sourcing hook calls (table hook_calls) and the hook configuration of a site, cached in memory so that
// the hook does not read the database on every call (OneStock expects an answer within 1 second).
import { decrypt } from './crypto.js';
import { ready } from './db.js';
import type { Tenant } from './http.js';
import { HookSettings, hookSettings, type Decision } from './sourcing.js';

const CACHE_MS = 30_000;
/** Longest wait for the configuration when none is cached: OneStock gives the hook 1 second in all. */
const CONFIG_TIMEOUT_MS = 500;
const MAX_BODY_CHARS = 256 * 1024;

type HookConfig = { settings: HookSettings; secret: string | null };
type Entry = { at: number; value?: HookConfig; loading?: Promise<HookConfig> };
const cache = new Map<string, Entry>();

async function readConfig(t: Tenant): Promise<HookConfig> {
  const db = await ready();
  const rows = await db<{ settings: Record<string, unknown>; hook_secret_enc: string | null }[]>`
    select settings, hook_secret_enc from tenant_config where env = ${t.env} and site_id = ${t.siteId}`;
  const r = rows[0];
  return { settings: hookSettings(r?.settings?.hook), secret: r?.hook_secret_enc ? decrypt(r.hook_secret_enc) : null };
}

/**
 * Hook settings and secret of a site (defaults when the site has no configuration), kept 30 s in memory. Once
 * loaded, an expired value is still used while it is reloaded in the background, so that a slow database never
 * delays the answer. Without any cached value, the read is abandoned after 500 ms (the call then fails, see
 * hook-run.ts).
 */
export function hookConfig(t: Tenant): Promise<HookConfig> {
  const key = `${t.env}/${t.siteId}`;
  const e: Entry = cache.get(key) ?? { at: 0 };
  cache.set(key, e);
  if (!e.loading && Date.now() - e.at >= CACHE_MS) {
    e.loading = readConfig(t)
      .then((v) => Object.assign(e, { value: v, at: Date.now() }).value!)
      .finally(() => (e.loading = undefined));
    e.loading.catch((err) => console.error('Hook configuration not read', err));
  }
  if (e.value) return Promise.resolve(e.value);
  return Promise.race([
    e.loading!,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Configuration read timed out')), CONFIG_TIMEOUT_MS)),
  ]);
}

/** Forgets the cached configuration of a site (after a change in the settings). */
export const forgetHookConfig = (t: Tenant) => void cache.delete(`${t.env}/${t.siteId}`);

export type HookCall = {
  source: 'onestock' | 'test';
  hookName?: string;
  orderId?: string;
  rulesetId?: string;
  ruleIndex?: number;
  httpStatus: number;
  outcome: string;
  signature: string;
  durationMs: number;
  candidatesIn?: number;
  candidatesOut?: number;
  selectedEndpoint?: string | null;
  error?: string;
  requestHeaders?: Record<string, string>;
  requestBody: string;
  responseBody: string;
  decision?: Decision | null;
};

const cut = (s: string) => (s.length > MAX_BODY_CHARS ? `${s.slice(0, MAX_BODY_CHARS)}\n… [truncated, ${s.length} characters]` : s);

export async function logCall(t: Tenant, c: HookCall): Promise<number> {
  const db = await ready();
  const rows = await db<{ id: string }[]>`
    insert into hook_calls (env, site_id, source, hook_name, order_id, ruleset_id, rule_index, http_status, outcome, signature,
      duration_ms, candidates_in, candidates_out, selected_endpoint, error, request_headers, request_body, response_body, decision)
    values (${t.env}, ${t.siteId}, ${c.source}, ${c.hookName ?? null}, ${c.orderId ?? null}, ${c.rulesetId ?? null}, ${c.ruleIndex ?? null},
      ${c.httpStatus}, ${c.outcome}, ${c.signature}, ${Math.round(c.durationMs * 10) / 10}, ${c.candidatesIn ?? null}, ${c.candidatesOut ?? null},
      ${c.selectedEndpoint ?? null}, ${c.error?.slice(0, 1000) ?? null}, ${c.requestHeaders ? db.json(c.requestHeaders) : null},
      ${cut(c.requestBody)}, ${cut(c.responseBody)}, ${c.decision ? db.json(c.decision as never) : null})
    returning id`;
  return Number(rows[0].id);
}

/** Deletes the calls older than the retention of each site (30 days without configuration). */
export async function purgeCalls(): Promise<number> {
  const db = await ready();
  const r = await db`
    delete from hook_calls h
    where h.created_at < now() - make_interval(days => coalesce((
      select case when (c.settings -> 'hook' ->> 'retentionDays') ~ '^[0-9]+$' then (c.settings -> 'hook' ->> 'retentionDays')::int end
      from tenant_config c where c.env = h.env and c.site_id = h.site_id), 30))`;
  return r.count;
}
