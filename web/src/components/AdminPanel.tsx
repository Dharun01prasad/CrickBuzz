import { useState } from 'react';
import { Pause, Play, RotateCcw, SkipForward } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useToast } from './Toasts';

export function AdminPanel({ matchId, sim }: { matchId: string; sim: { running: boolean; intervalMs: number } | null }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  async function run(body: Record<string, unknown>, done?: string) {
    setBusy(true);
    try {
      await api(`/api/matches/${matchId}/simulate`, { body });
      if (done) toast(done, 'good');
    } catch (e) {
      toast((e as ApiError).message, 'bad');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="admin-heading" className="card border-lime/30 p-4">
      <div className="flex items-center justify-between">
        <h2 id="admin-heading" className="label !text-lime">
          Match control
        </h2>
        <span className="font-mono text-[11px] text-dim">
          {sim ? `${sim.running ? 'running' : 'paused'} · ${(sim.intervalMs / 1000).toFixed(1)}s/ball` : 'leader on another instance'}
        </span>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {sim?.running ? (
          <button className="btn btn-ghost !py-1.5 !text-[13px]" disabled={busy} onClick={() => run({ action: 'pause' }, 'Paused. Resumes by itself within 60 s, so the demo stays live')}>
            <Pause className="h-3.5 w-3.5" aria-hidden="true" /> Pause
          </button>
        ) : (
          <button className="btn btn-ghost !py-1.5 !text-[13px]" disabled={busy} onClick={() => run({ action: 'resume' }, 'Simulator running')}>
            <Play className="h-3.5 w-3.5" aria-hidden="true" /> Resume
          </button>
        )}
        <button className="btn btn-ghost !py-1.5 !text-[13px]" disabled={busy} onClick={() => run({ action: 'step' })}>
          <SkipForward className="h-3.5 w-3.5" aria-hidden="true" /> Next ball
        </button>
        <button className="btn btn-ghost !py-1.5 !text-[13px]" disabled={busy} onClick={() => run({ action: 'step', ball: { runsBat: 6 } })}>
          Force 6
        </button>
        <button className="btn btn-ghost !py-1.5 !text-[13px]" disabled={busy} onClick={() => run({ action: 'step', ball: { wicketKind: 'bowled' } })}>
          Force wicket
        </button>
        <button className="btn btn-ghost !py-1.5 !text-[13px]" disabled={busy} onClick={() => confirm('Abandon this match and start a new one?') && run({ action: 'reset' }, 'New match started')}>
          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" /> New match
        </button>
      </div>
      <label className="mt-3 flex items-center gap-3 text-xs text-dim">
        Speed
        <input
          type="range"
          min={300}
          max={3000}
          step={100}
          defaultValue={sim?.intervalMs ?? 2500}
          onChange={(e) => {
            const v = Number(e.target.value);
            window.clearTimeout((window as unknown as { __spd?: number }).__spd);
            (window as unknown as { __spd?: number }).__spd = window.setTimeout(() => run({ action: 'speed', intervalMs: v }), 250);
          }}
          className="flex-1 accent-[var(--color-lime)]"
          aria-label="Milliseconds between balls"
        />
      </label>
    </section>
  );
}
