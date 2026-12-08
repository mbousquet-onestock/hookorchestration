// Settings tab, invisible until hovered (or opened with ?settings in the URL):
//  - settings key, when the deployment sets SETTINGS_ADMIN_KEY;
//  - environment and site ID (from OneStock when the extension runs inside it);
//  - OneStock API user and password: tested with POST /login, saved encrypted server side;
//  The settings of the sourcing hook are in the Configuration tab (HookTab.tsx).
import React, { useEffect, useState } from 'react';
import type { SiteConfig } from '../types';
import type { HostContext } from '../services/context';
import { site } from '../services/site';
import { ApiError, getAdminKey, setAdminKey } from '../services/api';
import { OsAlert, OsBadge, OsButton, OsField, OsSwitch } from './os';
import { setShowAllEnvs, showAllEnvs } from '../services/prefs';
import { dateTime, t } from '../services/i18n';

export const SettingsTab: React.FC<{
  context: HostContext | null;
  onContextChange: (ctx: { env: string; siteId: string }) => void;
  onSaved: () => void;
}> = ({ context, onContextChange, onSaved }) => {
  const fromHost = context?.source === 'url' || context?.source === 'host';
  const [cfg, setCfg] = useState<SiteConfig | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [needsKey, setNeedsKey] = useState(false);
  const [adminKey, setKey] = useState(getAdminKey());
  const [env, setEnv] = useState(context?.env ?? 'qualif');
  const [siteId, setSiteId] = useState(context?.siteId ?? new URLSearchParams(window.location.search).get('site_id') ?? '');
  const [apiUser, setApiUser] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [allEnvs, setAllEnvs] = useState(showAllEnvs());

  const load = async () => {
    if (!context) return;
    try {
      const c = await site(context).config();
      setCfg(c);
      setApiUser(c.apiUser);
    } catch (e) {
      setError(t('Database unavailable: {error}', { error: (e as Error).message }));
    }
  };
  useEffect(() => {
    setEnv(context?.env ?? 'qualif');
    setSiteId(context?.siteId ?? siteId);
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
      setPassword('');
      await load();
      onSaved();
    } catch (e) {
      if (e instanceof ApiError && e.status === 403) setNeedsKey(true);
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const saveContext = () => {
    const e = env.trim().toLowerCase();
    const s = siteId.trim().toLowerCase();
    if (!/^[a-z0-9-]{1,20}$/.test(e)) return setError(t('Invalid environment.'));
    if (!/^[a-z0-9_-]{1,32}$/.test(s)) return setError(t('Invalid site ID, e.g. c00.'));
    setError(null);
    setNotice(t('Environment saved in this browser.'));
    onContextChange({ env: e, siteId: s });
  };

  return (
    <div className="os-col">
      {error && <OsAlert color="red">{error}</OsAlert>}
      {notice && <OsAlert color="green">{notice}</OsAlert>}

      {needsKey && (
        <section className="os-card os-col">
          <h3 className="os-title-s" style={{ margin: 0 }}>{t('Settings key')}</h3>
          <p className="os-label-s t-secondary" style={{ margin: 0 }}>{t('This deployment protects the settings with a key (SETTINGS_ADMIN_KEY).')}</p>
          <div className="os-row" style={{ alignItems: 'flex-end' }}>
            <OsField label={t('Key')} htmlFor="st-key">
              <input id="st-key" type="password" className="os-input" style={{ width: 280 }} value={adminKey} onChange={(e) => setKey(e.target.value)} autoComplete="off" />
            </OsField>
            <OsButton kind="secondary" onClick={() => { setAdminKey(adminKey); setNeedsKey(false); setError(null); }}>{t('Use key')}</OsButton>
          </div>
        </section>
      )}

      <section className="os-card os-col" style={{ gap: 16 }}>
        <div className="os-row" style={{ justifyContent: 'space-between' }}>
          <h3 className="os-title-s" style={{ margin: 0 }}>{t('Environment connection')}</h3>
          {cfg?.connected ? <OsBadge text={t('Connected')} color="green" icon="check" /> : <OsBadge text={t('Not connected')} color="grey" />}
        </div>
        <div className="os-form">
          <OsField label={t('Environment')} htmlFor="st-env" hint={fromHost ? t('From the OneStock API URL') : t('qualif, prod…')}>
            <input id="st-env" className="os-input" list="st-envs" value={env} disabled={fromHost} onChange={(e) => setEnv(e.target.value)} />
            <datalist id="st-envs"><option value="qualif" /><option value="prod" /></datalist>
          </OsField>
          <OsField label={t('Site ID')} htmlFor="st-site" hint={fromHost ? t('Provided by OneStock') : t('e.g. c00')}>
            <input id="st-site" className="os-input" value={siteId} disabled={fromHost} onChange={(e) => setSiteId(e.target.value)} />
          </OsField>
          {!fromHost && <div><OsButton kind="secondary" icon="save" onClick={saveContext}>{t('Save environment')}</OsButton></div>}
        </div>
        {context ? (
          <>
            <form className="os-form" onSubmit={(e) => { e.preventDefault(); run(() => site(context).testConnection(apiUser.trim(), password || undefined), t('Connection succeeded. Credentials saved for this environment and site.')); }}>
              <OsField label={t('API user')} htmlFor="st-user">
                <input id="st-user" className="os-input" autoComplete="username" value={apiUser} onChange={(e) => setApiUser(e.target.value)} required />
              </OsField>
              <OsField label={t('Password')} htmlFor="st-pwd" hint={cfg?.hasPassword ? t('A password is saved. Leave empty to keep it.') : undefined}>
                <input id="st-pwd" type="password" className="os-input" autoComplete="current-password" value={password} placeholder={cfg?.hasPassword ? '••••••••' : ''}
                  onChange={(e) => setPassword(e.target.value)} required={!cfg?.hasPassword} />
              </OsField>
              <div><OsButton type="submit" icon="check" disabled={busy}>{t('Test and save connection')}</OsButton></div>
            </form>
            <p className="os-hint" style={{ margin: 0 }}>
              {t('Last token: {date}. The token is requested with POST /login and kept server side; the password is stored encrypted and never sent back to the browser.', { date: cfg?.tokenAt ? dateTime(new Date(cfg.tokenAt)) : '—' })}
            </p>
          </>
        ) : (
          <OsAlert>{t('Enter and save the environment and the site ID to set the API credentials.')}</OsAlert>
        )}
      </section>

      <section className="os-card os-col" style={{ gap: 16 }}>
        <h3 className="os-title-s" style={{ margin: 0 }}>{t('Calls display')}</h3>
        <OsSwitch checked={allEnvs} onChange={(v) => { setAllEnvs(v); setShowAllEnvs(v); }} label={t('Show the calls of every environment')} />
        <p className="os-hint" style={{ margin: 0 }}>
          {t('The Calls tab then lists the calls of the site in every environment (prod, qualif…), with an Environment column. Saved in this browser.')}
        </p>
      </section>
    </div>
  );
};
