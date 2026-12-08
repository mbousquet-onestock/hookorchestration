// Calls of the sourcing hook: indicators (volume, errors, durations), filters, list and detail of a call
// (headers, request and response payloads, decision of the strategy).
import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { HookCallDetail, HookCallSummary, HookOutcome, HookStats } from '../types';
import type { HostContext } from '../services/context';
import { CallFilters, site } from '../services/site';
import { showAllEnvs } from '../services/prefs';
import { dateTime, num, t } from '../services/i18n';
import { OsAlert, OsBadge, OsButton, OsField, OsLoading, OsSwitch } from './os';
import { DecisionTable, Duration, fmtMs, JsonBlock, OUTCOME_IDS, OutcomeBadge, outcomeLabel, SignatureBadge } from './hook-ui';

const PERIODS = [
  { hours: 1, label: 'Last hour' },
  { hours: 24, label: 'Last 24 hours' },
  { hours: 24 * 7, label: 'Last 7 days' },
  { hours: 24 * 30, label: 'Last 30 days' },
];
const REFRESH_MS = 10_000;

const Kpis: React.FC<{ s: HookStats }> = ({ s }) => {
  const errorRate = s.total ? (s.errors / s.total) * 100 : 0;
  return (
    <div className="hk-kpis">
      <div className="os-kpi"><span className="v">{num(s.total)}</span><span className="l">{t('Calls')}</span></div>
      <div className="os-kpi"><span className="v">{num(s.selected)}</span><span className="l">{t('Stock point selected')}</span></div>
      <div className="os-kpi"><span className="v">{num(s.no_match)}</span><span className="l">{t('No stock point')}</span></div>
      <div className="os-kpi">
        <span className={`v ${s.errors ? 't-red' : ''}`}>{num(s.errors)}{s.total ? <small className="os-body-s t-secondary"> ({num(Math.round(errorRate * 10) / 10)} %)</small> : null}</span>
        <span className="l">{t('Errors')}</span>
      </div>
      <div className="os-kpi"><span className="v">{fmtMs(s.avg_ms)}</span><span className="l">{t('Average duration')}</span></div>
      <div className="os-kpi"><span className="v"><Duration ms={s.p95_ms} /></span><span className="l">{t('95th percentile')}</span></div>
      <div className="os-kpi"><span className="v"><Duration ms={s.max_ms} /></span><span className="l">{t('Maximum')}</span></div>
      <div className="os-kpi"><span className={`v ${s.over_1s ? 't-red' : ''}`}>{num(s.over_1s)}</span><span className="l">{t('Over 1 second')}</span></div>
    </div>
  );
};

const Detail: React.FC<{ context: HostContext; id: number; envs?: 'all'; onClose: () => void }> = ({ context, id, envs, onClose }) => {
  const [call, setCall] = useState<HookCallDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    setCall(null);
    setError(null);
    site(context).call(id, envs).then((c) => alive && setCall(c), (e: Error) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, [context, id, envs]);

  return (
    <section className="os-card os-col" style={{ gap: 16 }}>
      <div className="os-row" style={{ justifyContent: 'space-between' }}>
        <h3 className="os-title-s" style={{ margin: 0 }}>{t('Call #{id}', { id })}</h3>
        <OsButton kind="tertiary" round icon="close" aria-label={t('Close')} title={t('Close')} onClick={onClose} />
      </div>
      {error && <OsAlert color="red">{error}</OsAlert>}
      {!call && !error && <OsLoading text={t('Loading the call')} />}
      {call && (
        <>
          <dl className="os-kv">
            <dt>{t('Date')}</dt><dd>{dateTime(new Date(call.created_at))}</dd>
            <dt>{t('Environment')}</dt><dd>{call.env}</dd>
            <dt>{t('Source')}</dt><dd>{call.source === 'test' ? t('Test from the extension') : 'OneStock'}</dd>
            <dt>{t('Outcome')}</dt><dd><OutcomeBadge outcome={call.outcome} /> <span className="t-secondary">HTTP {call.http_status}</span></dd>
            <dt>{t('Duration')}</dt><dd><Duration ms={call.duration_ms} /> <span className="os-hint">{t('processing time in the extension, without the network')}</span></dd>
            <dt>{t('Signature')}</dt><dd><SignatureBadge value={call.signature} /></dd>
            <dt>{t('Hook')}</dt><dd>{call.hook_name ?? '—'}</dd>
            <dt>{t('Order')}</dt><dd>{call.order_id ?? '—'}</dd>
            <dt>{t('Ruleset / rule')}</dt><dd>{call.ruleset_id ?? '—'}{call.rule_index !== null ? ` / ${call.rule_index}` : ''}</dd>
            <dt>{t('Candidates')}</dt><dd>{t('{in} received, {out} returned', { in: call.candidates_in ?? '—', out: call.candidates_out ?? '—' })}</dd>
            {call.error && <><dt>{t('Error')}</dt><dd className="t-red">{call.error}</dd></>}
          </dl>
          {call.decision && (
            <div className="os-col" style={{ gap: 8 }}>
              <h4 className="os-label-l" style={{ margin: 0 }}>{t('Decision')}</h4>
              <DecisionTable decision={call.decision} />
            </div>
          )}
          <div className="hk-split">
            <JsonBlock title={t('Request')} text={call.request_body} />
            <JsonBlock title={t('Response')} text={call.response_body} />
          </div>
          {call.request_headers && <JsonBlock title={t('Request headers')} text={JSON.stringify(call.request_headers)} />}
        </>
      )}
    </section>
  );
};

export const CallsTab: React.FC<{ context: HostContext }> = ({ context }) => {
  const [hours, setHours] = useState(24);
  const [stats, setStats] = useState<HookStats | null>(null);
  const [calls, setCalls] = useState<HookCallSummary[] | null>(null);
  const [next, setNext] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const allEnvs = showAllEnvs();
  const envs = allEnvs ? ('all' as const) : undefined;
  const [filters, setFilters] = useState<CallFilters>({ envs });
  const [search, setSearch] = useState('');
  const [auto, setAuto] = useState(true);
  const [selected, setSelected] = useState<number | null>(null);
  const [tick, setTick] = useState(0);
  /** true once older pages were loaded: auto-refresh then only replaces the newest page. */
  const extended = useRef(false);

  const load = useCallback(async () => {
    try {
      const [s, list] = await Promise.all([site(context).stats(hours, envs), site(context).calls(filters)]);
      setStats(s);
      if (extended.current) {
        // Keeps the older pages already loaded: the newest page replaces the head of the list.
        const oldest = list.calls[list.calls.length - 1]?.id ?? Infinity;
        setCalls((prev) => [...list.calls, ...(prev ?? []).filter((c) => c.id < oldest)]);
      } else {
        setCalls(list.calls);
        setNext(list.next);
      }
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [context, hours, filters]);

  useEffect(() => {
    extended.current = false;
    setCalls(null);
    setNext(null);
  }, [context, hours, filters]);
  useEffect(() => {
    load();
  }, [load, tick]);
  useEffect(() => {
    if (!auto) return;
    const h = setInterval(() => setTick((n) => n + 1), REFRESH_MS);
    return () => clearInterval(h);
  }, [auto]);

  const more = async () => {
    if (next === null || !calls) return;
    try {
      const r = await site(context).calls(filters, next);
      extended.current = true;
      setCalls([...calls, ...r.calls]);
      setNext(r.next);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const cols = allEnvs ? 9 : 8;
  const applySearch = () => setFilters((f) => ({ ...f, q: search.trim() || undefined }));

  return (
    <div className="os-col">
      {error && <OsAlert color="red">{t('The calls could not be loaded: {error}', { error })}</OsAlert>}

      <section className="os-card os-col" style={{ gap: 16 }}>
        <div className="os-row" style={{ justifyContent: 'space-between' }}>
          <div className="os-row">
            <h2 className="os-title-m" style={{ margin: 0 }}>{t('Hook activity')}</h2>
            <OsBadge text={allEnvs ? t('All environments') : t('Environment: {env}', { env: context.env })} color={allEnvs ? 'blue' : 'grey'} secondary />
          </div>
          <div className="os-row">
            <select className="os-input" style={{ width: 200 }} aria-label={t('Period')} value={hours} onChange={(e) => setHours(Number(e.target.value))}>
              {PERIODS.map((p) => <option key={p.hours} value={p.hours}>{t(p.label)}</option>)}
            </select>
            <OsSwitch checked={auto} onChange={setAuto} label={t('Auto refresh')} />
            <OsButton kind="secondary" icon="refresh" onClick={() => setTick((n) => n + 1)}>{t('Refresh')}</OsButton>
          </div>
        </div>
        {stats ? <Kpis s={stats} /> : <OsLoading text={t('Loading indicators')} />}
        {stats && stats.p95_ms > 800 && (
          <OsAlert color="orange">{t('OneStock waits 1 second at most for the hook: calls close to this limit risk being handled as failed.')}</OsAlert>
        )}
      </section>

      <section className="os-card flush">
        <div className="os-card-head" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
          <h3 className="os-title-s" style={{ margin: 0 }}>{t('Calls')}</h3>
          <div className="os-row" style={{ alignItems: 'flex-end' }}>
            <OsField label={t('Outcome')} htmlFor="hk-outcome">
              <select id="hk-outcome" className="os-input" value={filters.outcome ?? ''} onChange={(e) => setFilters((f) => ({ ...f, outcome: e.target.value || undefined }))}>
                <option value="">{t('All')}</option>
                <option value="fail_open,fail_closed,rejected,invalid_request">{t('Errors only')}</option>
                {OUTCOME_IDS.map((o) => <option key={o} value={o}>{outcomeLabel(o as HookOutcome)}</option>)}
              </select>
            </OsField>
            <OsField label={t('Source')} htmlFor="hk-source">
              <select id="hk-source" className="os-input" value={filters.source ?? ''} onChange={(e) => setFilters((f) => ({ ...f, source: e.target.value || undefined }))}>
                <option value="">{t('All')}</option>
                <option value="onestock">OneStock</option>
                <option value="test">{t('Tests')}</option>
              </select>
            </OsField>
            <OsField label={t('Search')} htmlFor="hk-q">
              <input id="hk-q" className="os-input" style={{ width: 220 }} placeholder={t('Order, stock point, hook…')} value={search}
                onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') applySearch(); }} onBlur={applySearch} />
            </OsField>
          </div>
        </div>
        {!calls ? (
          <div style={{ padding: 16 }}><OsLoading text={t('Loading the calls')} /></div>
        ) : (
          <div className="os-table-wrap">
            <table className="os-table">
              <thead>
                <tr>
                  <th>{t('Date')}</th>
                  {allEnvs && <th>{t('Environment')}</th>}
                  <th>{t('Order')}</th>
                  <th>{t('Hook')}</th>
                  <th>{t('Outcome')}</th>
                  <th>{t('Selected stock point')}</th>
                  <th className="r">{t('Candidates')}</th>
                  <th className="r">{t('Duration')}</th>
                  <th>{t('Signature')}</th>
                </tr>
              </thead>
              <tbody>
                {calls.map((c) => (
                  <React.Fragment key={c.id}>
                    <tr className={`clickable ${selected === c.id ? 'selected' : ''}`} onClick={() => setSelected(selected === c.id ? null : c.id)}>
                      <td>{dateTime(new Date(c.created_at))}{c.source === 'test' && <> <OsBadge text={t('Test')} color="purple" secondary /></>}</td>
                      {allEnvs && <td><OsBadge text={c.env} color={c.env === 'prod' ? 'orange' : 'grey'} secondary />{c.site_id === '_unknown' && <> <OsBadge text={t('Unknown site')} color="red" secondary /></>}</td>}
                      <td className="os-label-m">{c.order_id ?? '—'}</td>
                      <td>{c.hook_name ?? '—'}</td>
                      <td><OutcomeBadge outcome={c.outcome} /></td>
                      <td>{c.selected_endpoint ?? '—'}</td>
                      <td className="r">{c.candidates_in ?? '—'} → {c.candidates_out ?? '—'}</td>
                      <td className="r"><Duration ms={c.duration_ms} /></td>
                      <td><SignatureBadge value={c.signature} /></td>
                    </tr>
                    {selected === c.id && (
                      <tr className="detail"><td colSpan={cols}><Detail context={context} id={c.id} envs={envs} onClose={() => setSelected(null)} /></td></tr>
                    )}
                  </React.Fragment>
                ))}
                {!calls.length && <tr><td colSpan={cols} className="os-empty">{t('No call yet. Declare the hook URL on an assignation rule, or run a test from the Configuration tab.')}</td></tr>}
              </tbody>
            </table>
          </div>
        )}
        {next !== null && calls && calls.length > 0 && (
          <div className="os-row" style={{ justifyContent: 'center', padding: 12 }}>
            <OsButton kind="secondary" onClick={more}>{t('Load more')}</OsButton>
          </div>
        )}
      </section>
    </div>
  );
};
