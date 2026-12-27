import { useEffect, useState, type ReactNode } from 'react';
import type { MatchScore } from '@krik/shared';
import { MessageCircle, Radio, Sparkles, Table2, Target } from 'lucide-react';
import { AdminPanel } from './components/AdminPanel';
import { AlertsButton } from './components/AlertsButton';
import { AskPanel } from './components/AskPanel';
import { AuthSheet } from './components/AuthSheet';
import { ChatPanel } from './components/ChatPanel';
import { Feed } from './components/Feed';
import { ListenButton } from './components/ListenButton';
import { Leaderboard, PredictPanel } from './components/PredictPanel';
import { ScoreHero } from './components/ScoreHero';
import { Scorecard, SummaryCard } from './components/Scorecard';
import { TopBar } from './components/TopBar';
import { useAuth } from './lib/auth';
import { spokenBall, timeAgo } from './lib/format';
import { getStore, useLive } from './lib/live';

type MobileTab = 'live' | 'predict' | 'chat' | 'ask' | 'card';
type LeftTab = 'feed' | 'card';
type RightTab = 'predict' | 'chat' | 'ask';

function useMedia(q: string) {
  const [m, setM] = useState(() => window.matchMedia(q).matches);
  useEffect(() => {
    const mq = window.matchMedia(q);
    const h = () => setM(mq.matches);
    mq.addEventListener('change', h);
    return () => mq.removeEventListener('change', h);
  }, [q]);
  return m;
}

const matchId = new URLSearchParams(location.search).get('match') ?? 'demo';

/** Small footer link to /status (instances, leader, AI quota). */
function SystemLink() {
  return (
    <p className="px-1 text-center text-xs text-faint">
      <a href="/status" className="underline decoration-line-strong underline-offset-4 hover:text-chalk">
        System status
      </a>{' '}
      · 2 instances · Redis fan-out · seq replay
    </p>
  );
}

export default function App() {
  const store = getStore(matchId);
  const s = useLive(store, (x) => x);
  const { user } = useAuth();
  const desktop = useMedia('(min-width: 1024px)');
  const [mtab, setMtab] = useState<MobileTab>('live');
  const [ltab, setLtab] = useState<LeftTab>('feed');
  const [rtab, setRtab] = useState<RightTab>('predict');
  const [announce, setAnnounce] = useState('');
  const [, tick] = useState(0);

  useEffect(() => store.onBall((b, ms) => setAnnounce([spokenBall(b), ...ms.map((m) => m.text)].join(' '))), [store]);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 15_000);
    return () => clearInterval(t);
  }, []);

  const statusBanner =
    s.conn === 'offline' || s.stale ? (
      <div className="border-b border-extra/30 bg-extra/10 px-4 py-2 text-center text-sm text-extra" role="status">
        {s.conn === 'offline' ? "You're offline." : 'Reconnecting…'} Showing the last scorecard{s.lastBallAt ? ` from ${timeAgo(s.lastBallAt)}` : ''}. Missed balls will catch up automatically.
      </div>
    ) : s.conn === 'reconnecting' ? (
      <div className="border-b border-line bg-turf-2 px-4 py-1.5 text-center text-xs text-dim" role="status">
        Connection dropped. Reconnecting and catching up on missed balls…
      </div>
    ) : null;

  if (s.error && !s.score) {
    return (
      <>
        <TopBar conn={s.conn} />
        <main className="mx-auto max-w-md px-6 py-24 text-center">
          <p className="num text-3xl">Rain delay</p>
          <p className="mt-2 text-dim">We couldn't load the match: {s.error}</p>
          <button className="btn btn-primary mt-6" onClick={() => void store.load()}>
            Try again
          </button>
        </main>
      </>
    );
  }

  const score = s.score;
  const sim = s.sim;
  // On the live view, only surface a summary while it is news: the innings break and early in the chase,
  // then the result. The demo starts the next match straight away (a ball every few seconds, always),
  // so the last match's closing summary stays up for the first 3 overs of the next one.
  const latestSummary = s.summaries.find((x) => {
    if (!score) return false;
    if (x.cycle === score.meta.cycle - 1) return x.innings === 2 && score.current === 1 && score.innings[0].legalBalls < 18;
    if (x.cycle !== score.meta.cycle) return false;
    if (score.status === 'complete') return true;
    return x.innings === 1 && score.current === 2 && score.innings[1].legalBalls < 18;
  });
  const hero = score ? (
    <ScoreHero score={score} store={store} viewers={s.viewers} />
  ) : (
    <div className="card space-y-4 p-5" aria-busy="true" aria-label="Loading scoreboard">
      <div className="skeleton h-4 w-32" />
      <div className="skeleton h-16 w-48" />
      <div className="skeleton h-4 w-64" />
      <div className="flex gap-1.5">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="skeleton h-8 w-8 rounded-full" />
        ))}
      </div>
    </div>
  );

  const predict = score ? (
    <div className="space-y-4">
      <PredictPanel matchId={matchId} score={score} version={s.predictionsVersion} results={s.overResults} intervalMs={sim?.intervalMs ?? 2500} />
      <Leaderboard entries={s.leaderboard} meId={user?.id} matchId={matchId} cycle={score.meta.cycle} />
    </div>
  ) : null;

  return (
    <>
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded focus:bg-chalk focus:px-3 focus:py-2 focus:text-turf">
        Skip to match
      </a>
      <TopBar conn={s.conn} extra={<AlertsButton matchId={matchId} />} />
      {statusBanner}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {announce}
      </div>

      {desktop ? (
        <main id="main" className="mx-auto grid max-w-[1240px] grid-cols-[minmax(0,1fr)_400px] gap-5 px-4 py-5">
          <div className="min-w-0 space-y-5">
            {hero}
            {latestSummary && <SummaryCard s={latestSummary} score={score} />}
            <div className="card overflow-hidden">
              <Tabs
                value={ltab}
                onChange={(v) => setLtab(v as LeftTab)}
                items={[
                  { id: 'feed', label: 'Commentary' },
                  { id: 'card', label: 'Scorecard' },
                ]}
                extra={ltab === 'feed' ? <ListenButton balls={s.balls} score={score} /> : undefined}
              />
              {ltab === 'feed' ? (
                <Feed balls={s.balls} score={score} loading={s.loading} />
              ) : (
                score && (
                  <div className="space-y-4 p-4">
                    <Scorecard score={score} />
                    {s.summaries.map((x) => (
                      <SummaryCard key={`${x.cycle}-${x.innings}`} s={x} score={score} />
                    ))}
                  </div>
                )
              )}
            </div>
          </div>
          <aside className="space-y-4 self-start lg:sticky lg:top-[72px]" aria-label="Play and chat">
            <div>
              <Tabs
                value={rtab}
                onChange={(v) => setRtab(v as RightTab)}
                pill
                items={[
                  { id: 'predict', label: 'Predict' },
                  { id: 'chat', label: 'Chat' },
                  { id: 'ask', label: 'Ask' },
                ]}
              />
            </div>
            {rtab === 'predict' && predict}
            {rtab === 'chat' && <ChatPanel matchId={matchId} messages={s.chat} />}
            {rtab === 'ask' && <AskPanel matchId={matchId} />}
            {user?.role === 'admin' && <AdminPanel matchId={matchId} sim={sim} />}
            <SystemLink />
          </aside>
        </main>
      ) : (
        <>
          <main id="main" className="mx-auto max-w-2xl space-y-4 px-3 pb-28 pt-3">
            {mtab === 'live' && (
              <>
                {hero}
                {latestSummary && <SummaryCard s={latestSummary} score={score} />}
                <div className="card overflow-hidden">
                  <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
                    <h2 className="title">Commentary</h2>
                    <ListenButton balls={s.balls} score={score} />
                  </div>
                  <Feed balls={s.balls} score={score} loading={s.loading} />
                </div>
              </>
            )}
            {mtab !== 'live' && score && <MiniScore score={score} />}
            {mtab === 'predict' && predict}
            {mtab === 'chat' && <ChatPanel matchId={matchId} messages={s.chat} compact />}
            {mtab === 'ask' && <AskPanel matchId={matchId} />}
            {mtab === 'card' && score && (
              <>
                <Scorecard score={score} />
                {s.summaries.map((x) => (
                  <SummaryCard key={`${x.cycle}-${x.innings}`} s={x} score={score} />
                ))}
                {user?.role === 'admin' && <AdminPanel matchId={matchId} sim={sim} />}
                <SystemLink />
              </>
            )}
          </main>
          <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-chalk/80 bg-pitch pb-[env(safe-area-inset-bottom)]" aria-label="Sections">
            <ul className="mx-auto grid max-w-2xl grid-cols-5">
              {(
                [
                  ['live', 'Live', Radio],
                  ['predict', 'Predict', Target],
                  ['chat', 'Chat', MessageCircle],
                  ['ask', 'Ask', Sparkles],
                  ['card', 'Scorecard', Table2],
                ] as const
              ).map(([id, label, Icon]) => (
                <li key={id}>
                  <button
                    type="button"
                    onClick={() => {
                      setMtab(id);
                      window.scrollTo({ top: 0 });
                    }}
                    aria-current={mtab === id ? 'page' : undefined}
                    className={`flex w-full flex-col items-center gap-1 py-2.5 text-[11px] font-medium ${mtab === id ? 'text-chalk' : 'text-faint'}`}
                  >
                    <Icon className="h-5 w-5" aria-hidden="true" />
                    {label}
                  </button>
                </li>
              ))}
            </ul>
          </nav>
        </>
      )}
      <AuthSheet />
    </>
  );
}

function Tabs({ value, onChange, items, pill, extra }: { value: string; onChange: (v: string) => void; items: Array<{ id: string; label: string }>; pill?: boolean; extra?: ReactNode }) {
  // pill: the sidebar's section switch, set as large serif words over a rule.
  const list = (
    <div role="tablist" className={pill ? 'flex gap-6' : 'flex'}>
      {items.map((it) => (
        <button
          key={it.id}
          role="tab"
          type="button"
          aria-selected={value === it.id}
          onClick={() => onChange(it.id)}
          className={
            pill
              ? `relative pb-2.5 pt-1 font-serif text-[22px] font-semibold leading-none transition-colors ${value === it.id ? 'text-chalk' : 'text-faint hover:text-chalk'}`
              : `relative px-3 py-3 text-sm font-semibold ${value === it.id ? 'text-chalk' : 'text-dim hover:text-chalk'}`
          }
        >
          {it.label}
          {value === it.id && <span className={`absolute -bottom-px h-[3px] bg-chalk ${pill ? 'inset-x-0' : 'inset-x-3'}`} aria-hidden="true" />}
        </button>
      ))}
    </div>
  );
  if (pill) return <div className="border-b border-chalk/80 px-1">{list}</div>;
  return (
    <div className="flex items-center justify-between gap-2 border-b border-line px-2 pr-4">
      {list}
      {extra}
    </div>
  );
}

function MiniScore({ score }: { score: MatchScore }) {
  const inn = score.innings[score.innings.length - 1].legalBalls || score.innings.length === 1 ? score.innings[score.innings.length - 1] : score.innings[0];
  const team = score.meta.teams[inn.battingTeam];
  return (
    <div className="card flex items-center justify-between px-4 py-2.5">
      <span className="flex items-center gap-2">
        <span className="h-4 w-1 rounded-full" style={{ background: team.color }} aria-hidden="true" />
        <span className="num">{team.short}</span>
      </span>
      <span className="num text-xl">
        {inn.runs}/{inn.wickets} <span className="text-sm text-dim">({Math.floor(inn.legalBalls / 6)}.{inn.legalBalls % 6})</span>
      </span>
    </div>
  );
}
