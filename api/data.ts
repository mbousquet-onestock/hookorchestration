// Documents of the extension per site, grouped in collections (e.g. "strategies", "waves", "rules"):
// GET    /api/data?collection=x            → { items: [...] } (in display order)
// PUT    /api/data?collection=x            → upsert one document (body = document with its id)
// PATCH  /api/data?collection=x            → display order { order: [id, …] }
// DELETE /api/data?collection=x&id=        → delete one document
// Collections listed in ADMIN_COLLECTIONS can only be changed with the settings key.
import { ready } from './_lib/db.js';
import { body, handle, HttpError, json, requireAdmin, tenantOf } from './_lib/http.js';

const MAX_BYTES = 256 * 1024;
const ADMIN_COLLECTIONS = new Set<string>([]);

function collectionOf(req: Request, write: boolean): string {
  const c = new URL(req.url).searchParams.get('collection') || '';
  if (!/^[a-z][a-z0-9_-]{0,39}$/.test(c)) throw new HttpError(400, 'Invalid collection');
  if (write && ADMIN_COLLECTIONS.has(c)) requireAdmin(req);
  return c;
}

export const GET = handle(async (req) => {
  const t = tenantOf(req);
  const c = collectionOf(req, false);
  const db = await ready();
  const rows = await db<{ data: unknown }[]>`
    select data from app_data where env = ${t.env} and site_id = ${t.siteId} and collection = ${c}
    order by position nulls last, created_at, id limit 1000`;
  return json({ items: rows.map((r) => r.data) });
});

export const PUT = handle(async (req) => {
  const t = tenantOf(req);
  const c = collectionOf(req, true);
  const d = await body<Record<string, unknown>>(req);
  if (typeof d.id !== 'string' || !/^[\w.:-]{1,64}$/.test(d.id)) throw new HttpError(400, 'Invalid id');
  if (JSON.stringify(d).length > MAX_BYTES) throw new HttpError(400, 'Document too large');
  const db = await ready();
  await db`
    insert into app_data (env, site_id, collection, id, data) values (${t.env}, ${t.siteId}, ${c}, ${d.id}, ${db.json(d as never)})
    on conflict (env, site_id, collection, id) do update set data = excluded.data, updated_at = now()`;
  return json({ ok: true });
});

export const PATCH = handle(async (req) => {
  const t = tenantOf(req);
  const c = collectionOf(req, true);
  const { order } = await body<{ order?: string[] }>(req);
  if (!Array.isArray(order) || order.length > 1000 || order.some((id) => typeof id !== 'string')) throw new HttpError(400, 'order must be a list of IDs');
  const db = await ready();
  await db.begin(async (tx) => {
    for (const [position, id] of order.entries())
      await tx`update app_data set position = ${position} where env = ${t.env} and site_id = ${t.siteId} and collection = ${c} and id = ${id}`;
  });
  return json({ ok: true });
});

export const DELETE = handle(async (req) => {
  const t = tenantOf(req);
  const c = collectionOf(req, true);
  const id = new URL(req.url).searchParams.get('id');
  if (!id) throw new HttpError(400, 'id is required');
  const db = await ready();
  const r = await db`delete from app_data where env = ${t.env} and site_id = ${t.siteId} and collection = ${c} and id = ${id}`;
  return json({ ok: true, deleted: r.count });
});
