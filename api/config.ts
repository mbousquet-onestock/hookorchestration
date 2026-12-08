// GET /api/config → connection and settings of the current site (never returns the password).
// PUT /api/config → saves the API user / password, the hook secret and the settings (settings key required).
//   Body: { apiUser?, password?, hookSecret?, settings? } — settings is merged into the saved settings (null removes a
//   key); hookSecret: the hash key of the hook (Hooks Secret manager of OneStock), "" removes it. Never sent back.
import { encrypt } from './_lib/crypto.js';
import { getConfig, ready } from './_lib/db.js';
import { forgetHookConfig } from './_lib/hook-log.js';
import { body, handle, HttpError, json, requireAdmin, tenantOf } from './_lib/http.js';
import { checkHookSettings, hookSettings } from './_lib/sourcing.js';

const MAX_SETTINGS_BYTES = 32 * 1024;

export const GET = handle(async (req) => {
  const t = tenantOf(req);
  const c = await getConfig(t);
  return json({
    env: t.env,
    siteId: t.siteId,
    apiUser: c?.api_user ?? '',
    hasPassword: !!c?.api_password_enc,
    connected: !!c?.token,
    tokenAt: c?.token_at ?? null,
    settings: { ...(c?.settings ?? {}), hook: hookSettings(c?.settings?.hook) },
    hasHookSecret: !!c?.hook_secret_enc,
    updatedAt: c?.updated_at ?? null,
  });
});

/** Validation of the known settings; add the settings of your extension here. */
function checkSettings(s: Record<string, unknown>) {
  if (JSON.stringify(s).length > MAX_SETTINGS_BYTES) throw new HttpError(400, 'Settings too large');
  const hookError = checkHookSettings(s.hook);
  if (hookError) throw new HttpError(400, hookError);
  const type = s.stockPointType;
  if (type !== undefined && type !== null && (typeof type !== 'string' || !/^[\w-]{0,64}$/.test(type))) throw new HttpError(400, 'Invalid stock point type');
}

export const PUT = handle(async (req) => {
  requireAdmin(req);
  const t = tenantOf(req);
  const b = await body<{ apiUser?: string; password?: string; hookSecret?: string; settings?: Record<string, unknown> }>(req);
  if (b.apiUser !== undefined && (typeof b.apiUser !== 'string' || b.apiUser.length > 128)) throw new HttpError(400, 'Invalid user');
  if (b.password !== undefined && (typeof b.password !== 'string' || b.password.length > 256)) throw new HttpError(400, 'Invalid password');
  if (b.hookSecret !== undefined && (typeof b.hookSecret !== 'string' || b.hookSecret.length > 512)) throw new HttpError(400, 'Invalid hook secret');
  if (b.settings !== undefined && (typeof b.settings !== 'object' || b.settings === null || Array.isArray(b.settings))) throw new HttpError(400, 'Invalid settings');
  if (b.settings) checkSettings(b.settings);

  const db = await ready();
  const current = (await getConfig(t))?.settings ?? {};
  const merged: Record<string, unknown> = { ...current };
  for (const [k, v] of Object.entries(b.settings ?? {})) {
    if (v === null) delete merged[k];
    else merged[k] = v;
  }
  const pwd = b.password ? encrypt(b.password) : null;
  const userChanged = b.apiUser !== undefined || !!b.password;
  const secretChanged = b.hookSecret !== undefined;
  const secret = b.hookSecret ? encrypt(b.hookSecret) : null;
  await db`
    insert into tenant_config (env, site_id, api_user, api_password_enc, hook_secret_enc, settings)
    values (${t.env}, ${t.siteId}, ${b.apiUser ?? null}, ${pwd}, ${secret}, ${db.json(merged as never)})
    on conflict (env, site_id) do update set
      api_user = coalesce(${b.apiUser ?? null}, tenant_config.api_user),
      api_password_enc = coalesce(${pwd}, tenant_config.api_password_enc),
      hook_secret_enc = case when ${secretChanged} then ${secret} else tenant_config.hook_secret_enc end,
      settings = ${db.json(merged as never)},
      token = case when ${userChanged} then null else tenant_config.token end,
      updated_at = now()`;
  forgetHookConfig(t);
  return json({ ok: true });
});
