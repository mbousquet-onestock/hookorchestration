// OneStock catalogue data, in one route to keep few serverless functions (the Vercel Hobby plan limits their number):
// GET  /api/catalog?resource=endpoints       → { endpoints: [{ id, name, classification }] }  (GET /endpoints, type = settings.stockPointType)
// GET  /api/catalog?resource=rulesets        → { rulesets: [{ id, name, rules }] }            (GET /rulesets)
// GET  /api/catalog?resource=stock-types     → { stockTypes: [{ id, name }] }                 (GET /configurations, key "stock")
// GET  /api/catalog?resource=sales-channels  → { salesChannels: [{ id, name }] }              (GET /sales_channels)
// POST /api/catalog?resource=items   { ids, lang }        → { names: { [itemId]: title } }   (GET /items, cached 24 h)
// POST /api/catalog?resource=stocks  { skus, endpoints }  → { stocks, reservations }         (GET /stocks + GET /reserved_stocks)
import { getConfig } from './_lib/db.js';
import { body, handle, HttpError, json, tenantOf } from './_lib/http.js';
import { call } from './_lib/onestock.js';
import { endpoints, itemNames, reservations, rulesets, stocks, stockTypes } from './_lib/onestock-api.js';

const resource = (req: Request) => new URL(req.url).searchParams.get('resource') || '';
const ids = (xs: unknown, max: number): xs is string[] =>
  Array.isArray(xs) && xs.length <= max && xs.every((x) => typeof x === 'string' && !!x && x.length <= 128);

export const GET = handle(async (req) => {
  const t = tenantOf(req);
  switch (resource(req)) {
    case 'endpoints': {
      const cfg = await getConfig(t);
      return json({ endpoints: await endpoints(t, cfg?.settings?.stockPointType) });
    }
    case 'rulesets':
      return json({ rulesets: await rulesets(t) });
    case 'stock-types':
      return json({ stockTypes: await stockTypes(t) });
    case 'sales-channels': {
      const r = await call(t, '/sales_channels', { fields: ['id', 'name'] });
      const raw = (Array.isArray(r?.sales_channels) ? r.sales_channels : r?.sales_channel ? [r.sales_channel] : []) as { id?: unknown; name?: unknown }[];
      const salesChannels = raw
        .filter((c) => c.id !== undefined && c.id !== null)
        .map((c) => ({ id: String(c.id), name: typeof c.name === 'string' && c.name ? c.name : String(c.id) }))
        .sort((a, b) => a.name.localeCompare(b.name));
      return json({ salesChannels });
    }
  }
  throw new HttpError(400, 'Unknown resource');
});

export const POST = handle(async (req) => {
  const t = tenantOf(req);
  switch (resource(req)) {
    case 'items': {
      const b = await body<{ ids?: string[]; lang?: string }>(req);
      if (!ids(b.ids, 2000)) throw new HttpError(400, 'ids must be a list of at most 2000 item IDs');
      return json({ names: await itemNames(t, [...new Set(b.ids)], (typeof b.lang === 'string' ? b.lang : 'en').slice(0, 5)) });
    }
    case 'stocks': {
      const b = await body<{ skus?: string[]; endpoints?: string[] }>(req);
      if (!ids(b.skus, 2000) || !ids(b.endpoints, 50)) throw new HttpError(400, 'skus (max 2000) and endpoints (max 50) are expected');
      const skus = [...new Set(b.skus)];
      const eps = [...new Set(b.endpoints)];
      const [levels, reserved] = await Promise.all([
        stocks(t, skus, eps),
        reservations(t, skus, eps).then((r) => ({ list: r }), (e: Error) => ({ list: [], error: e.message })),
      ]);
      return json({ stocks: levels, reservations: reserved.list, ...('error' in reserved ? { reservationsError: reserved.error } : {}) });
    }
  }
  throw new HttpError(400, 'Unknown resource');
});
