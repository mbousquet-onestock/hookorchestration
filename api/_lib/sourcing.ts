// Sourcing Extensibility hook: contract, signature check and selection strategies.
//
// OneStock calls POST /v1/sourcing_candidates during candidate generation of an assignation rule configured with a
// hook (Hook URL / Test URL). See "Sourcing Extensibility - How to develop your extension":
//   - headers: Onestock-Hook-Name (hook name of the rule), Onestock-Signature (t=<timestamp>,h0=<hex>,h1=…,h2=…);
//   - body: context { site_id, order_id, ruleset_id, rule_index } (these keys may also be at the top level),
//     sourcing_candidates [{ endpoint_id, items: [{ item_id, availabilities: [{ quantity, eta? }] }] }],
//     additional_data { order, candidates_endpoints, items };
//   - response 200: { sourcing_candidates: [...] } — the candidates kept (an omitted candidate is dropped, quantities
//     can only be lowered); an empty list makes the orchestration move to the next rule;
//   - a response later than 1 second, or invalid, is handled by OneStock as a failed hook.
// The payload is read tolerantly: optional keys, nested or flat context, sales_channel may be null.
import { createHmac, timingSafeEqual } from 'node:crypto';

export type Availability = { quantity?: number; eta?: unknown; [k: string]: unknown };
export type CandidateItem = { item_id?: string; availabilities?: Availability[]; [k: string]: unknown };
export type Candidate = { endpoint_id?: string; items?: CandidateItem[]; [k: string]: unknown };

export type HookSettings = {
  /** Selection strategy. Only "first_available" for now. */
  strategy: 'first_available';
  /** true: a stock point must cover every item of the candidates in the ordered quantity; false: any availability. */
  requireAllItems: boolean;
  /** No candidate matches: "empty" returns no candidate (next rule), "unchanged" returns the candidates received. */
  noMatch: 'empty' | 'unchanged';
  /** Error while processing a call: "open" returns the candidates received, "closed" returns no candidate. */
  onError: 'open' | 'closed';
  /** Days the traced calls are kept. */
  retentionDays: number;
};

export const DEFAULT_HOOK_SETTINGS: HookSettings = {
  strategy: 'first_available',
  requireAllItems: true,
  noMatch: 'empty',
  onError: 'open',
  retentionDays: 30,
};

export const STRATEGIES = ['first_available'] as const;

/** Reads the saved settings over the defaults, ignoring invalid values. */
export function hookSettings(raw: unknown): HookSettings {
  const s = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_HOOK_SETTINGS;
  return {
    strategy: STRATEGIES.includes(s.strategy as never) ? (s.strategy as HookSettings['strategy']) : d.strategy,
    requireAllItems: typeof s.requireAllItems === 'boolean' ? s.requireAllItems : d.requireAllItems,
    noMatch: s.noMatch === 'unchanged' || s.noMatch === 'empty' ? s.noMatch : d.noMatch,
    onError: s.onError === 'closed' || s.onError === 'open' ? s.onError : d.onError,
    retentionDays: Number.isInteger(s.retentionDays) && (s.retentionDays as number) >= 1 && (s.retentionDays as number) <= 365 ? (s.retentionDays as number) : d.retentionDays,
  };
}

/** Validates settings sent by the screens (api/config.ts); returns an error message or null. */
export function checkHookSettings(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'object' || Array.isArray(raw)) return 'Invalid hook settings';
  const s = raw as Record<string, unknown>;
  const known = new Set(['strategy', 'requireAllItems', 'noMatch', 'onError', 'retentionDays']);
  for (const k of Object.keys(s)) if (!known.has(k)) return `Unknown hook setting ${k}`;
  if (s.strategy !== undefined && !STRATEGIES.includes(s.strategy as never)) return 'Invalid strategy';
  if (s.requireAllItems !== undefined && typeof s.requireAllItems !== 'boolean') return 'Invalid requireAllItems';
  if (s.noMatch !== undefined && s.noMatch !== 'empty' && s.noMatch !== 'unchanged') return 'Invalid noMatch';
  if (s.onError !== undefined && s.onError !== 'open' && s.onError !== 'closed') return 'Invalid onError';
  if (s.retentionDays !== undefined && !(Number.isInteger(s.retentionDays) && (s.retentionDays as number) >= 1 && (s.retentionDays as number) <= 365))
    return 'retentionDays must be between 1 and 365';
  return null;
}

/* ---------- Payload ---------- */

const str = (v: unknown) => (typeof v === 'string' && v ? v : typeof v === 'number' ? String(v) : undefined);
const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);

export type HookContext = { siteId?: string; orderId?: string; rulesetId?: string; ruleIndex?: number };

/** Context of the call: under "context" or at the top level depending on the call. */
export function contextOf(payload: unknown): HookContext {
  const p = obj(payload) ?? {};
  const c = obj(p.context) ?? {};
  const pick = (k: string) => c[k] ?? p[k];
  const idx = Number(pick('rule_index'));
  return {
    siteId: str(pick('site_id')),
    orderId: str(pick('order_id')),
    rulesetId: str(pick('ruleset_id')),
    ruleIndex: Number.isFinite(idx) && pick('rule_index') !== undefined && pick('rule_index') !== null ? idx : undefined,
  };
}

export function candidatesOf(payload: unknown): Candidate[] {
  const list = obj(payload)?.sourcing_candidates;
  return Array.isArray(list) ? (list.filter((c) => obj(c)) as Candidate[]) : [];
}

/** Items of a candidate that can be read (an item without item_id is ignored). */
const itemsOf = (c: Candidate) => (Array.isArray(c.items) ? c.items.filter((it) => obj(it) && str(it.item_id)) : []);

/** Quantity ordered per item, from additional_data.order (order_items / items / line_items, quantity 1 by default). */
export function orderedQuantities(payload: unknown): Map<string, number> {
  const order = obj(obj(obj(payload)?.additional_data)?.order);
  const out = new Map<string, number>();
  const lines = [order?.order_items, order?.items, order?.line_items].find(Array.isArray) as unknown[] | undefined;
  for (const l of lines ?? []) {
    const line = obj(l);
    const id = str(line?.item_id) ?? str(obj(line?.item)?.id);
    if (!id) continue;
    const q = Number(line?.quantity);
    out.set(id, (out.get(id) ?? 0) + (Number.isFinite(q) && q > 0 ? q : 1));
  }
  return out;
}

const available = (item: CandidateItem) =>
  (Array.isArray(item.availabilities) ? item.availabilities : []).reduce((s, a) => s + (Number.isFinite(Number(a?.quantity)) ? Math.max(0, Number(a.quantity)) : 0), 0);

/* ---------- Strategy ---------- */

export type Evaluation = { endpointId: string; ok: boolean; available: Record<string, number>; missing: string[] };
export type Decision = {
  strategy: string;
  required: Record<string, number>;
  evaluated: Evaluation[];
  selected: string | null;
  outcome: 'selected' | 'no_match' | 'no_candidate';
  reason: string;
};

/**
 * "first_available": the first candidate, in the order received from OneStock (the order of the rule), that has the
 * stock. Items required = the items of the candidates; quantity = the ordered quantity when it can be read in
 * additional_data.order, otherwise 1. The selected candidate is returned as received.
 */
export function selectCandidates(payload: unknown, s: HookSettings): { candidates: Candidate[]; decision: Decision } {
  const candidates = candidatesOf(payload);
  const ordered = orderedQuantities(payload);
  const required: Record<string, number> = {};
  for (const c of candidates) for (const it of itemsOf(c)) required[str(it.item_id)!] = ordered.get(str(it.item_id)!) ?? 1;
  const base = { strategy: s.strategy, required };
  if (!candidates.length) return { candidates: [], decision: { ...base, evaluated: [], selected: null, outcome: 'no_candidate', reason: 'No candidate received' } };

  const evaluated: Evaluation[] = [];
  let selected: Candidate | undefined;
  for (const c of candidates) {
    const avail: Record<string, number> = {};
    for (const it of itemsOf(c)) avail[str(it.item_id)!] = (avail[str(it.item_id)!] ?? 0) + available(it);
    const missing = Object.entries(required).filter(([id, q]) => (avail[id] ?? 0) < q).map(([id]) => id);
    // A candidate without endpoint_id or without any item cannot be selected.
    const usable = !!str(c.endpoint_id) && Object.keys(avail).length > 0;
    const ok = usable && (s.requireAllItems ? missing.length === 0 : Object.values(avail).some((q) => q > 0));
    evaluated.push({ endpointId: str(c.endpoint_id) ?? '?', ok, available: avail, missing });
    if (ok && !selected) selected = c;
  }
  if (selected)
    return {
      candidates: [selected],
      decision: { ...base, evaluated, selected: str(selected.endpoint_id)!, outcome: 'selected', reason: s.requireAllItems ? 'First stock point with every item available' : 'First stock point with availability' },
    };
  return {
    candidates: s.noMatch === 'unchanged' ? candidates : [],
    decision: { ...base, evaluated, selected: null, outcome: 'no_match', reason: s.noMatch === 'unchanged' ? 'No stock point available: candidates returned unchanged' : 'No stock point available: no candidate returned' },
  };
}

/* ---------- Signature ---------- */

export type SignatureCheck = 'valid' | 'invalid' | 'expired' | 'missing' | 'not_checked';
const MAX_AGE_S = 6 * 3600;
const MAX_SKEW_S = 300;

/**
 * Onestock-Signature: t=<timestamp>,h0=<hex>[,h1=<hex>,h2=<hex>] (several hashes during a key rotation).
 * Each hash is HMAC-SHA256(secret, `${timestamp}.${raw body}`) in hexadecimal; one matching hash is enough.
 */
export function checkSignature(header: string | null, rawBody: string, secret: string | null, now = Date.now()): SignatureCheck {
  if (!secret) return 'not_checked';
  if (!header) return 'missing';
  const parts = Object.fromEntries(
    header.split(',').map((p) => {
      const i = p.indexOf('=');
      return [p.slice(0, i).trim(), p.slice(i + 1).trim()];
    }),
  );
  const ts = parts.t;
  if (!ts || !/^\d+$/.test(ts)) return 'invalid';
  const expected = Buffer.from(createHmac('sha256', secret).update(`${ts}.${rawBody}`).digest('hex'));
  const match = ['h0', 'h1', 'h2'].some((k) => {
    const h = Buffer.from((parts[k] ?? '').toLowerCase());
    return h.length === expected.length && timingSafeEqual(h, expected);
  });
  if (!match) return 'invalid';
  const seconds = Number(ts) > 1e12 ? Number(ts) / 1000 : Number(ts);
  const age = now / 1000 - seconds;
  return age > MAX_AGE_S || age < -MAX_SKEW_S ? 'expired' : 'valid';
}

/** Signs a body like OneStock (tests and the local sender script). */
export function sign(rawBody: string, secret: string, ts = Math.floor(Date.now() / 1000)): string {
  return `t=${ts},h0=${createHmac('sha256', secret).update(`${ts}.${rawBody}`).digest('hex')}`;
}
