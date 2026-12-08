// OneStock API helpers, shapes checked against the OneStock API specification (OpenAPI "API interne OneStock"):
//   - item titles:  GET /v3/items { item_ids, features: ["name"], lang, get_total, pagination }
//                   (the route refuses unknown keys; there is no GET /items/{id});
//   - stock points: GET /v3/endpoints { fields: ["_id", "name", "classification"], type?, pagination };
//   - stocks:       GET /v3/stocks { item_ids, endpoint_ids } (no pagination: asked by batches of items);
//   - reservations: GET /v3/reserved_stocks { filter: { item_ids, endpoint_ids, global: false }, pagination }
//                   (stock location reservations: available stock = stock on hand − reservations);
//   - stock types:  GET /v3/configurations { keys: ["stock"] } (response not described by the specification: the stock
//                   types are looked for under stock_types / types in the "stock" configuration);
//   - rulesets:     GET /v3/rulesets, then GET /v3/rulesets/{id} { current_ruleset: true } for the rules of each one
//                   (responses not described by the specification: read tolerantly).
import { ready } from './db.js';
import { HttpError, Tenant } from './http.js';
import { call, pool } from './onestock.js';
const pick = (v: unknown) => (Array.isArray(v) ? v[0] : v);

/** Title of an item: the "name" feature in the wanted language, else in any language, else a "name" field. */
function titleOf(item: any, lang: string): string | undefined {
  if (!item || typeof item !== 'object') return undefined;
  const f = item.features;
  if (f && typeof f === 'object') {
    const direct = pick(f[lang]?.name) ?? pick(f.name);
    if (typeof direct === 'string' && direct) return direct;
    for (const v of Object.values(f) as any[]) {
      const n = pick(v?.name);
      if (typeof n === 'string' && n) return n;
    }
  }
  const n = pick(item.name);
  return typeof n === 'string' && n ? n : undefined;
}

const ITEM_BATCH = 50;
const CONCURRENCY = 8;


/** Titles of items (GET item, feature "name"), cached 24 hours in the database. */
export async function itemNames(t: Tenant, ids: string[], lang: string): Promise<Record<string, string>> {
  const db = await ready();
  const names: Record<string, string> = {};
  const cached = await db<{ item_id: string; name: string }[]>`
    select item_id, name from item_names
    where env = ${t.env} and site_id = ${t.siteId} and lang = ${lang} and item_id = any(${ids}) and name is not null
      and updated_at > now() - interval '24 hours'`;
  cached.forEach((r) => (names[r.item_id] = r.name));
  const missing = ids.filter((id) => !names[id]);
  const found: Record<string, string> = {};

  // GET /items by batches of IDs, feature "name" in the interface language (OneStock falls back to the default
  // language). item_ids first; filters.ids for the items a batch did not return.
  const batches: string[][] = [];
  for (let i = 0; i < missing.length; i += ITEM_BATCH) batches.push(missing.slice(i, i + ITEM_BATCH));
  const read = async (batch: string[], ids: Record<string, unknown>) => {
    try {
      const r = await call(t, '/items', { ...ids, features: ['name'], lang, get_total: false, pagination: { limit: batch.length, start: 0 } });
      for (const item of (r?.items ?? []) as any[]) {
        const id = String(item?.id ?? '');
        const name = titleOf(item, lang);
        if (id && name && batch.includes(id)) found[id] = name;
      }
    } catch {
      /* the codes are shown alone for this batch */
    }
  };
  await pool(batches, (batch) => read(batch, { item_ids: batch }));
  const rest = missing.filter((id) => !found[id]);
  const restBatches: string[][] = [];
  for (let i = 0; i < rest.length; i += ITEM_BATCH) restBatches.push(rest.slice(i, i + ITEM_BATCH));
  await pool(restBatches, (batch) => read(batch, { filters: { ids: batch } }));

  const rows = Object.entries(found).map(([item_id, name]) => ({ env: t.env, site_id: t.siteId, item_id, lang, name }));
  if (rows.length)
    await db`
      insert into item_names ${db(rows, 'env', 'site_id', 'item_id', 'lang', 'name')}
      on conflict (env, site_id, item_id, lang) do update set name = excluded.name, updated_at = now()`;
  return { ...names, ...found };
}

const PAGE = 100;

/** Stock points of the site; `type` keeps the stock points of that endpoint_type classification (e.g. warehouse). */
export async function endpoints(t: Tenant, type?: string | null): Promise<{ id: string; name: string; classification: Record<string, string[]> }[]> {
  const out: { id: string; name: string; classification: Record<string, string[]> }[] = [];
  for (let start = 0; start < 5000; start += PAGE) {
    const r = await call(t, '/endpoints', {
      fields: ['_id', 'name', 'classification'],
      ...(type ? { type } : {}),
      pagination: { limit: PAGE, start },
    });
    const page = (r?.endpoints ?? []) as { id?: string; _id?: string; name?: string; classification?: Record<string, unknown> }[];
    for (const e of page) {
      const id = String(e.id ?? e._id ?? '');
      const classification = Object.fromEntries(
        Object.entries(e.classification ?? {}).map(([k, v]) => [k, (Array.isArray(v) ? v : [v]).filter((x) => x !== null && x !== undefined).map(String)]),
      );
      if (id) out.push({ id, name: e.name || id, classification });
    }
    if (page.length < PAGE) break;
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** Available quantity of a stock row, whatever its shape (number, or object with available / quantity). */
function quantityOf(s: any): number {
  const q = s?.available ?? s?.quantity ?? s?.stock ?? s?.value;
  if (typeof q === 'number') return q;
  if (q && typeof q === 'object') {
    const v = q.available ?? q.value ?? q.quantity ?? q.stock;
    if (typeof v === 'number') return v;
  }
  return Number(q) || 0;
}

const STOCK_BATCH = 100;

/**
 * Stock levels of items at stock points: GET /stocks { item_ids, endpoint_ids }, summed per stock point, item and stock
 * type. The type is the one OneStock gives (type / stock_type); without it, rows with a purchase order number or an
 * ETA in the future are incoming stock (in_transit), the others stock on hand (on_hand). The simulation keeps the
 * stock types chosen in the strategy.
 */
export async function stocks(t: Tenant, skus: string[], eps: string[]): Promise<{ endpointId: string; sku: string; quantity: number; type: string }[]> {
  if (!skus.length || !eps.length) return [];
  const sum = new Map<string, { endpointId: string; sku: string; quantity: number; type: string }>();
  const batches: string[][] = [];
  for (let i = 0; i < skus.length; i += STOCK_BATCH) batches.push(skus.slice(i, i + STOCK_BATCH));
  const now = Date.now() / 1000;
  let error: Error | undefined;
  let ok = 0;
  await pool(batches, async (batch) => {
    let r: any;
    try {
      r = await call(t, '/stocks', { item_ids: batch, endpoint_ids: eps });
      ok++;
    } catch (e) {
      error ||= e as Error;
      return;
    }
    const rows = (Array.isArray(r) ? r : r?.stocks ?? r?.stock ?? []) as any[];
    for (const s of rows) {
      const sku = String(s.item_id ?? '');
      const endpointId = String(s.endpoint_id ?? '');
      if (!sku || !endpointId || !eps.includes(endpointId)) continue;
      const incoming = !!s.purchase_order_number || (typeof s.eta_start === 'number' && s.eta_start > now);
      const type = String(s.type || s.stock_type || (incoming ? 'in_transit' : 'on_hand'));
      const k = `${endpointId}\u0000${sku}\u0000${type}`;
      const cur = sum.get(k) ?? { endpointId, sku, quantity: 0, type };
      cur.quantity += quantityOf(s);
      sum.set(k, cur);
    }
  });
  if (error && !ok) throw new HttpError(502, `Stocks unavailable: ${error.message}`);
  return [...sum.values()];
}

/** Rules of a ruleset response, wherever OneStock puts them. */
function rulesOf(x: any): any[] | undefined {
  for (const c of [x?.ruleset?.rules, x?.rules, x?.current_ruleset?.rules, x?.current?.rules, x?.ruleset_version?.rules, x?.version?.rules])
    if (Array.isArray(c)) return c;
  return undefined;
}

/** Orchestration rulesets of the OMS with their rules (current version). */
export async function rulesets(t: Tenant): Promise<{ id: string; name: string; rules: unknown[] }[]> {
  const r = await call(t, '/rulesets', {});
  const list = (Array.isArray(r) ? r : r?.rulesets ?? r?.items ?? []) as any[];
  const out: { id: string; name: string; rules: unknown[] }[] = [];
  await pool(list.slice(0, 50), async (x) => {
    const id = String(x?.id ?? x?._id ?? x?.ruleset_id ?? '');
    if (!id) return;
    let rules = rulesOf(x);
    let name = x?.name ?? x?.ruleset?.name;
    if (!rules) {
      try {
        const d = await call(t, `/rulesets/${encodeURIComponent(id)}`, { current_ruleset: true });
        const one = d?.ruleset ?? d;
        rules = rulesOf(d) ?? rulesOf(one);
        name ||= one?.name;
      } catch {
        /* ruleset shown without rules */
      }
    }
    out.push({ id, name: String(name || id), rules: rules ?? [] });
  });
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** Stock location reservations of items at stock points (global: false), by batches of items. */
export async function reservations(t: Tenant, skus: string[], eps: string[]): Promise<{ endpointId: string; sku: string; orderId: string; quantity: number; stockType: string }[]> {
  if (!skus.length || !eps.length) return [];
  const out: { endpointId: string; sku: string; orderId: string; quantity: number; stockType: string }[] = [];
  const batches: string[][] = [];
  for (let i = 0; i < skus.length; i += STOCK_BATCH) batches.push(skus.slice(i, i + STOCK_BATCH));
  await pool(batches, async (batch) => {
    for (let start = 0; start < 20_000; start += PAGE) {
      const r = await call(t, '/reserved_stocks', { filter: { item_ids: batch, endpoint_ids: eps, global: false }, pagination: { limit: PAGE, start } });
      const page = (r?.reserved_stocks ?? []) as any[];
      for (const x of page) {
        if (x.global) continue;
        const endpointId = String(x.endpoint_id ?? '');
        const sku = String(x.item_id ?? '');
        if (endpointId && sku && eps.includes(endpointId)) out.push({
          endpointId, sku, orderId: String(x.order_id ?? ''), quantity: Number(x.quantity) || 0,
          stockType: String(x.stock_type || (x.purchase_order_number ? 'in_transit' : 'on_hand')),
        });
      }
      if (page.length < PAGE) break;
    }
  });
  return out;
}

type StockType = { id: string; name: string };

/** Stock types found in a configuration value: list of strings, list of { id | type | name }, or map keyed by type. */
function typesIn(v: unknown): StockType[] {
  if (Array.isArray(v))
    return v.flatMap((x): StockType[] => {
      if (typeof x === 'string' && x) return [{ id: x, name: x }];
      if (x && typeof x === 'object') {
        const o = x as Record<string, unknown>;
        const id = o.id ?? o.type ?? o.stock_type ?? o.key ?? o.name;
        if (typeof id === 'string' && id) return [{ id, name: typeof o.name === 'string' && o.name ? o.name : typeof o.label === 'string' && o.label ? o.label : id }];
      }
      return [];
    });
  if (v && typeof v === 'object')
    return Object.entries(v as Record<string, unknown>).map(([id, x]) => {
      const o = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>;
      return { id, name: typeof o.name === 'string' && o.name ? o.name : typeof o.label === 'string' && o.label ? o.label : id };
    });
  return [];
}

/** Stock types of the site: GET /configurations { keys: ["stock"] }, then stock_types / types wherever they are. */
export async function stockTypes(t: Tenant): Promise<StockType[]> {
  const r = await call(t, '/configurations', { keys: ['stock'] });
  const found = new Map<string, StockType>();
  const walk = (o: unknown, depth: number, underStock: boolean) => {
    if (!o || typeof o !== 'object' || depth > 8) return;
    for (const [k, v] of Object.entries(o as Record<string, unknown>)) {
      if (k === 'stock_types' || (underStock && k === 'types')) typesIn(v).forEach((x) => found.set(x.id, x));
      if (v && typeof v === 'object') walk(v, depth + 1, underStock || k === 'stock');
    }
  };
  walk(r, 0, false);
  return [...found.values()];
}

/**
 * Update of an order line (line item group): PATCH /line_item_groups/{id}.
 *   - state change: line_item_group { from, to } (from = current state, checked by OneStock);
 *   - stock point assignment: endpoint_id (marked [internal] in the specification).
 */
export async function updateLineItemGroup(t: Tenant, id: string, change: { from?: string; to?: string; endpointId?: string }) {
  await call(t, `/line_item_groups/${encodeURIComponent(id)}`, {
    ...(change.endpointId ? { endpoint_id: change.endpointId } : {}),
    ...(change.to && change.from && change.to !== change.from ? { line_item_group: { from: change.from, to: change.to } } : {}),
  }, 'PATCH');
}
