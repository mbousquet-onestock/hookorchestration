// Configuration of the sourcing hook: URL to declare in OneStock, signature secret, selection strategy and behaviour
// when nothing matches or on error, retention of the trace; test of the hook on a payload.
import React, { useEffect, useState } from 'react';
import type { HookSettings, HookTestResult, SiteConfig } from '../types';
import type { HostContext } from '../services/context';
import { site } from '../services/site';
import { ApiError } from '../services/api';
import { samplePayload } from '../services/hook-sample';
import { t } from '../services/i18n';
import { OsAlert, OsBadge, OsButton, OsField, OsIcon, OsLoading, OsSwitch } from './os';
import { AdminKeyCard, DecisionTable, Duration, JsonBlock, OutcomeBadge } from './hook-ui';

const Choice: React.FC<{ on: boolean; onClick: () => void; title: string; text: string }> = ({ on, onClick, title, text }) => (
  <button type="button" className={`os-choice ${on ? 'on' : ''}`} onClick={onClick} aria-pressed={on} style={{ textAlign: 'left', flex: 1, minWidth: 240 }}>
    <span className="act"><OsIcon icon={on ? 'radio-button-checked' : 'radio-button-unchecked'} /></span>
    <span className="os-col" style={{ gap: 2 }}>
      <span className="os-label-m">{title}</span>
      <span className="os-body-s t-secondary">{text}</span>
    </span>
  </button>
);

const CopyField: React.FC<{ label: string; value: string; hint?: string }> = ({ label, value, hint }) => {
  const [copied, setCopied] = useState(false);
  return (
    <OsField label={label} hint={hint}>
      <div className="os-row" style={{ flexWrap: 'nowrap' }}>
        <input className="os-input" style={{ flex: 1, minWidth: 0 }} readOnly value={value} onFocus={(e) => e.target.select()} />
        <OsButton kind="secondary" icon={copied ? 'check' : 'copy'} onClick={() => navigator.clipboard?.writeText(value).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); })}>
          {copied ? t('Copied') : t('Copy')}
        </OsButton>
      </div>
    </OsField>
  );
};

export const HookTab: React.FC<{ context: HostContext; onSaved: () => void }> = ({ context, onSaved }) => {
  const [cfg, setCfg] = useState<SiteConfig | null>(null);
  const [hook, setHook] = useState<HookSettings | null>(null);
  const [secret, setSecret] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [needsKey, setNeedsKey] = useState(false);
  const [busy, setBusy] = useState(false);
  const [payload, setPayload] = useState(() => JSON.stringify(samplePayload(context.siteId), null, 2));
  const [hookName, setHookName] = useState('');
  const [test, setTest] = useState<HookTestResult | null>(null);
  const [testError, setTestError] = useState<string | null>(null);

  const load = async () => {
    try {
      const c = await site(context).config();
      setCfg(c);
      setHook(c.settings.hook);
    } catch (e) {
      setError(t('Database unavailable: {error}', { error: (e as Error).message }));
    }
  };
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [context]);

  const run = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await fn();
      setNotice(done);
      setSecret('');
      await load();
      onSaved();
    } catch (e) {
      if (e instanceof ApiError && e.status === 403) setNeedsKey(true);
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const runTest = async () => {
    setTestError(null);
    setTest(null);
    let parsed: unknown;
    try {
      parsed = JSON.parse(payload);
    } catch (e) {
      return setTestError(t('The payload is not valid JSON: {error}', { error: (e as Error).message }));
    }
    setBusy(true);
    try {
      setTest(await site(context).testHook(parsed, hookName || undefined));
    } catch (e) {
      setTestError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (!cfg || !hook) return error ? <OsAlert color="red">{error}</OsAlert> : <OsLoading text={t('Loading the configuration')} />;

  // OneStock appends /v1/sourcing_candidates to the configured URL: the environment goes in the path.
  const base = window.location.origin;
  const testEnv = context.env === 'prod' ? 'qualif' : context.env;
  const set = (patch: Partial<HookSettings>) => setHook({ ...hook, ...patch });

  return (
    <div className="os-col">
      {error && <OsAlert color="red">{error}</OsAlert>}
      {notice && <OsAlert color="green">{notice}</OsAlert>}
      {needsKey && <AdminKeyCard onDone={() => { setNeedsKey(false); setError(null); }} />}

      <section className="os-card os-col" style={{ gap: 16 }}>
        <h3 className="os-title-s" style={{ margin: 0 }}>{t('Hook URL')}</h3>
        <p className="os-body-m" style={{ margin: 0 }}>
          {t('Declare these URLs on the assignation rule (Assignation rulesets → rule → Hook URL / Test URL). The Test URL is used automatically outside production.')}
        </p>
        <CopyField label={t('Hook URL (production)')} value={`${base}/prod`} />
        <CopyField label={t('Test URL ({env})', { env: testEnv })} value={`${base}/${testEnv}`}
          hint={t('OneStock appends /v1/sourcing_candidates to these URLs. The site is read from the payload (context.site_id).')} />
      </section>

      <section className="os-card os-col" style={{ gap: 16 }}>
        <div className="os-row" style={{ justifyContent: 'space-between' }}>
          <h3 className="os-title-s" style={{ margin: 0 }}>{t('Signature')}</h3>
          {cfg.hasHookSecret ? <OsBadge text={t('Secret saved: signature checked')} color="green" icon="check" /> : <OsBadge text={t('No secret: signature not checked')} color="orange" />}
        </div>
        {!cfg.hasHookSecret && (
          <OsAlert color="orange">{t('Without a secret, anyone who knows the URL can call the hook. Save the hash key selected on the rule (Hooks Secret manager) before going to production.')}</OsAlert>
        )}
        <form className="os-row" style={{ alignItems: 'flex-end' }} onSubmit={(e) => { e.preventDefault(); run(() => site(context).saveConfig({ hookSecret: secret }), t('Secret saved.')); }}>
          <OsField label={t('Hash key of the hook')} htmlFor="hk-secret" hint={t('Stored encrypted, never sent back to the browser.')}>
            <input id="hk-secret" type="password" className="os-input" style={{ width: 360 }} autoComplete="off" value={secret}
              placeholder={cfg.hasHookSecret ? '••••••••' : ''} onChange={(e) => setSecret(e.target.value)} required />
          </OsField>
          <OsButton type="submit" icon="save" disabled={busy || !secret}>{t('Save secret')}</OsButton>
          {cfg.hasHookSecret && (
            <OsButton kind="tertiary" color="red" icon="trash" disabled={busy} onClick={() => run(() => site(context).saveConfig({ hookSecret: '' }), t('Secret removed.'))}>{t('Remove secret')}</OsButton>
          )}
        </form>
      </section>

      <section className="os-card os-col" style={{ gap: 16 }}>
        <h3 className="os-title-s" style={{ margin: 0 }}>{t('Selection strategy')}</h3>
        <OsField label={t('Strategy')} htmlFor="hk-strategy" hint={t('The candidates are read in the order sent by OneStock (order of the rule).')}>
          <select id="hk-strategy" className="os-input" style={{ width: 360 }} value={hook.strategy} onChange={(e) => set({ strategy: e.target.value as HookSettings['strategy'] })}>
            <option value="first_available">{t('First available stock point')}</option>
          </select>
        </OsField>
        <OsSwitch checked={hook.requireAllItems} onChange={(v) => set({ requireAllItems: v })}
          label={t('The stock point must have every item in the ordered quantity')} />
        <p className="os-hint" style={{ margin: 0 }}>
          {hook.requireAllItems
            ? t('Items considered: those of the candidates; quantity: the ordered quantity read in additional_data.order, 1 otherwise.')
            : t('The first stock point with at least one available item is selected.')}
        </p>

        <div className="os-col" style={{ gap: 8 }}>
          <span className="os-label-m">{t('When no stock point is available')}</span>
          <div className="os-row" style={{ alignItems: 'stretch' }}>
            <Choice on={hook.noMatch === 'empty'} onClick={() => set({ noMatch: 'empty' })} title={t('Return no candidate')} text={t('OneStock moves to the next rule.')} />
            <Choice on={hook.noMatch === 'unchanged'} onClick={() => set({ noMatch: 'unchanged' })} title={t('Return the candidates unchanged')} text={t('OneStock goes on with the candidates of the rule.')} />
          </div>
        </div>
        <div className="os-col" style={{ gap: 8 }}>
          <span className="os-label-m">{t('On error in the extension')}</span>
          <div className="os-row" style={{ alignItems: 'stretch' }}>
            <Choice on={hook.onError === 'open'} onClick={() => set({ onError: 'open' })} title={t('Fail open')} text={t('Return the candidates received unchanged.')} />
            <Choice on={hook.onError === 'closed'} onClick={() => set({ onError: 'closed' })} title={t('Fail closed')} text={t('Return no candidate.')} />
          </div>
        </div>
        <OsField label={t('Keep the calls (days)')} htmlFor="hk-retention" hint={t('Older calls are deleted by the scheduled jobs.')}>
          <input id="hk-retention" type="number" min={1} max={365} className="os-input num" style={{ width: 120 }} value={hook.retentionDays}
            onChange={(e) => set({ retentionDays: Math.min(365, Math.max(1, Math.round(Number(e.target.value) || 1))) })} />
        </OsField>
        <div className="os-row" style={{ justifyContent: 'flex-end' }}>
          <OsButton icon="save" disabled={busy} onClick={() => run(() => site(context).saveConfig({ settings: { hook } }), t('Configuration saved. It applies to the next calls (within 30 seconds).'))}>
            {t('Save configuration')}
          </OsButton>
        </div>
      </section>

      <section className="os-card os-col" style={{ gap: 16 }}>
        <div className="os-row" style={{ justifyContent: 'space-between' }}>
          <h3 className="os-title-s" style={{ margin: 0 }}>{t('Test the hook')}</h3>
          <OsButton kind="tertiary" icon="refresh" onClick={() => setPayload(JSON.stringify(samplePayload(context.siteId), null, 2))}>{t('Reset the example')}</OsButton>
        </div>
        <p className="os-body-m" style={{ margin: 0 }}>{t('Runs the saved configuration on this payload, without signature. The call is traced as a test.')}</p>
        <OsField label={t('Hook name (optional)')} htmlFor="hk-test-name">
          <input id="hk-test-name" className="os-input" style={{ width: 280 }} value={hookName} onChange={(e) => setHookName(e.target.value)} />
        </OsField>
        <OsField label={t('Payload sent by OneStock')} htmlFor="hk-payload">
          <textarea id="hk-payload" className="hk-code" spellCheck={false} value={payload} onChange={(e) => setPayload(e.target.value)} />
        </OsField>
        <div className="os-row" style={{ justifyContent: 'flex-end' }}>
          <OsButton icon="play" disabled={busy} onClick={runTest}>{t('Run the test')}</OsButton>
        </div>
        {testError && <OsAlert color="red">{testError}</OsAlert>}
        {test && (
          <div className="os-col" style={{ gap: 16 }}>
            <div className="os-row">
              <OutcomeBadge outcome={test.outcome} />
              <span className="t-secondary">HTTP {test.status}</span>
              <span>· <Duration ms={test.durationMs} /></span>
            </div>
            {test.decision && <DecisionTable decision={test.decision} />}
            <JsonBlock title={t('Response')} text={JSON.stringify(test.response)} />
          </div>
        )}
      </section>
    </div>
  );
};
