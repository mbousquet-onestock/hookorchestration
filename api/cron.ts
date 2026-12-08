// GET /api/cron → scheduled jobs, called every 15 minutes by .github/workflows/scheduled-jobs.yml (works on every
// Vercel plan; Vercel Cron on the Hobby plan only allows one run per day and makes the deployment fail otherwise).
// A job is a document of the "jobs" collection of a site (api/data.ts):
//   { id, name, action, schedule: { enabled, days, times, timezone }, params?, lastRun? }
// Each scheduled time of the last 20 minutes is run once (recorded in schedule_runs), for the sites with a OneStock
// connection. The caller sends "Authorization: Bearer <CRON_SECRET>"; any other call is refused.
import { ready } from './_lib/db.js';
import { handle, HttpError, json, Tenant } from './_lib/http.js';
import { purgeCalls } from './_lib/hook-log.js';
import { Schedule, slotsBetween } from '../services/schedule.js';

const WINDOW_MS = 20 * 60_000;

type Job = { id: string; name: string; action: string; schedule?: Schedule; params?: Record<string, unknown> };

/** Actions a job can run. Add the actions of your extension here. */
const ACTIONS: Record<string, (t: Tenant, job: Job) => Promise<Record<string, unknown>>> = {};

export const GET = handle(async (req) => {
  const secret = process.env.CRON_SECRET;
  if (!secret) throw new HttpError(500, 'CRON_SECRET is not set');
  if (req.headers.get('authorization') !== `Bearer ${secret}`) throw new HttpError(401, 'Unauthorized');

  const db = await ready();
  const now = new Date();
  const from = new Date(now.getTime() - WINDOW_MS);
  const rows = await db<{ env: string; site_id: string; data: Job }[]>`
    select d.env, d.site_id, d.data from app_data d
    join tenant_config c on c.env = d.env and c.site_id = d.site_id
    where d.collection = 'jobs' and c.api_password_enc is not null and (d.data -> 'schedule' ->> 'enabled') = 'true'
    order by d.env, d.site_id, d.position nulls last`;

  const report: { site: string; job: string; slot: string; result: unknown }[] = [];
  for (const row of rows) {
    const job = row.data;
    const t = { env: row.env, siteId: row.site_id };
    for (const slot of slotsBetween(job.schedule!, from, now)) {
      // Claims the slot: a time already claimed (previous or concurrent call) is skipped.
      const claimed = await db`
        insert into schedule_runs (env, site_id, job_id, slot) values (${t.env}, ${t.siteId}, ${job.id}, ${slot.key})
        on conflict do nothing returning slot`;
      if (!claimed.length) continue;
      let lastRun: Record<string, unknown>;
      try {
        const action = ACTIONS[job.action];
        if (!action) throw new Error(`Unknown action ${job.action}`);
        lastRun = { at: now.toISOString(), ok: true, ...(await action(t, job)) };
      } catch (e) {
        lastRun = { at: now.toISOString(), ok: false, error: (e as Error).message.slice(0, 300) };
      }
      await db`
        update app_data set data = data || ${db.json({ lastRun } as never)}, updated_at = now()
        where env = ${t.env} and site_id = ${t.siteId} and collection = 'jobs' and id = ${job.id}`;
      report.push({ site: `${t.env}/${t.siteId}`, job: job.id, slot: slot.key, result: lastRun });
    }
  }
  await db`delete from schedule_runs where created_at < now() - interval '30 days'`;
  // Retention of the traced hook calls (settings.hook.retentionDays of each site, 30 days by default).
  const purgedCalls = await purgeCalls();
  return json({ ok: true, at: now.toISOString(), runs: report, purgedCalls });
});
