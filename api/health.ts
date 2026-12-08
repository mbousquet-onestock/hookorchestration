// GET /api/health → checks the deployment: environment variables, database, and (with env + site_id) the OneStock
// connection of the site. Returns no secret.
import { getConfig, ready } from './_lib/db.js';
import { handle, json, tenantOf } from './_lib/http.js';

export const GET = handle(async (req) => {
  const checks: Record<string, boolean | string> = {
    DATABASE_URL: !!(process.env.DATABASE_URL || process.env.POSTGRES_URL),
    CREDENTIALS_KEY: (process.env.CREDENTIALS_KEY ?? '').length >= 16,
    SETTINGS_ADMIN_KEY: !!process.env.SETTINGS_ADMIN_KEY,
    CRON_SECRET: !!process.env.CRON_SECRET,
  };
  try {
    await ready();
    checks.database = true;
  } catch (e) {
    checks.database = (e as Error).message;
  }
  const u = new URL(req.url);
  if (checks.database === true && (req.headers.get('x-onestock-env') || u.searchParams.get('env'))) {
    const c = await getConfig(tenantOf(req));
    checks.onestockCredentials = !!c?.api_password_enc;
    checks.onestockToken = !!c?.token;
  }
  return json({ ok: checks.database === true && checks.CREDENTIALS_KEY === true, checks });
});
