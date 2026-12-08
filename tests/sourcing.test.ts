// Unit tests of the sourcing hook (npm test): strategy, payload reading, signature.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkSignature, contextOf, DEFAULT_HOOK_SETTINGS, hookSettings, orderedQuantities, selectCandidates, sign } from '../api/_lib/sourcing.js';
import { samplePayload } from '../services/hook-sample.js';

const S = DEFAULT_HOOK_SETTINGS;
const cand = (endpoint_id: string, items: Record<string, number[]>) => ({
  endpoint_id,
  items: Object.entries(items).map(([item_id, qs]) => ({ item_id, availabilities: qs.map((quantity) => ({ quantity })) })),
});

test('first stock point covering every item in the ordered quantity', () => {
  const r = selectCandidates(samplePayload('c00'), S);
  assert.equal(r.decision.selected, 'store_lyon_02');
  assert.deepEqual(r.candidates.map((c) => c.endpoint_id), ['store_lyon_02']);
  assert.deepEqual(r.decision.evaluated[0].missing.sort(), ['SKU_PANTS_BLUE_32', 'SKU_SHIRT_RED_M']);
});

test('the selected candidate is returned as received', () => {
  const p = samplePayload('c00');
  const r = selectCandidates(p, S);
  assert.deepEqual(r.candidates[0], p.sourcing_candidates[1]);
});

test('availabilities are summed; quantity 1 when the order cannot be read', () => {
  const r = selectCandidates({ sourcing_candidates: [cand('A', { X: [0] }), cand('B', { X: [0, 1] })] }, S);
  assert.equal(r.decision.selected, 'B');
  assert.deepEqual(r.decision.required, { X: 1 });
});

test('an item missing from a candidate makes it unavailable', () => {
  const r = selectCandidates({ sourcing_candidates: [cand('A', { X: [5] }), cand('B', { X: [5], Y: [5] })] }, S);
  assert.equal(r.decision.selected, 'B');
});

test('requireAllItems=false: first stock point with any availability', () => {
  const r = selectCandidates({ sourcing_candidates: [cand('A', { X: [0], Y: [0] }), cand('B', { X: [1], Y: [0] })] }, { ...S, requireAllItems: false });
  assert.equal(r.decision.selected, 'B');
});

test('no match: empty list or candidates unchanged', () => {
  const p = { sourcing_candidates: [cand('A', { X: [0] }), cand('B', { X: [0] })] };
  assert.deepEqual(selectCandidates(p, S).candidates, []);
  assert.equal(selectCandidates(p, S).decision.outcome, 'no_match');
  assert.equal(selectCandidates(p, { ...S, noMatch: 'unchanged' }).candidates.length, 2);
});

test('no candidate and malformed payloads do not throw', () => {
  assert.equal(selectCandidates({}, S).decision.outcome, 'no_candidate');
  assert.equal(selectCandidates({ sourcing_candidates: [null, 3, { items: 'x' }] }, S).decision.outcome, 'no_match');
});

test('context nested or at the top level', () => {
  assert.deepEqual(contextOf({ context: { site_id: 'c00', order_id: 'O1', ruleset_id: 'R', rule_index: 2 } }), { siteId: 'c00', orderId: 'O1', rulesetId: 'R', ruleIndex: 2 });
  assert.deepEqual(contextOf({ site_id: 'c01', order_id: 'O2' }), { siteId: 'c01', orderId: 'O2', rulesetId: undefined, ruleIndex: undefined });
});

test('ordered quantities: summed per item, 1 by default', () => {
  const q = orderedQuantities({ additional_data: { order: { order_items: [{ item_id: 'X' }, { item_id: 'X', quantity: 2 }, { item: { id: 'Y' } }] } } });
  assert.deepEqual(Object.fromEntries(q), { X: 3, Y: 1 });
});

test('settings: defaults for invalid values', () => {
  assert.deepEqual(hookSettings({ noMatch: 'x', retentionDays: 0, requireAllItems: false }), { ...S, requireAllItems: false });
});

test('signature: HMAC-SHA256 hex of "t.body", any of h0/h1/h2, expiry', () => {
  const body = '{"a":1}';
  const now = Date.now();
  const ts = Math.floor(now / 1000);
  const header = sign(body, 'secret', ts);
  assert.equal(checkSignature(header, body, 'secret', now), 'valid');
  assert.equal(checkSignature(header, body + ' ', 'secret', now), 'invalid');
  assert.equal(checkSignature(header, body, 'other', now), 'invalid');
  assert.equal(checkSignature(`t=${ts},h0=00,h1=${header.split('h0=')[1]}`, body, 'secret', now), 'valid');
  assert.equal(checkSignature(sign(body, 'secret', ts - 7 * 3600), body, 'secret', now), 'expired');
  assert.equal(checkSignature(null, body, 'secret', now), 'missing');
  assert.equal(checkSignature(null, body, null, now), 'not_checked');
});
