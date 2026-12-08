// POST /v1/sourcing_candidates (rewritten to /api/hook by vercel.json) → Sourcing Extensibility hook called by OneStock.
//
// URL to declare on the assignation rule (Assignation rulesets → rule → Hook URL / Test URL):
//   https://<deployment>/v1/sourcing_candidates?env=prod      (Hook URL, production)
//   https://<deployment>/v1/sourcing_candidates?env=qualif    (Test URL, used outside production)
// The site is read from the payload (context.site_id or site_id), or from ?site_id= as a fallback; env defaults to prod.
// The answer is computed without any OneStock call; the trace is written after the response (waitUntil).
// See api/_lib/sourcing.ts for the contract and the strategies.
import { waitUntil } from '@vercel/functions';
import { HttpError, json } from './_lib/http.js';
import { runHook } from './_lib/hook-run.js';
import { contextOf } from './_lib/sourcing.js';

const MAX_BODY_BYTES = 2 * 1024 * 1024;

/** Opened in a browser: says that the hook is up and that OneStock calls it with POST. */
export const GET = async (): Promise<Response> =>
  json({ ok: true, hook: 'sourcing_candidates', message: 'Sourcing hook is up. OneStock calls this URL with POST (see the Configuration tab of the extension).' });

export const POST = async (req: Request): Promise<Response> => {
  try {
    const url = new URL(req.url);
    const raw = await req.text();
    if (raw.length > MAX_BODY_BYTES) throw new HttpError(413, 'Body too large');
    let payload: unknown;
    try {
      payload = JSON.parse(raw);
    } catch {
      payload = undefined;
    }
    const env = (url.searchParams.get('env') || 'prod').toLowerCase();
    const siteId = (contextOf(payload).siteId || url.searchParams.get('site_id') || '').toLowerCase();
    if (!/^[a-z0-9-]{1,20}$/.test(env)) throw new HttpError(400, 'Invalid env parameter');
    if (!/^[a-z0-9_-]{1,32}$/.test(siteId)) throw new HttpError(400, 'Missing or invalid site_id');

    const r = await runHook({ env, siteId }, raw, req.headers, 'onestock', payload);
    waitUntil(r.logged);
    return json(r.body, r.status);
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message }, e.status);
    console.error(e);
    return json({ error: 'Internal error' }, 500);
  }
};
