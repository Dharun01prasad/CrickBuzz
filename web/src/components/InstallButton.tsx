import { useSyncExternalStore } from 'react';
import { Download } from 'lucide-react';
import { installState } from '../lib/pwa';

/** Shown only when the browser offers to install the PWA (offline scorecard, home-screen icon). */
export function InstallButton() {
  const can = useSyncExternalStore(installState.subscribe, installState.canInstall, () => false);
  if (!can) return null;
  return (
    <button
      type="button"
      className="flex items-center gap-1.5 rounded-full border border-line px-2.5 py-1 text-xs text-dim hover:border-line-strong hover:text-chalk"
      onClick={() => void installState.install()}
      title="Install Krikbuzz Live: home-screen icon and offline scorecard"
    >
      <Download className="h-3.5 w-3.5" aria-hidden="true" />
      <span className="hidden sm:inline">Install app</span>
      <span className="sr-only sm:hidden">Install app</span>
    </button>
  );
}
