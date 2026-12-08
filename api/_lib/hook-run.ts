// Processing of one call of the sourcing hook, shared by the hook itself (api/hook.ts) and the test of the screens
// (api/calls.ts?resource=test): signature, parsing, strategy, fail-open / fail-closed, trace.
import { HookCall, hookConfig, logCall } from './hook-log.js';
import type { Tenant } from './http.js';
import { candidatesOf, checkSignature, contextOf, DEFAULT_HOOK_SETTINGS, selectCandidates, type Decision, type SignatureCheck } from './sourcing.js';

export type HookResult = {
  status: number;
  body: Record<string, unknown>;
  outcome: string;
  decision: Decision | null;
  durationMs: number;
  /** Resolves with the ID of the traced call once it is saved. */
  logged: Promise<number | null>;
};

const LOGGED_HEADERS = ['onestock-hook-name', 'onestock-signature', 'content-type', 'user-agent', 'x-forwarded-for'];

export async function runHook(t: Tenant, rawBody: string, headers: Headers, source: HookCall['source'], payload: unknown): Promise<HookResult> {
  const start = performance.now();
  const ctx = contextOf(payload);
  const received = candidatesOf(payload);
  let status = 200;
  let outcome = 'selected';
  let signature: SignatureCheck = 'not_checked';
  let decision: Decision | null = null;
  let error: string | undefined;
  let body: Record<string, unknown>;

  let cfg: Awaited<ReturnType<typeof hookConfig>>;
  try {
    cfg = await hookConfig(t);
  } catch (e) {
    console.error(e);
    cfg = { settings: DEFAULT_HOOK_SETTINGS, secret: null };
    error = 'Configuration unavailable, default settings used';
  }
  const failMode = () => {
    outcome = cfg.settings.onError === 'open' ? 'fail_open' : 'fail_closed';
    return { sourcing_candidates: cfg.settings.onError === 'open' ? received : [] };
  };

  if (source === 'onestock') signature = checkSignature(headers.get('onestock-signature'), rawBody, cfg.secret);
  if (signature === 'invalid' || signature === 'missing' || signature === 'expired') {
    status = 401;
    outcome = 'rejected';
    error = `Signature ${signature}`;
    body = { error: 'Invalid signature' };
  } else if (payload === undefined) {
    status = 400;
    outcome = 'invalid_request';
    error = 'Body is not valid JSON';
    body = { error: 'Invalid JSON body' };
  } else {
    try {
      const r = selectCandidates(payload, cfg.settings);
      decision = r.decision;
      outcome = r.decision.outcome;
      body = { sourcing_candidates: r.candidates };
    } catch (e) {
      console.error(e);
      error = `Strategy error: ${(e as Error).message}`;
      body = failMode();
    }
  }

  const durationMs = performance.now() - start;
  const out = Array.isArray(body.sourcing_candidates) ? (body.sourcing_candidates as unknown[]) : undefined;
  const logged = logCall(t, {
    source,
    hookName: headers.get('onestock-hook-name')?.slice(0, 200) || undefined,
    orderId: ctx.orderId,
    rulesetId: ctx.rulesetId,
    ruleIndex: ctx.ruleIndex,
    httpStatus: status,
    outcome,
    signature,
    durationMs,
    candidatesIn: received.length,
    candidatesOut: out?.length,
    selectedEndpoint: decision?.selected ?? null,
    error,
    requestHeaders: Object.fromEntries(LOGGED_HEADERS.flatMap((h) => (headers.get(h) ? [[h, headers.get(h)!.slice(0, 500)]] : []))),
    requestBody: rawBody,
    responseBody: JSON.stringify(body),
    decision,
  }).catch((e) => {
    console.error('Hook call not traced', e);
    return null;
  });
  return { status, body, outcome, decision, durationMs, logged };
}
