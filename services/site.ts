// Calls of the screens to the extension's own API (/api/*). The OneStock credentials and the hook secret never reach
// the browser.
import type { HookCallDetail, HookCallSummary, HookStats, HookTestResult, SiteConfig, SiteSettings } from '../types';
import { api } from './api';
import type { HostContext } from './context';
import { LANG } from './i18n';

export type CallFilters = { outcome?: string; source?: string; q?: string; envs?: 'all' };

export const site = (ctx: HostContext) => ({
  config: () => api<SiteConfig>(ctx, 'config'),
  saveConfig: (u: { apiUser?: string; password?: string; hookSecret?: string; settings?: Partial<SiteSettings> }) => api(ctx, 'config', { method: 'PUT', body: u }),
  testConnection: (apiUser?: string, password?: string) => api(ctx, 'login', { method: 'POST', body: { apiUser, password } }),
  /** Traced calls of the sourcing hook (api/calls.ts). */
  calls: (f: CallFilters, before?: number) =>
    api<{ calls: HookCallSummary[]; next: number | null }>(ctx, 'calls', { query: { resource: 'list', ...f, before } }),
  call: (id: number, envs?: 'all') => api<{ call: HookCallDetail }>(ctx, 'calls', { query: { resource: 'detail', id, envs } }).then((r) => r.call),
  stats: (hours: number, envs?: 'all') => api<{ stats: HookStats }>(ctx, 'calls', { query: { resource: 'stats', hours, envs } }).then((r) => r.stats),
  testHook: (payload: unknown, hookName?: string) => api<HookTestResult>(ctx, 'calls', { method: 'POST', query: { resource: 'test' }, body: { payload, hookName } }),
  clearCalls: () => api<{ deleted: number }>(ctx, 'calls', { method: 'DELETE' }),
  /** OneStock catalogue (api/catalog.ts). */
  endpoints: () => api<{ endpoints: { id: string; name: string; classification: Record<string, string[]> }[] }>(ctx, 'catalog', { query: { resource: 'endpoints' } }),
  itemNames: (ids: string[]) => api<{ names: Record<string, string> }>(ctx, 'catalog', { method: 'POST', query: { resource: 'items' }, body: { ids, lang: LANG } }),
  /** Documents of a collection of the site (api/data.ts). */
  list: <T>(collection: string) => api<{ items: T[] }>(ctx, 'data', { query: { collection } }).then((r) => r.items),
  save: (collection: string, doc: { id: string }) => api(ctx, 'data', { method: 'PUT', query: { collection }, body: doc }),
  remove: (collection: string, id: string) => api(ctx, 'data', { method: 'DELETE', query: { collection, id } }),
});
