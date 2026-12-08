// POST …/sourcing_candidates (rewritten to /api/hook by vercel.json) → Sourcing Extensibility hook called by OneStock.
//
// URL to declare on the assignation rule (Assignation rulesets → rule → Hook URL / Test URL):
//   https://<deployment>/prod      (Hook URL, production)
//   https://<deployment>/qualif    (Test URL, used outside production)
// OneStock appends "/v1/sourcing_candidates" to the configured URL (seen on a real call: …?env=prod became
// …?env=prod/v1/sourcing_candidates), so the environment goes in the path. Older forms are still accepted: the path is free as long as it ends with "sourcing_candidates" (or the request carries the
// Onestock-Hook-Name header), and the environment is read from ?env= (what follows a "/" appended to it is ignored),
// otherwise from the first segment of the path (https://<deployment>/qualif → /qualif/v1/sourcing_candidates),
// otherwise prod.
// The site is read from the payload (context.site_id or site_id), or from ?site_id= as a fallback.
// The answer is computed without any OneStock call; the trace is written after the response (waitUntil). Calls that
// cannot be attributed to a site are traced under the site "_unknown" (shown with "every environment").
// See api/_lib/sourcing.ts for the contract and the strategies.
import { waitUntil } from '@vercel/functions';
import { json } from './_lib/http.js';
import { logCall } from './_lib/hook-log.js';
import { runHook } from './_lib/hook-run.js';
import { contextOf } from './_lib/sourcing.js';

const MAX_BODY_BYTES = 2 * 1024 * 1024;
const ENV = /^[a-z0-9-]{1,20}$/;
const SITE = /^[a-z0-9_-]{1,32}$/;
export const UNKNOWN_SITE = '_unknown';

/** Path called by OneStock: from the rewrite (?hook_path=) or the request URL. */
function calledPath(url: URL): string {
  const p = url.searchParams.get('hook_path');
  return p !== null ? `/${p.replace(/^\/+/, '')}` : url.pathname;
}

/** ?env=qualif, ?env=qualif/v1/sourcing_candidates, /qualif/v1/sourcing_candidates → qualif; prod otherwise. */
export function envOf(url: URL): string | null {
  const q = url.searchParams.get('env');
  if (q !== null) return q.toLowerCase().match(/^[a-z0-9-]+/)?.[0] ?? null;
  const first = calledPath(url).split('/').filter(Boolean)[0]?.toLowerCase();
  if (first && first !== 'v1' && first !== 'api' && !first.startsWith('sourcing_candidates') && ENV.test(first)) return first;
  return 'prod';
}

/** Opened in a browser: says that the hook is up and that OneStock calls it with POST. */
export const GET = async (): Promise<Response> =>
  json({ ok: true, hook: 'sourcing_candidates', message: 'Sourcing hook is up. OneStock calls this URL with POST (see the Configuration tab of the extension).' });

export const POST = async (req: Request): Promise<Response> => {
  const start = performance.now();
  const url = new URL(req.url);
  const headers = new Headers(req.headers);
  // URL called by OneStock, without the parameters added by the Vercel rewrites.
  const own = [...url.searchParams].filter(([k]) => !['hook_path', 'path', 'rest', 'onestock-hook-name'].includes(k));
  headers.set('x-hook-url', `${calledPath(url)}${own.length ? `?${new URLSearchParams(own)}` : ''}`);
  let raw = '';
  try {
    raw = await req.text();
    let payload: unknown;
    try {
      payload = raw.length <= MAX_BODY_BYTES ? JSON.parse(raw) : undefined;
    } catch {
      payload = undefined;
    }
    const env = envOf(url);
    const siteId = (contextOf(payload).siteId || url.searchParams.get('site_id') || '').toLowerCase();
    if (!env || !ENV.test(env) || !SITE.test(siteId)) {
      // Not attributable: traced under "_unknown" so that it can be seen in the extension.
      const error = raw.length > MAX_BODY_BYTES ? 'Body too large' : !env || !ENV.test(env) ? 'Invalid env parameter' : 'Missing or invalid site_id';
      const body = { error };
      waitUntil(
        logCall({ env: env && ENV.test(env) ? env : UNKNOWN_SITE, siteId: UNKNOWN_SITE }, {
          source: 'onestock', httpStatus: 400, outcome: 'invalid_request', signature: 'not_checked', durationMs: performance.now() - start,
          error: `${error}${siteId ? ` (${siteId.slice(0, 60)})` : ''}`, hookName: headers.get('onestock-hook-name')?.slice(0, 200) || undefined,
          requestHeaders: Object.fromEntries([...headers].filter(([k]) => /^(onestock-|content-type|user-agent|x-hook-url)/.test(k)).map(([k, v]) => [k, v.slice(0, 500)])),
          requestBody: raw, responseBody: JSON.stringify(body),
        }).catch((e) => console.error('Hook call not traced', e)),
      );
      return json(body, 400);
    }
    const r = await runHook({ env, siteId }, raw, headers, 'onestock', payload);
    waitUntil(r.logged);
    return json(r.body, r.status);
  } catch (e) {
    console.error(e);
    return json({ error: 'Internal error' }, 500);
  }
};
