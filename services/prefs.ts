// Display preferences kept in this browser (they apply whatever the environment opened).
const ALL_ENVS = 'hook.calls.all-envs';

export function showAllEnvs(): boolean {
  try {
    return localStorage.getItem(ALL_ENVS) === '1';
  } catch {
    return false;
  }
}

export function setShowAllEnvs(on: boolean) {
  try {
    if (on) localStorage.setItem(ALL_ENVS, '1');
    else localStorage.removeItem(ALL_ENVS);
  } catch {
    /* storage unavailable */
  }
}
