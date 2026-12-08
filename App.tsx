// Shell of the extension: OneStock context (environment + site ID), tabs (calls of the sourcing hook, configuration
// of the hook), hidden settings tab.
import React, { useCallback, useEffect, useState } from 'react';
import { ExtensionLayout } from './components/Layout';
import { OsLoading, OsTabs } from './components/os';
import { CallsTab } from './components/CallsTab';
import { HookTab } from './components/HookTab';
import { SettingsTab } from './components/SettingsTab';
import { HostContext, resolveHostContext, setManualContext } from './services/context';
import { t } from './services/i18n';

type Tab = 'calls' | 'hook' | 'settings';

/** ?settings (or #settings) in the URL opens the settings tab directly. */
const settingsRequested = () => {
  const u = new URL(window.location.href);
  return u.searchParams.has('settings') || /(^|[#&])settings\b/.test(u.hash);
};

const App: React.FC = () => {
  const [tab, setTab] = useState<Tab>(settingsRequested() ? 'settings' : 'calls');
  const [context, setContext] = useState<HostContext | null | undefined>(undefined);
  const [, setVersion] = useState(0);
  const reload = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    resolveHostContext().then((ctx) => {
      setContext(ctx);
      // First run outside OneStock: no environment known yet, show the settings so it can be entered.
      if (!ctx) setTab('settings');
    });
  }, []);

  if (context === undefined) return <ExtensionLayout><OsLoading text={t('Reading the OneStock context')} /></ExtensionLayout>;

  const tabs: { id: Tab; label: string; discreet?: boolean }[] = [
    { id: 'calls', label: t('Calls') },
    { id: 'hook', label: t('Configuration') },
    // Invisible until hovered (or selected).
    { id: 'settings', label: t('Settings'), discreet: true },
  ];

  return (
    <ExtensionLayout>
      <div className="os-col">
        <OsTabs tabs={tabs} value={tab} onChange={setTab} />
        {tab === 'calls' && context && <CallsTab context={context} />}
        {tab === 'hook' && context && <HookTab context={context} onSaved={reload} />}
        {tab === 'settings' && <SettingsTab context={context} onContextChange={(c) => setContext(setManualContext(c))} onSaved={reload} />}
      </div>
    </ExtensionLayout>
  );
};

export default App;
