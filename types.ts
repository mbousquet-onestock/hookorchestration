// Types shared by the screens.

/** Settings of the sourcing hook (settings.hook, see api/_lib/sourcing.ts). */
export interface HookSettings {
  strategy: 'first_available';
  requireAllItems: boolean;
  noMatch: 'empty' | 'unchanged';
  onError: 'open' | 'closed';
  retentionDays: number;
}

/** Settings of the site (api/config.ts), free JSON. */
export type SiteSettings = Record<string, unknown> & { stockPointType?: string; hook: HookSettings };

export interface SiteConfig {
  env: string;
  siteId: string;
  apiUser: string;
  hasPassword: boolean;
  connected: boolean;
  tokenAt: string | null;
  hasHookSecret: boolean;
  settings: SiteSettings;
}

export type HookOutcome = 'selected' | 'no_match' | 'no_candidate' | 'fail_open' | 'fail_closed' | 'rejected' | 'invalid_request';
export type SignatureCheck = 'valid' | 'invalid' | 'expired' | 'missing' | 'not_checked';

/** Traced call of the hook (GET /api/calls?resource=list). */
export interface HookCallSummary {
  id: number;
  env: string;
  site_id: string;
  created_at: string;
  source: 'onestock' | 'test';
  hook_name: string | null;
  order_id: string | null;
  ruleset_id: string | null;
  rule_index: number | null;
  http_status: number;
  outcome: HookOutcome;
  signature: SignatureCheck;
  duration_ms: number;
  candidates_in: number | null;
  candidates_out: number | null;
  selected_endpoint: string | null;
  error: string | null;
}

export interface Decision {
  strategy: string;
  required: Record<string, number>;
  evaluated: { endpointId: string; ok: boolean; available: Record<string, number>; missing: string[] }[];
  selected: string | null;
  outcome: string;
  reason: string;
}

export interface HookCallDetail extends HookCallSummary {
  request_headers: Record<string, string> | null;
  request_body: string;
  response_body: string;
  decision: Decision | null;
}

export interface HookStats {
  hours: number;
  total: number;
  onestock: number;
  errors: number;
  selected: number;
  no_match: number;
  over_1s: number;
  avg_ms: number;
  p50_ms: number;
  p95_ms: number;
  max_ms: number;
  last_at: string | null;
}

export interface HookTestResult {
  id: number | null;
  status: number;
  outcome: HookOutcome;
  durationMs: number;
  response: unknown;
  decision: Decision | null;
}
