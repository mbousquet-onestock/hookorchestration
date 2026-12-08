// Trace of the sourcing hook calls, in one route to keep few serverless functions:
// GET    /api/calls?resource=list&outcome=&source=&q=&before=&limit=   → { calls: [...], next }  (newest first, no payloads)
// GET    /api/calls?resource=detail&id=                               → { call }                (payloads, decision)
// GET    /api/calls?resource=stats&hours=24                           → { stats }               (volume, errors, durations)
// POST   /api/calls?resource=test   { payload }                       → runs the hook on a payload (no signature, traced as "test")
// DELETE /api/calls                                                   → deletes the traced calls of the site (settings key)
// GET with envs=all: calls of the site in every environment (setting "Show the calls of every environment").
import { ready } from './_lib/db.js';
import { runHook } from './_lib/hook-run.js';
import { body, handle, HttpError, json, requireAdmin, tenantOf } from './_lib/http.js';

const resource = (req: Request) => new URL(req.url).searchParams.get('resource') || '';
const OUTCOMES = ['selected', 'no_match', 'no_candidate', 'fail_open', 'fail_closed', 'rejected', 'invalid_request'];
const SUMMARY = 'id, env, site_id, created_at, source, hook_name, order_id, ruleset_id, rule_index, http_status, outcome, signature, duration_ms, candidates_in, candidates_out, selected_endpoint, error';

export const GET = handle(async (req) => {
  const t = tenantOf(req);
  const p = new URL(req.url).searchParams;
  const db = await ready();
  // Environment filter: the current one, or every environment of the site with envs=all.
  // With envs=all, the calls that could not be attributed to a site (site "_unknown", see api/hook.ts) are included.
  const all = p.get('envs') === 'all';
  const envFilter = all ? db`site_id in ${db([t.siteId, '_unknown'])}` : db`env = ${t.env} and site_id = ${t.siteId}`;
  switch (resource(req)) {
    case 'list': {
      const outcomes = (p.get('outcome') || '').split(',').filter(Boolean);
      if (outcomes.some((o) => !OUTCOMES.includes(o))) throw new HttpError(400, 'Invalid outcome');
      const source = p.get('source') || '';
      if (source && source !== 'onestock' && source !== 'test') throw new HttpError(400, 'Invalid source');
      const q = (p.get('q') || '').trim().slice(0, 100);
      const before = p.get('before');
      if (before && !/^\d{1,18}$/.test(before)) throw new HttpError(400, 'Invalid cursor');
      const limit = Math.min(Math.max(Number(p.get('limit')) || 50, 1), 200);
      const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      const rows = await db`
        select ${db.unsafe(SUMMARY)} from hook_calls
        where ${envFilter}
          ${outcomes.length ? db`and outcome in ${db(outcomes)}` : db``}
          ${source ? db`and source = ${source}` : db``}
          ${q ? db`and (order_id ilike ${like} or selected_endpoint ilike ${like} or hook_name ilike ${like} or ruleset_id ilike ${like})` : db``}
          ${before ? db`and id < ${before}` : db``}
        order by id desc limit ${limit + 1}`;
      const calls = rows.slice(0, limit).map((r) => ({ ...r, id: Number(r.id) }));
      return json({ calls, next: rows.length > limit ? calls[calls.length - 1].id : null });
    }
    case 'detail': {
      const id = p.get('id') || '';
      if (!/^\d{1,18}$/.test(id)) throw new HttpError(400, 'Invalid id');
      const rows = await db`
        select ${db.unsafe(SUMMARY)}, request_headers, request_body, response_body, decision
        from hook_calls where ${envFilter} and id = ${id}`;
      if (!rows.length) throw new HttpError(404, 'Call not found');
      return json({ call: { ...rows[0], id: Number(rows[0].id) } });
    }
    case 'stats': {
      const hours = Math.min(Math.max(Number(p.get('hours')) || 24, 1), 24 * 90);
      const rows = await db`
        select count(*)::int as total,
          count(*) filter (where source = 'onestock')::int as onestock,
          count(*) filter (where http_status <> 200 or outcome in ('fail_open', 'fail_closed'))::int as errors,
          count(*) filter (where outcome = 'selected')::int as selected,
          count(*) filter (where outcome in ('no_match', 'no_candidate'))::int as no_match,
          count(*) filter (where duration_ms > 1000)::int as over_1s,
          coalesce(avg(duration_ms), 0)::float as avg_ms,
          coalesce(percentile_cont(0.5) within group (order by duration_ms), 0)::float as p50_ms,
          coalesce(percentile_cont(0.95) within group (order by duration_ms), 0)::float as p95_ms,
          coalesce(max(duration_ms), 0)::float as max_ms,
          max(created_at) as last_at
        from hook_calls
        where ${envFilter} and created_at > now() - make_interval(hours => ${hours})`;
      return json({ stats: { hours, ...rows[0] } });
    }
  }
  throw new HttpError(400, 'Unknown resource');
});

export const POST = handle(async (req) => {
  const t = tenantOf(req);
  if (resource(req) !== 'test') throw new HttpError(400, 'Unknown resource');
  const b = await body<{ payload?: unknown; hookName?: string }>(req);
  if (!b.payload || typeof b.payload !== 'object' || Array.isArray(b.payload)) throw new HttpError(400, 'payload must be a JSON object');
  const raw = JSON.stringify(b.payload);
  if (raw.length > 1024 * 1024) throw new HttpError(413, 'Payload too large');
  const headers = new Headers({ 'content-type': 'application/json', 'user-agent': 'extension-test' });
  if (typeof b.hookName === 'string' && b.hookName.trim()) headers.set('onestock-hook-name', b.hookName.trim().slice(0, 200));
  const r = await runHook(t, raw, headers, 'test', b.payload);
  const id = await r.logged;
  return json({ id, status: r.status, outcome: r.outcome, durationMs: r.durationMs, response: r.body, decision: r.decision });
});

export const DELETE = handle(async (req) => {
  requireAdmin(req);
  const t = tenantOf(req);
  const db = await ready();
  const r = await db`delete from hook_calls where env = ${t.env} and site_id = ${t.siteId}`;
  return json({ ok: true, deleted: r.count });
});
