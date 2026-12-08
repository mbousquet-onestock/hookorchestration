// Postgres access (Vercel Postgres / Neon: DATABASE_URL or POSTGRES_URL). Tables are created on first use.
//   - tenant_config: OneStock connection and settings of a site (env + site_id); the password is stored encrypted;
//   - app_data:      documents of the extension per site, grouped in collections (see api/data.ts);
//   - item_names:    cache of the item titles (GET /items), 24 hours;
//   - schedule_runs: scheduled times already run (see api/cron.ts), so that a time is never run twice;
//   - hook_calls:    trace of the calls of the sourcing hook (api/hook.ts): payloads, response, duration, decision.
import postgres from 'postgres';
import { HttpError, Tenant } from './http.js';

let client: postgres.Sql | undefined;
let schema: Promise<void> | undefined;

export function sql(): postgres.Sql {
  if (!client) {
    const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
    if (!url) throw new HttpError(500, 'DATABASE_URL is not set');
    const local = /@(localhost|127\.0\.0\.1)[:/]/.test(url);
    client = postgres(url, { ssl: local ? false : 'require', max: 1, prepare: false, idle_timeout: 20 });
  }
  return client;
}

export async function ready(): Promise<postgres.Sql> {
  const db = sql();
  schema ||= (async () => {
    await db`
      create table if not exists tenant_config (
        env text not null,
        site_id text not null,
        api_user text,
        api_password_enc text,
        token text,
        token_at timestamptz,
        settings jsonb not null default '{}'::jsonb,
        hook_secret_enc text,
        updated_at timestamptz not null default now(),
        primary key (env, site_id)
      )`;
    await db`alter table tenant_config add column if not exists hook_secret_enc text`;
    await db`
      create table if not exists app_data (
        env text not null,
        site_id text not null,
        collection text not null,
        id text not null,
        data jsonb not null,
        position integer,
        created_at timestamptz not null default now(),
        updated_at timestamptz not null default now(),
        primary key (env, site_id, collection, id)
      )`;
    await db`
      create table if not exists item_names (
        env text not null,
        site_id text not null,
        item_id text not null,
        lang text not null,
        name text,
        updated_at timestamptz not null default now(),
        primary key (env, site_id, item_id, lang)
      )`;
    await db`
      create table if not exists schedule_runs (
        env text not null,
        site_id text not null,
        job_id text not null,
        slot text not null,
        created_at timestamptz not null default now(),
        primary key (env, site_id, job_id, slot)
      )`;
    await db`
      create table if not exists hook_calls (
        id bigserial primary key,
        env text not null,
        site_id text not null,
        created_at timestamptz not null default now(),
        source text not null,
        hook_name text,
        order_id text,
        ruleset_id text,
        rule_index integer,
        http_status integer not null,
        outcome text not null,
        signature text not null,
        duration_ms real not null,
        candidates_in integer,
        candidates_out integer,
        selected_endpoint text,
        error text,
        request_headers jsonb,
        request_body text,
        response_body text,
        decision jsonb
      )`;
    await db`create index if not exists hook_calls_site_date on hook_calls (env, site_id, created_at desc)`;
  })().catch((e) => {
    schema = undefined;
    throw e;
  });
  await schema;
  return db;
}

/** Settings of the site, free JSON validated by api/config.ts (e.g. lineStatuses, stockPointType…). */
export type SiteSettings = Record<string, unknown> & { stockPointType?: string; hook?: Record<string, unknown> };

export type ConfigRow = {
  api_user: string | null;
  api_password_enc: string | null;
  token: string | null;
  token_at: Date | null;
  settings: SiteSettings;
  hook_secret_enc: string | null;
  updated_at: Date;
};

export async function getConfig(t: Tenant): Promise<ConfigRow | undefined> {
  const db = await ready();
  const rows = await db<ConfigRow[]>`
    select api_user, api_password_enc, token, token_at, settings, hook_secret_enc, updated_at
    from tenant_config where env = ${t.env} and site_id = ${t.siteId}`;
  return rows[0];
}
