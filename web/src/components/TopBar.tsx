import { LogOut, Wifi, WifiOff } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { initials } from '../lib/format';
import type { ConnState } from '../lib/live';
import { InstallButton } from './InstallButton';

const CONN: Record<ConnState, { label: string; cls: string }> = {
  live: { label: 'Live', cls: 'text-lime' },
  connecting: { label: 'Connecting', cls: 'text-dim' },
  reconnecting: { label: 'Reconnecting', cls: 'text-extra' },
  offline: { label: 'Offline', cls: 'text-out' },
};

export function TopBar({ conn, extra }: { conn: ConnState; extra?: React.ReactNode }) {
  const { user, requireAuth, logout } = useAuth();
  const c = CONN[conn];
  return (
    <header className="sticky top-0 z-30 border-b border-chalk/80 bg-pitch">
      <div className="mx-auto flex h-14 max-w-[1240px] items-center justify-between gap-3 px-4">
        <a href="/" className="flex items-center gap-2.5">
          <svg viewBox="0 0 64 64" className="h-7 w-7" aria-hidden="true">
            <g transform="rotate(-35 32 32)">
              <circle cx="32" cy="32" r="24" fill="var(--color-out)" />
              <path d="M28.4 9.5c-1.8 7.4-1.8 37.6 0 45M35.6 9.5c1.8 7.4 1.8 37.6 0 45" stroke="var(--color-turf)" strokeWidth="2.6" fill="none" strokeLinecap="round" strokeDasharray="0.1 4.4" />
            </g>
          </svg>
          <h1 className="flex items-baseline gap-1.5">
            <span className="font-serif text-[22px] font-bold leading-none tracking-[-0.01em]">Krikbuzz</span>{' '}
            <span className="label !text-[10px] !text-out">Live</span>
          </h1>
        </a>
        <div className="flex items-center gap-2">
          <InstallButton />
          {extra}
          <span className={`hidden items-center gap-1.5 rounded border border-line px-2.5 py-1 text-xs sm:flex ${c.cls}`} role="status" aria-live="polite">
            {conn === 'offline' ? <WifiOff className="h-3.5 w-3.5" aria-hidden="true" /> : <Wifi className="h-3.5 w-3.5" aria-hidden="true" />}
            {c.label}
          </span>
          {user ? (
            <div className="flex items-center gap-1">
              <span className="flex h-8 items-center gap-2 rounded-full bg-turf-2 py-1 pl-1 pr-3 text-sm">
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-lime text-[11px] font-bold text-pitch" aria-hidden="true">
                  {initials(user.name)}
                </span>
                <span className="max-w-[110px] truncate">{user.name}</span>
                {user.role === 'admin' && <span className="label !text-[9px] !text-lime">admin</span>}
              </span>
              <button type="button" onClick={logout} className="rounded-full p-2 text-dim hover:bg-turf-2 hover:text-chalk" aria-label="Sign out">
                <LogOut className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          ) : (
            <button type="button" className="btn btn-primary !py-1.5 !text-[13px]" onClick={() => requireAuth()}>
              Sign in
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
