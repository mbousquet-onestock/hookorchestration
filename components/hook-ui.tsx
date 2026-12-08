// Building blocks of the sourcing hook screens: outcome badges, durations, JSON blocks, decision table, settings key.
import React, { useState } from 'react';
import type { Decision, HookOutcome, SignatureCheck } from '../types';
import { getAdminKey, setAdminKey } from '../services/api';
import { num, t } from '../services/i18n';
import { OsBadge, OsButton, OsField, type OsColor } from './os';

const OUTCOMES: Record<HookOutcome, { label: string; color: OsColor }> = {
  selected: { label: 'Stock point selected', color: 'green' },
  no_match: { label: 'No stock point available', color: 'orange' },
  no_candidate: { label: 'No candidate received', color: 'grey' },
  fail_open: { label: 'Error: candidates returned', color: 'red' },
  fail_closed: { label: 'Error: no candidate returned', color: 'red' },
  rejected: { label: 'Rejected (signature)', color: 'red' },
  invalid_request: { label: 'Invalid request', color: 'red' },
};
export const OUTCOME_IDS = Object.keys(OUTCOMES) as HookOutcome[];
export const outcomeLabel = (o: HookOutcome) => t(OUTCOMES[o]?.label ?? o);

export const OutcomeBadge: React.FC<{ outcome: HookOutcome }> = ({ outcome }) => (
  <OsBadge text={outcomeLabel(outcome)} color={OUTCOMES[outcome]?.color ?? 'grey'} />
);

const SIGNATURES: Record<SignatureCheck, { label: string; color: OsColor }> = {
  valid: { label: 'Valid', color: 'green' },
  invalid: { label: 'Invalid', color: 'red' },
  expired: { label: 'Expired', color: 'red' },
  missing: { label: 'Missing', color: 'red' },
  not_checked: { label: 'Not checked', color: 'grey' },
};
export const SignatureBadge: React.FC<{ value: SignatureCheck }> = ({ value }) => (
  <OsBadge text={t(SIGNATURES[value]?.label ?? value)} color={SIGNATURES[value]?.color ?? 'grey'} secondary />
);

/** OneStock answers a hook within 1 second: durations close to it are shown in orange, beyond it in red. */
export const Duration: React.FC<{ ms: number }> = ({ ms }) => (
  <span className={ms > 1000 ? 't-red' : ms > 500 ? 't-orange' : undefined}>{fmtMs(ms)}</span>
);
export const fmtMs = (ms: number) => (ms >= 1000 ? `${num(Math.round(ms / 100) / 10)} s` : `${num(Math.round(ms * 10) / 10)} ms`);

const pretty = (text: string) => {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
};

/** JSON payload, indented, with a copy button. */
export const JsonBlock: React.FC<{ title: string; text: string }> = ({ title, text }) => {
  const [copied, setCopied] = useState(false);
  const shown = pretty(text);
  return (
    <div className="os-col" style={{ gap: 8, minWidth: 0 }}>
      <div className="os-row" style={{ justifyContent: 'space-between' }}>
        <h4 className="os-label-l" style={{ margin: 0 }}>{title}</h4>
        <OsButton kind="tertiary" icon={copied ? 'check' : 'copy'} onClick={() => navigator.clipboard?.writeText(shown).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); })}>
          {copied ? t('Copied') : t('Copy')}
        </OsButton>
      </div>
      <pre className="hk-code">{shown}</pre>
    </div>
  );
};

/** Candidates evaluated by the strategy, in the order received from OneStock. */
export const DecisionTable: React.FC<{ decision: Decision }> = ({ decision }) => {
  const items = Object.keys(decision.required);
  return (
    <div className="os-col" style={{ gap: 8 }}>
      <p className="os-body-m" style={{ margin: 0 }}>
        <span className="os-label-m">{t(decision.reason)}</span>
        {items.length > 0 && <span className="t-secondary"> · {t('Required: {items}', { items: items.map((i) => `${i} × ${decision.required[i]}`).join(', ') })}</span>}
      </p>
      {decision.evaluated.length > 0 && (
        <div className="os-table-wrap">
          <table className="os-table">
            <thead>
              <tr>
                <th>#</th>
                <th>{t('Stock point')}</th>
                {items.map((i) => <th key={i} className="r">{i}</th>)}
                <th>{t('Result')}</th>
              </tr>
            </thead>
            <tbody>
              {decision.evaluated.map((e, n) => (
                <tr key={`${e.endpointId}-${n}`} className={e.endpointId === decision.selected ? 'selected' : undefined}>
                  <td>{n + 1}</td>
                  <td className="os-label-m">{e.endpointId}</td>
                  {items.map((i) => (
                    <td key={i} className={`r ${e.missing.includes(i) ? 't-red' : ''}`}>{e.available[i] ?? 0}</td>
                  ))}
                  <td>
                    {e.endpointId === decision.selected ? <OsBadge text={t('Selected')} color="green" icon="check" />
                      : e.ok ? <span className="t-secondary">{t('Available, not needed')}</span>
                        : <span className="t-secondary">{t('Missing: {items}', { items: e.missing.join(', ') || '—' })}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};

/** Settings key asked when the deployment protects the settings (SETTINGS_ADMIN_KEY) and a change was refused. */
export const AdminKeyCard: React.FC<{ onDone: () => void }> = ({ onDone }) => {
  const [key, setKey] = useState(getAdminKey());
  return (
    <section className="os-card os-col">
      <h3 className="os-title-s" style={{ margin: 0 }}>{t('Settings key')}</h3>
      <p className="os-label-s t-secondary" style={{ margin: 0 }}>{t('This deployment protects the settings with a key (SETTINGS_ADMIN_KEY).')}</p>
      <div className="os-row" style={{ alignItems: 'flex-end' }}>
        <OsField label={t('Key')} htmlFor="hk-admin-key">
          <input id="hk-admin-key" type="password" className="os-input" style={{ width: 280 }} value={key} onChange={(e) => setKey(e.target.value)} autoComplete="off" />
        </OsField>
        <OsButton kind="secondary" onClick={() => { setAdminKey(key); onDone(); }}>{t('Use key')}</OsButton>
      </div>
    </section>
  );
};
