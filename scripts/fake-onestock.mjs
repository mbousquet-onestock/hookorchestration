// Fake OneStock API for local tests, without a real environment (node scripts/fake-onestock.mjs, port 4010).
// Start the API with ONESTOCK_BASE_URL_TEMPLATE=http://localhost:4010/{env}/{site_id} so that every OneStock call
// comes here. Login: any user, password "pw". It refuses unknown keys and fields like the real API does for the
// routes below, so that a wrong request shape shows up locally. Debug: GET /__log (calls) and /__patches (PATCH bodies).
import { createServer } from 'node:http';
const log = []; const patches = [];
const orders = Array.from({ length: 6 }, (_, i) => ({
  id: `O${i}`, date: Math.floor(Date.now() / 1000) - i * 3600, sales_channel: 'web', types: ['ffs'],
  customer: { first_name: 'C', last_name: String(i), email: `c${i}@x.io` },
  line_item_groups: [{ id: `L${i}a`, item_id: 'SKU1', quantity: 1, state: 'new' }, { id: `L${i}b`, item_id: i % 2 ? 'SKU2' : 'SKU3', quantity: 2, state: 'new' }],
}));
createServer(async (req, res) => {
  let b = ''; for await (const c of req) b += c; const body = b ? JSON.parse(b) : {};
  const path = req.url.replace(/^\/qualif\/c00\/v3/, '');
  log.push(`${req.method} ${path}`);
  const send = (o, s = 200) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
  if (path === '/__log') return send(log);
  if (path === '/__patches') return send(patches);
  if (path === '/login') return body.password === 'pw' ? send({ token: 'tok' }) : send({ message: 'bad' }, 401);
  if (body.token !== 'tok') return send({ message: 'auth' }, 401);
  if (path === '/orders') {
    const allowed = ['id','date','sales_channel','types','information','customer','customer.first_name','customer.last_name','customer.email','order_items._id','order_items.information','line_item_groups.id','line_item_groups.item_id','line_item_groups.quantity','line_item_groups.state','line_item_groups.order_item_id','line_item_groups.endpoint_id','delivery.destination.information','delivery.destination.address','delivery_promise.original_delivery_option.delivery_routes','sent_delivery_option','current_delivery_etas'];
    const bad = body.fields.filter((f) => !allowed.includes(f));
    if (bad.length) return send({ error: 'invalid_field', message: bad.join(',') }, 400);
    return send({ orders: body.pagination.start ? [] : orders.map((o, i) => ({ ...o, sent_delivery_option: { eta_start: 1796900000, eta_end: 1797000000 + i * 86400 }, delivery: { destination: { address: { regions: { country: 'FR' } } } }, line_item_groups: o.line_item_groups.map((g) => ({ ...g, endpoint_id: 'WH1' })) })) });
  }
  if (path === '/sales_channels') return send({ sales_channels: [{ id: 'web', name: 'Web' }] });
  if (path === '/items') {
    const ok = ['site_id','token','item_ids','filters','features','lang','get_total','pagination'];
    if (Object.keys(body).some((k) => !ok.includes(k)) || body.get_total === undefined) return send({ error: 'invalid_json' }, 400);
    const ids = body.item_ids ?? body.filters?.ids ?? [];
    // item_ids: SKU1 only; filters.ids: SKU2 too (exercises the second pass)
    const known = body.item_ids ? ['SKU1'] : ['SKU1', 'SKU2'];
    return send({ items: ids.filter((x) => known.includes(x)).map((id) => ({ id, features: { fr: { name: [id === 'SKU1' ? 'Fourchette' : 'Couteau'] } } })) });
  }
  if (false) { const id = decodeURIComponent(path.slice(7)); return id === 'SKU2' ? send({ item: { id, features: { en: { name: ['Couteau'] } } } }) : send({ message: 'not found' }, 404); }
  if (path === '/endpoints') {
    const all = [{ id: 'WH1', name: 'Entrepôt 1', classification: { endpoint_type: ['warehouse'] } }, { id: 'WH2', name: 'Entrepôt 2', classification: { endpoint_type: ['warehouse'] } }, { id: 'S1', name: 'Boutique', classification: { endpoint_type: ['store'] } }];
    return send({ endpoints: all.filter((e) => !body.type || e.classification.endpoint_type.includes(body.type)) });
  }
  if (path === '/stocks') {
    const all = [
      { item_id: 'SKU1', endpoint_id: 'WH1', quantity: { available: 3 } }, { item_id: 'SKU2', endpoint_id: 'WH1', quantity: 10 },
      { item_id: 'SKU3', endpoint_id: 'WH2', quantity: { available: 10 } }, { item_id: 'SKU1', endpoint_id: 'WH2', quantity: 10 },
    ];
    if (!body.item_ids || !body.endpoint_ids || body.filter) return send({ error: 'invalid_json' }, 400);
    all.push({ item_id: 'SKU1', endpoint_id: 'WH2', quantity: 50, purchase_order_number: 'PO1', eta_start: 1999999999 });
    return send({ stocks: all.filter((s) => body.item_ids.includes(s.item_id) && body.endpoint_ids.includes(s.endpoint_id)) });
  }
  if (path === '/reserved_stocks') {
    if (!body.filter || body.filter.global !== false) return send({ error: 'invalid_json' }, 400);
    const all = [{ endpoint_id: 'WH1', item_id: 'SKU1', order_id: 'OTHER', quantity: 2, global: false }, { endpoint_id: 'WH1', item_id: 'SKU1', order_id: 'X', quantity: 9, global: true }];
    return send({ reserved_stocks: body.pagination.start ? [] : all.filter((r) => body.filter.item_ids.includes(r.item_id) && body.filter.endpoint_ids.includes(r.endpoint_id)) });
  }
  if (path === '/configurations') {
    if (JSON.stringify(body.keys) !== '["stock"]') return send({ error: 'invalid_json' }, 400);
    return send(process.env.SHAPE === 'map'
      ? { stock: { config: { types: { on_hand: { label: 'Physique' }, reserved_b2b: { label: 'Réservé B2B' } } } } }
      : { configurations: { stock: { stock_types: [{ id: 'on_hand' }, { id: 'damaged', name: 'Endommagé' }, 'showroom'] } } });
  }
  if (path === '/rulesets') return send({ rulesets: [{ id: 'RS1', name: 'Web' }] });
  if (path === '/rulesets/RS1') return send({ ruleset: { name: 'Web', rules: [
    { name: 'WH1 seul', filter: { endpoint_ids: ['WH1'] }, max: 1 },
    { name: 'Entrepôts', filter: { classification: [{ endpoint_type: [['warehouse']] }] }, sort_criteria: [{ sort_by: 'stock' }], max: 2 },
  ] } });
  if (path.startsWith('/line_item_groups/') && req.method === 'PATCH') { patches.push({ id: path.split('/')[2], ...body, token: undefined, site_id: undefined }); return send({}); }
  if (path === '/__patches') return send(patches);
  send({ message: 'unknown ' + path }, 404);
}).listen(4010);
