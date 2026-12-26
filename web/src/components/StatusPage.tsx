import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Cpu, Database, Radio, Sparkles } from 'lucide-react';

interface Budget {
  model: string;
  remainingToday: number | null;
  usedToday: number;
  coolingForSec: number;
}

interface Details {
  status: string;
  instance: string;
  leader: boolean;
  bus: string;
  db: boolean;
  sockets: number;
  llm: { providers: string[]; calls: number; ok: number; failed: number; timeouts: number; skippedForQuota: number; budget: Budget[] };
  matches: Array<{ id: string; lastSeq: number; cycle: number | null }>;
  uptimeSec: number;
}

interface Seen extends Details {
  at: number;
  rtt: number;
}

const ago = (ms: number) => (ms < 1500 ? 'just now' : `${Math.round(ms / 1000)} s ago`);
const dur = (s: number) => (s < 120 ? `${s} s` : s < 7200 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(1)} h`);

/**
 * /status: what's running behind the match centre. Polls /api/health/details; the load balancer
 * round-robins, so every API instance shows up here, which makes the 2-instance setup visible.
 */
export function StatusPage() {
  const [seen, setSeen] = useState<Record<string, Seen>>({});
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    document.title = 'System status · krikbuzz.live';
    const tick = async () => {
      const t0 = performance.now();
      try {
        const r = await fetch('/api/health/details', { cache: 'no-store' });
        const d = (await r.json()) as Details;
        if (!alive.current) return;
        setSeen((s) => ({ ...s, [d.instance]: { ...d, at: Date.now(), rtt: Math.round(performance.now() - t0) } }));
        setError(null);
      } catch {
        if (alive.current) setError('Could not reach the API');
      }
      if (alive.current) setNow(Date.now());
    };
    void tick();
    const id = window.setInterval(tick, 1200);
    return () => {
      alive.current = false;
      window.clearInterval(id);
    };
  }, []);

  const list = Object.values(seen)
    .filter((s) => now - s.at < 30_000)
    .sort((a, b) => a.instance.localeCompare(b.instance));
  const leader = list.find((s) => s.leader);
  const demo = (leader ?? list[0])?.matches.find((m) => m.id === 'demo');
  const sockets = list.reduce((n, s) => n + s.sockets, 0);

  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-20 border-b border-line bg-pitch/90 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-4xl items-center gap-3 px-4">
          <a href="/" className="btn btn-ghost !px-2" aria-label="Back to the match">
            <ArrowLeft size={18} aria-hidden="true" />
          </a>
          <h1 className="whitespace-nowrap text-[17px] font-extrabold tracking-tight" style={{ fontVariationSettings: "'wdth' 112" }}>
            System status
          </h1>
          <span className="ml-auto label truncate text-right">{error ? <span className="text-out">{error}</span> : <><span className="hidden sm:inline">Polling </span>every 1.2 s</>}</span>
        </div>
      </header>

      <main id="main" className="mx-auto max-w-4xl space-y-5 px-4 py-6">
        <section aria-labelledby="inst-h" className="card p-4 sm:p-5">
          <div className="mb-3 flex items-center gap-2">
            <Cpu size={16} className="text-lime" aria-hidden="true" />
            <h2 id="inst-h" className="label !text-chalk">
              API instances behind the load balancer
            </h2>
          </div>
          {list.length === 0 ? (
            <div className="h-16 skeleton rounded-lg" role="status" aria-label="Loading" />
          ) : (
            <ul className="grid gap-3 sm:grid-cols-2">
              {list.map((s) => (
                <li key={s.instance} className="rounded-xl border border-line bg-turf-2 p-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="num text-xl">{s.instance}</span>
                    <span className={`label rounded-full px-2 py-0.5 !text-[10px] ${s.leader ? 'bg-lime/15 !text-lime' : 'bg-turf-3'}`}>{s.leader ? 'Leader' : 'Follower'}</span>
                  </div>
                  <dl className="mt-3 grid grid-cols-3 gap-2 text-sm">
                    <Fact k="Sockets" v={String(s.sockets)} />
                    <Fact k="Uptime" v={dur(s.uptimeSec)} />
                    <Fact k="Round trip" v={`${s.rtt} ms`} />
                    <Fact k="Bus" v={s.bus} />
                    <Fact k="Database" v={s.db ? 'ok' : 'down'} />
                    <Fact k="Seen" v={ago(now - s.at)} />
                  </dl>
                  <p className="mt-3 text-xs text-dim">{s.leader ? 'Runs the simulator and AI workers, and publishes every ball over the bus.' : 'Serves REST and its own WebSockets; receives every ball from the bus.'}</p>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-3 text-xs text-dim">
            Each poll is load-balanced, so every instance appears here. If the leader dies, a follower takes the Postgres advisory lock and carries on from the next seq.
          </p>
        </section>

        <div className="grid gap-5 sm:grid-cols-2">
          <section aria-labelledby="feed-h" className="card p-4 sm:p-5">
            <div className="mb-3 flex items-center gap-2">
              <Radio size={16} className="text-lime" aria-hidden="true" />
              <h2 id="feed-h" className="label !text-chalk">
                Live feed
              </h2>
            </div>
            <dl className="grid grid-cols-3 gap-2 text-sm">
              <Fact k="Last seq" v={demo ? demo.lastSeq.toLocaleString('en-IN') : '…'} />
              <Fact k="Match" v={demo?.cycle ? `#${demo.cycle}` : '…'} />
              <Fact k="Sockets" v={String(sockets)} />
            </dl>
            <p className="mt-3 text-xs text-dim">One ball every 2.5 s, looping forever. Reconnects replay missed balls by seq before going live.</p>
          </section>

          <section aria-labelledby="llm-h" className="card p-4 sm:p-5">
            <div className="mb-3 flex items-center gap-2">
              <Sparkles size={16} className="text-lime" aria-hidden="true" />
              <h2 id="llm-h" className="label !text-chalk">
                AI calls {leader ? `(${leader.instance})` : ''}
              </h2>
            </div>
            {leader && (
              <dl className="grid grid-cols-4 gap-2 text-sm">
                <Fact k="Calls" v={String(leader.llm.calls)} />
                <Fact k="OK" v={String(leader.llm.ok)} />
                <Fact k="Timeouts" v={String(leader.llm.timeouts)} />
                <Fact k="Rationed" v={String(leader.llm.skippedForQuota)} />
              </dl>
            )}
            <p className="mt-3 text-xs text-dim">Commentary uses the LLM only while someone is watching, big moments first. Every path has a data-only fallback.</p>
          </section>
        </div>

        <section aria-labelledby="budget-h" className="card overflow-hidden">
          <div className="flex items-center gap-2 border-b border-line px-4 py-3 sm:px-5">
            <Database size={16} className="text-lime" aria-hidden="true" />
            <h2 id="budget-h" className="label !text-chalk">
              Model quota (free tier, per model per day)
            </h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[420px] text-sm">
              <thead>
                <tr className="label text-left !text-[10px]">
                  <th scope="col" className="px-4 py-2 font-semibold sm:px-5">Model</th>
                  <th scope="col" className="px-2 py-2 text-right font-semibold">Left today</th>
                  <th scope="col" className="px-2 py-2 text-right font-semibold">Used here</th>
                  <th scope="col" className="px-4 py-2 text-right font-semibold sm:px-5">State</th>
                </tr>
              </thead>
              <tbody>
                {[...new Map(list.flatMap((s) => s.llm.budget.map((b) => [b.model, b] as const))).values()].map((b) => (
                  <tr key={b.model} className="border-t border-line/60">
                    <th scope="row" className="px-4 py-2 text-left font-normal sm:px-5">
                      <span className="font-mono text-[13px]">{b.model.replace(':', ' · ')}</span>
                    </th>
                    <td className="num px-2 py-2 text-right">{b.remainingToday ?? '—'}</td>
                    <td className="num px-2 py-2 text-right">{b.usedToday}</td>
                    <td className="px-4 py-2 text-right text-xs sm:px-5">{b.coolingForSec ? <span className="text-extra">cooling {b.coolingForSec}s</span> : <span className="text-dim">ready</span>}</td>
                  </tr>
                ))}
                {list.every((s) => s.llm.budget.length === 0) && (
                  <tr>
                    <td colSpan={4} className="px-4 py-4 text-center text-dim sm:px-5">
                      No model calls yet on these instances.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      </main>
    </div>
  );
}

function Fact({ k, v }: { k: string; v: string }) {
  return (
    <div>
      <dt className="label !text-[9px]">{k}</dt>
      <dd className="num mt-0.5 truncate text-base">{v}</dd>
    </div>
  );
}
