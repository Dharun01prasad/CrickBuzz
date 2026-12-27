import { useEffect, useState } from 'react';
import { Lock, Trophy } from 'lucide-react';
import { BUCKETS, currentInnings, predictionOpenFor, type Bucket, type LeaderboardEntry, type MatchScore } from '@krik/shared';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { BUCKET_COPY, initials } from '../lib/format';
import type { OverResult } from '../lib/live';
import { useToast } from './Toasts';

interface Prediction {
  id: string;
  cycle: number;
  innings: number;
  over: number;
  bucket: Bucket;
  points: number | null;
  actualRuns: number | null;
}

// Last predictions seen per match and user. It lives outside the component so a call scored while
// you were on the Chat or Ask tab is still celebrated when you come back.
const lastSeen = new Map<string, Prediction[]>();

export function PredictPanel({
  matchId,
  score,
  version,
  results,
  intervalMs,
}: {
  matchId: string;
  score: MatchScore;
  version: number;
  results: OverResult[];
  intervalMs: number;
}) {
  const { user, requireAuth } = useAuth();
  const toast = useToast();
  const [mine, setMine] = useState<Prediction[] | null>(null);
  const [busy, setBusy] = useState<Bucket | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    if (!user) {
      setMine(null);
      return;
    }
    const ctl = new AbortController();
    api<{ predictions: Prediction[] }>(`/api/matches/${matchId}/predictions/me`, { signal: ctl.signal })
      .then((r) => {
        // Celebrate calls that were just scored (pending before, points now).
        const seenKey = `${matchId}:${user.id}`;
        const before = new Map((lastSeen.get(seenKey) ?? []).map((p) => [`${p.cycle}:${p.innings}:${p.over}`, p.points]));
        for (const p of r.predictions) {
          const key = `${p.cycle}:${p.innings}:${p.over}`;
          if (before.has(key) && before.get(key) === null && p.points !== null) {
            if (p.actualRuns === null) toast(`Over ${p.over + 1} wasn't bowled, so that call is void`, 'info');
            else if (p.points === 10) toast(`Spot on! Over ${p.over + 1} went ${p.actualRuns}: +10 points`, 'good');
            else if (p.points === 3) toast(`Close call on over ${p.over + 1} (${p.actualRuns} runs): +3 points`, 'good');
            else toast(`Over ${p.over + 1} went ${p.actualRuns}. No points this time`, 'info');
          }
        }
        lastSeen.set(seenKey, r.predictions);
        setMine(r.predictions);
        setLoadError(null);
      })
      .catch((e) => {
        if ((e as Error).name !== 'AbortError') setLoadError((e as Error).message);
      });
    return () => ctl.abort();
  }, [matchId, user, version, score.meta.cycle]);

  const open = predictionOpenFor(score);
  const inn = currentInnings(score);
  const already = open && mine?.find((p) => p.cycle === score.meta.cycle && p.innings === open.innings && p.over === open.over);
  const ballsToLock = open
    ? open.innings === inn.number
      ? Math.max(0, open.over * 6 - inn.legalBalls)
      : score.meta.formatOvers * 6 - inn.legalBalls
    : 0;
  const battingTeam = open ? score.meta.teams[open.innings === 1 ? score.meta.battingFirst : 1 - score.meta.battingFirst] : null;

  async function pick(bucket: Bucket) {
    if (!open) return;
    if (!user) return requireAuth('Sign in to predict overs and climb the leaderboard.');
    setBusy(bucket);
    try {
      const r = await api<{ prediction: Prediction }>(`/api/matches/${matchId}/predictions`, { body: { innings: open.innings, over: open.over, bucket } });
      setMine((m) => [...(m ?? []), r.prediction]);
      const seenKey = `${matchId}:${user.id}`;
      lastSeen.set(seenKey, [...(lastSeen.get(seenKey) ?? []), r.prediction]);
      toast(`Locked in: over ${open.over + 1} goes ${BUCKET_COPY[bucket].sub}`, 'good');
    } catch (e) {
      const err = e as ApiError;
      toast(err.code === 'OVER_LOCKED' ? 'Too late: that over has started. Try the next one.' : err.message, 'bad');
      if (err.code === 'ALREADY_PREDICTED' || err.code === 'OVER_LOCKED') {
        api<{ predictions: Prediction[] }>(`/api/matches/${matchId}/predictions/me`).then((r) => setMine(r.predictions), () => {});
      }
    } finally {
      setBusy(null);
    }
  }

  const history = (mine ?? []).filter((p) => p.cycle === score.meta.cycle).slice().reverse().slice(0, 8);
  const earned = (mine ?? []).reduce((a, p) => a + (p.points ?? 0), 0);

  return (
    <section aria-labelledby="predict-heading" className="space-y-4">
      <div className="card p-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="predict-heading" className="title">
              Predict the next over
            </h2>
            {open ? (
              <p className="mt-1 text-sm text-dim">
                How many runs will <span className="text-chalk">{battingTeam?.short}</span> score in{' '}
                <span className="num whitespace-nowrap text-chalk">
                  over {open.over + 1}
                  {open.innings !== inn.number ? ' of the chase' : ''}
                </span>
                ?
              </p>
            ) : (
              <p className="mt-1 text-sm text-dim">The match is over. Predictions open with the next match.</p>
            )}
          </div>
          {open && (
            <div className="shrink-0 text-right" aria-live="polite">
              <div className="label !text-[10px]">Locks in</div>
              <div className={`num text-lg ${ballsToLock <= 2 ? 'text-extra' : ''}`}>
                {ballsToLock === 0 ? 'Next ball' : `${ballsToLock} ball${ballsToLock === 1 ? '' : 's'}`}
              </div>
              <div className="font-mono text-[10px] text-faint">~{Math.max(1, Math.round((Math.max(1, ballsToLock) * intervalMs) / 1000))}s</div>
            </div>
          )}
        </div>

        {open && (
          <div className="mt-4 grid grid-cols-3 gap-2" role="group" aria-label={`Runs in over ${open.over + 1}`}>
            {BUCKETS.map((b) => {
              const chosen = already?.bucket === b;
              return (
                <button
                  key={b}
                  type="button"
                  onClick={() => pick(b)}
                  disabled={!!already || busy !== null}
                  aria-pressed={chosen}
                  className={`group relative flex flex-col items-start rounded-md border px-3 py-3 text-left transition-colors ${
                    chosen
                      ? 'border-lime bg-lime/10'
                      : already
                        ? 'border-line bg-turf opacity-50'
                        : 'border-line-strong bg-turf-2 hover:border-lime/70 hover:bg-turf-3'
                  }`}
                >
                  <span className="num-xl text-[28px]">{b}</span>
                  <span className="mt-1 text-[12px] font-semibold">{BUCKET_COPY[b].title}</span>
                  {busy === b && <span className="absolute right-2 top-2 h-2 w-2 animate-pulse-dot rounded-full bg-lime" aria-hidden="true" />}
                  {chosen && <Lock className="absolute right-2 top-2 h-3.5 w-3.5 text-lime" aria-hidden="true" />}
                </button>
              );
            })}
          </div>
        )}
        {already && (
          <p className="mt-3 text-sm text-dim">
            You picked <span className="font-semibold text-lime">{already.bucket}</span>. Exact bucket scores <span className="num text-chalk">10</span>, one bucket off scores{' '}
            <span className="num text-chalk">3</span>.
          </p>
        )}
        {!user && open && <p className="mt-3 text-sm text-dim">Sign in to play. It's free and takes a few seconds.</p>}
        {loadError && <p className="mt-3 text-sm text-out">Couldn't load your predictions: {loadError}</p>}
      </div>

      {user && history.length > 0 && (
        <div className="card p-4">
          <div className="flex items-center justify-between">
            <h3 className="title">Your calls this match</h3>
            <span className="num text-sm text-lime">{earned} pts total</span>
          </div>
          <ul className="mt-3 space-y-1.5">
            {history.map((p) => (
              <li key={p.id} className="flex items-center justify-between rounded-lg bg-turf-2 px-3 py-2 text-sm">
                <span>
                  <span className="num">Over {p.over + 1}</span>
                  <span className="text-dim">{p.innings === 2 ? ' · chase' : ''} · you said </span>
                  <span className="font-semibold">{p.bucket}</span>
                </span>
                {p.points === null ? (
                  <span className="label !text-[10px]">Pending</span>
                ) : (
                  <span className={`num ${p.points === 10 ? 'text-lime' : p.points === 3 ? 'text-chalk' : 'text-faint'}`}>
                    {p.actualRuns !== null ? <span className="mr-2 text-faint">{p.actualRuns} runs</span> : null}+{p.points}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {results.length > 0 && (
        <div className="card p-4">
          <h3 className="title">Recent overs</h3>
          <ul className="mt-3 flex flex-wrap gap-2">
            {results.slice(0, 8).map((r) => (
              <li key={`${r.cycle}-${r.innings}-${r.over}`} className="rounded-lg border border-line bg-turf-2 px-2.5 py-1.5 text-xs">
                <span className="text-dim">Ov {r.over + 1}</span> <span className="num text-sm">{r.runs}</span> <span className="text-faint">({r.bucket})</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

type Scope = 'cycle' | 'all';
type Board = { scope: Scope; entries: LeaderboardEntry[]; me: { rank: number; points: number } | null };

export function Leaderboard({ entries, meId, matchId, cycle }: { entries: LeaderboardEntry[]; meId?: string; matchId: string; cycle: number }) {
  const [scope, setScope] = useState<Scope>('all');
  const [board, setBoard] = useState<Board | null>(null);

  // The all-time list arrives live over the socket. This match's list, and your own rank, come from
  // REST: refetched whenever the live list changes (an over was scored) or a new match starts.
  useEffect(() => {
    let alive = true;
    api<{ leaderboard: LeaderboardEntry[]; me: Board['me'] }>(`/api/matches/${matchId}/leaderboard?scope=${scope}&limit=50`)
      .then((r) => alive && setBoard({ scope, entries: r.leaderboard, me: r.me }))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [matchId, scope, cycle, entries, meId]);

  const list = scope === 'all' ? entries : board?.scope === 'cycle' ? board.entries : [];
  const mineInList = meId ? list.find((e) => e.userId === meId) : undefined;
  const me = mineInList ? { rank: mineInList.rank, points: mineInList.points } : scope === 'all' && board?.scope === 'all' ? board.me : null;
  const top = list.slice(0, 10);
  const showMe = meId && me && !top.some((e) => e.userId === meId);

  return (
    <section aria-labelledby="lb-heading" className="card p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 id="lb-heading" className="title flex items-center gap-2">
          <Trophy className="h-3.5 w-3.5 text-lime" aria-hidden="true" /> Leaderboard
        </h2>
        <div className="flex rounded border border-line p-0.5" role="group" aria-label="Leaderboard scope">
          {(
            [
              ['cycle', 'This match'],
              ['all', 'All time'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={scope === id}
              onClick={() => setScope(id)}
              className={`rounded-sm px-2.5 py-0.5 text-[11px] font-semibold transition-colors ${scope === id ? 'bg-turf-3 text-chalk' : 'text-dim hover:text-chalk'}`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {top.length === 0 ? (
        <p className="mt-4 text-sm text-dim">
          {scope === 'cycle' ? 'Nobody has called an over in this match yet. Be the first.' : 'No points on the board yet. Call the next over to get on it.'}
        </p>
      ) : (
        <ol className="mt-3 space-y-1">
          {top.map((e) => (
            <Row key={e.userId} e={e} me={e.userId === meId} />
          ))}
          {showMe && (
            <li className="flex items-center gap-3 rounded-lg bg-lime/10 px-2 py-1.5 ring-1 ring-lime/40">
              <span className="num w-6 text-center text-dim">{me.rank}</span>
              <span className="min-w-0 flex-1 truncate text-sm">
                You <span className="text-xs text-dim">· keep calling overs to climb</span>
              </span>
              <span className="num w-12 text-right">{me.points}</span>
            </li>
          )}
        </ol>
      )}
    </section>
  );
}

function Row({ e, me }: { e: LeaderboardEntry; me: boolean }) {
  return (
    <li className={`flex items-center gap-3 rounded-lg px-2 py-1.5 ${me ? 'bg-lime/10 ring-1 ring-lime/40' : ''}`}>
      <span className={`num w-6 text-center ${e.rank <= 3 ? 'text-lime' : 'text-dim'}`}>{e.rank}</span>
      <span className="flex h-7 w-7 items-center justify-center rounded-full bg-turf-3 text-[11px] font-semibold text-dim" aria-hidden="true">
        {initials(e.name)}
      </span>
      <span className="min-w-0 flex-1 truncate text-sm">
        {e.name}
        {me && <span className="ml-1 text-xs text-lime">(you)</span>}
      </span>
      <span className="hidden text-xs text-faint sm:inline">{e.exact} exact</span>
      <span className="num w-12 text-right">{e.points}</span>
    </li>
  );
}
