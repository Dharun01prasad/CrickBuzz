import { useEffect, useRef, useState } from 'react';
import { Eye } from 'lucide-react';
import { currentInnings, oversString, projectedScore, runRate, snapshot, winProbability, type Ball, type MatchScore, type TeamInfo } from '@krik/shared';
import { BallChip, EmptyChip } from './BallChip';
import { ShareButton } from './ShareButton';
import type { LiveStore } from '../lib/live';

type Moment = { kind: 'four' | 'six' | 'out' | 'milestone'; key: number; label: string; color: string; note?: string } | null;

const MILESTONE_COLOR = { batter: 'var(--color-lime)', partnership: 'var(--color-four)', team: 'var(--color-four)', bowler: 'var(--color-out)' } as const;

function TeamMark({ team, size = 'md' }: { team: TeamInfo; size?: 'md' | 'sm' }) {
  return (
    <span className="inline-flex items-center gap-2">
      <span className={`${size === 'md' ? 'h-7 w-1.5' : 'h-4 w-1'} rounded-full`} style={{ background: team.color }} aria-hidden="true" />
      <span className={`num ${size === 'md' ? 'text-lg' : 'text-sm'} tracking-wide`}>{team.short}</span>
    </span>
  );
}

export function ScoreHero({ score, store, viewers }: { score: MatchScore; store: LiveStore; viewers: number }) {
  const [moment, setMoment] = useState<Moment>(null);
  const timer = useRef<number | undefined>(undefined);

  useEffect(
    () =>
      store.onBall((b: Ball, milestones) => {
        // A milestone outranks the shot that brought it up: a six to reach fifty shows FIFTY.
        const m = milestones.find((x) => x.kind === 'batter' || x.kind === 'bowler') ?? milestones[0];
        let next: Moment = null;
        if (m) next = { kind: 'milestone', key: b.seq, label: m.label, color: MILESTONE_COLOR[m.kind], note: m.text };
        else if (b.wicketKind) next = { kind: 'out', key: b.seq, label: 'WICKET', color: 'var(--color-out)' };
        else if (b.runsBat === 6) next = { kind: 'six', key: b.seq, label: 'SIX', color: 'var(--color-lime)' };
        else if (b.runsBat === 4) next = { kind: 'four', key: b.seq, label: 'FOUR', color: 'var(--color-four)' };
        if (!next) return;
        setMoment(next);
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => setMoment(null), next.kind === 'milestone' ? 2600 : 1600);
      }),
    [store],
  );

  const snap = snapshot(score);
  const inn = currentInnings(score);
  const shownInn = score.innings[snap.innings - 1];
  const teams = score.meta.teams;
  const batting = teams[shownInn.battingTeam];
  const other = score.innings.find((i) => i.number !== shownInn.number && (i.legalBalls > 0 || i.complete));
  const thisOver = inn.overs.find((o) => o.over === Math.floor(inn.legalBalls / 6)) ?? (inn.legalBalls % 6 === 0 ? inn.overs[inn.overs.length - 1] : undefined);
  const overBalls = thisOver?.balls ?? [];
  const legalInOver = thisOver?.legalBalls ?? 0;
  const ballsLeft = score.meta.formatOvers * 6 - shownInn.legalBalls;
  const live = score.status === 'live';
  const batters = [inn.striker, inn.nonStriker].filter(Boolean).map((n) => inn.batters.find((b) => b.name === n)!).filter(Boolean);
  const lastOver = inn.overs[inn.overs.length - 1];
  const bowler = lastOver ? inn.bowlers.find((b) => b.name === lastOver.bowler) : undefined;
  const innBreak = live && score.current === 2 && inn.overs.length === 0;
  const win = winProbability(score);
  const proj = projectedScore(score);

  const flash = moment?.color;

  return (
    <section aria-labelledby="score-heading" className="card relative overflow-hidden">
      {moment && <div key={moment.key} className="pointer-events-none absolute inset-0 animate-flash" style={{ ['--flash' as string]: flash }} aria-hidden="true" />}
      {moment && (
        <div key={`s${moment.key}`} className="pointer-events-none absolute right-4 top-14 animate-pop sm:right-6" aria-hidden="true">
          <span className={`num-xl block text-right ${moment.label.length > 7 ? 'text-4xl sm:text-5xl' : 'text-5xl sm:text-6xl'}`} style={{ color: flash }}>
            {moment.label}
          </span>
          {moment.note && <span className="mt-1 hidden max-w-[15rem] sm:block text-right text-xs font-semibold text-chalk/90 sm:text-sm">{moment.note}</span>}
        </div>
      )}

      <div className="relative p-4 sm:p-5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2">
            {live ? (
              <span className="inline-flex items-center gap-1.5 rounded-sm bg-live/10 px-2 py-0.5">
                <span className="h-1.5 w-1.5 animate-pulse-dot rounded-full bg-live" aria-hidden="true" />
                <span className="label !text-[10px] !text-live">Live</span>
              </span>
            ) : (
              <span className="label rounded-sm bg-turf-3 px-2 py-0.5 !text-[10px]">Result</span>
            )}
            <span className="label truncate">
              Match {score.meta.cycle} · {score.meta.formatOvers} overs
            </span>
          </div>
          <span className="flex shrink-0 items-center gap-1">
            {viewers > 0 && (
              <span className="label flex items-center gap-1 !tracking-[0.08em]" title={`${viewers.toLocaleString('en-IN')} watching now`}>
                <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                {viewers.toLocaleString('en-IN')}
                <span className="sr-only sm:not-sr-only">watching</span>
              </span>
            )}
            <ShareButton score={score} />
          </span>
        </div>

        <h2 id="score-heading" className="sr-only">
          Scoreboard: {batting.name} {snap.runs} for {snap.wickets} in {snap.overs} overs
        </h2>

        <div className="mt-4 flex items-end justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <TeamMark team={batting} />
              <span className="truncate text-sm text-dim">{batting.name}</span>
            </div>
            <div className="mt-3 flex items-baseline gap-3" aria-hidden="true">
              <span className="num-xl text-[68px] sm:text-[84px]">
                {snap.runs}
                <span className="text-dim">/</span>
                {snap.wickets}
              </span>
              <span className="font-serif text-xl font-medium text-dim sm:text-2xl" style={{ fontFeatureSettings: "'lnum' 1" }}>({snap.overs} ov)</span>
            </div>
          </div>
        </div>

        <dl className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-sm">
          <Stat label="CRR" value={snap.runRate.toFixed(2)} />
          {snap.target !== null && <Stat label="Target" value={String(snap.target)} />}
          {snap.requiredRate !== null && <Stat label="RRR" value={snap.requiredRate.toFixed(2)} accent />}
          {proj && <Stat label="Projected" value={String(proj.atCurrent)} title={`At the current rate of ${proj.rate.toFixed(2)} an over. At 2 an over more: ${proj.atPlus2}.`} />}
          {other && (
            <div className="flex items-center gap-2">
              <dt>
                <TeamMark team={teams[other.battingTeam]} size="sm" />
              </dt>
              <dd className="num text-dim">
                {other.runs}/{other.wickets} ({oversString(other.legalBalls)})
              </dd>
            </div>
          )}
        </dl>

        {snap.target !== null && live && score.current === 2 && !innBreak && (
          <p className="mt-3 rounded-lg bg-turf-2 px-3 py-2 text-sm">
            <strong className="font-semibold">{batting.short}</strong> need <strong className="num text-lime">{Math.max(0, snap.target - snap.runs)}</strong> off{' '}
            <strong className="num">{ballsLeft}</strong> ball{ballsLeft === 1 ? '' : 's'}
          </p>
        )}
        {win && !innBreak && live && <WinBar chasing={teams[shownInn.battingTeam]} defending={teams[shownInn.bowlingTeam]} p={win.chasing} />}
        {innBreak && (
          <p className="mt-3 rounded-lg bg-turf-2 px-3 py-2 text-sm">
            Innings break. <strong>{teams[inn.battingTeam].name}</strong> need <strong className="num text-lime">{score.target}</strong> to win.
          </p>
        )}
        {!live && score.result && <p className="mt-3 rounded-lg bg-lime/10 px-3 py-2 text-sm font-semibold text-lime">{score.result}</p>}

        {/* This over */}
        {!innBreak && (
          <div className="mt-4">
            <div className="label mb-2 flex items-center justify-between">
              <span>{thisOver ? `Over ${thisOver.over + 1}` : 'This over'}</span>
              <span className="num normal-case tracking-normal text-dim">{thisOver ? `${thisOver.runs} run${thisOver.runs === 1 ? '' : 's'}` : ''}</span>
            </div>
            <div className="flex flex-wrap gap-1.5" role="img" aria-label={`This over: ${overBalls.join(', ') || 'no balls yet'}`}>
              {overBalls.map((c, i) => (
                <ChipFromLabel key={`${thisOver?.over}-${i}`} label={c} fresh={i === overBalls.length - 1} />
              ))}
              {Array.from({ length: Math.max(0, 6 - legalInOver) }, (_, i) => (
                <EmptyChip key={`e${i}`} />
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Batters and bowler */}
      {live && !innBreak && batters.length > 0 && (
        <div className="relative border-t border-line bg-turf-2/40 px-4 py-3 sm:px-5">
          <table className="w-full text-sm">
            <caption className="sr-only">Current batters</caption>
            <thead>
              <tr className="label text-left">
                <th scope="col" className="pb-1 font-semibold">
                  Batter
                </th>
                <th scope="col" className="pb-1 text-right font-semibold">
                  R
                </th>
                <th scope="col" className="pb-1 text-right font-semibold">
                  B
                </th>
                <th scope="col" className="hidden pb-1 text-right font-semibold sm:table-cell">
                  4s
                </th>
                <th scope="col" className="hidden pb-1 text-right font-semibold sm:table-cell">
                  6s
                </th>
                <th scope="col" className="pb-1 text-right font-semibold">
                  SR
                </th>
              </tr>
            </thead>
            <tbody>
              {batters.map((b) => (
                <tr key={b.name}>
                  <th scope="row" className="py-0.5 text-left font-medium">
                    {b.name === inn.striker ? (
                      <>
                        {b.name}
                        <span className="ml-1 text-lime" role="img" aria-label="on strike">
                          *
                        </span>
                      </>
                    ) : (
                      <span className="text-dim">{b.name}</span>
                    )}
                  </th>
                  <td className="num py-0.5 text-right text-base">{b.runs}</td>
                  <td className="num py-0.5 text-right text-dim">{b.balls}</td>
                  <td className="num hidden py-0.5 text-right text-dim sm:table-cell">{b.fours}</td>
                  <td className="num hidden py-0.5 text-right text-dim sm:table-cell">{b.sixes}</td>
                  <td className="num py-0.5 text-right text-dim">{b.balls ? ((b.runs * 100) / b.balls).toFixed(1) : '0.0'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {bowler && (
            <div className="mt-2 flex items-center justify-between border-t border-line/70 pt-2 text-sm">
              <span>
                <span className="label mr-2">Bowling</span>
                {bowler.name}
              </span>
              <span className="num text-dim">
                {oversString(bowler.legalBalls)}-{bowler.maidens}-{bowler.runs}-<span className="text-chalk">{bowler.wickets}</span>
                <span className="ml-2 text-dim">econ {runRate(bowler.runs, bowler.legalBalls).toFixed(1)}</span>
              </span>
            </div>
          )}
          {inn.partnership.balls > 0 && (
            <p className="mt-1.5 text-xs text-dim">
              Partnership <span className="num text-dim">{inn.partnership.runs}</span> off <span className="num text-dim">{inn.partnership.balls}</span>
            </p>
          )}
        </div>
      )}
    </section>
  );
}

/** Win predictor: a transparent formula over runs needed, balls left and wickets in hand (not AI). */
function WinBar({ chasing, defending, p }: { chasing: TeamInfo; defending: TeamInfo; p: number }) {
  return (
    <div className="mt-3" role="group" aria-label={`Win predictor: ${chasing.short} ${p} percent, ${defending.short} ${100 - p} percent`}>
      <div className="mb-1.5 flex items-baseline justify-between text-xs">
        <span className="num text-sm">
          {chasing.short} <span className="text-chalk">{p}%</span>
        </span>
        <span className="label !text-[9px]" title="Estimate from runs needed, balls left and wickets in hand. A formula, not AI.">
          Win predictor
        </span>
        <span className="num text-sm">
          <span className="text-chalk">{100 - p}%</span> {defending.short}
        </span>
      </div>
      <div className="flex h-1.5 overflow-hidden rounded-full bg-turf-3" aria-hidden="true">
        <div className="h-full transition-[width] duration-700 ease-out" style={{ width: `${p}%`, background: chasing.color }} />
        <div className="h-full flex-1" style={{ background: defending.color, opacity: 0.85 }} />
      </div>
    </div>
  );
}

function Stat({ label, value, accent, title }: { label: string; value: string; accent?: boolean; title?: string }) {
  return (
    <div className="flex items-baseline gap-1.5" title={title}>
      <dt className="label !text-[10px]">{label}</dt>
      <dd className={`num text-base ${accent ? 'text-lime' : ''}`}>{value}</dd>
    </div>
  );
}

/** The reducer stores display chips ("4", "W", "1wd"); map them back to chip styling. */
function ChipFromLabel({ label, fresh }: { label: string; fresh: boolean }) {
  const d = {
    runsBat: /^\d$/.test(label) ? Number(label) : /^(\d)\+nb$/.test(label) ? Number(label[0]) : 0,
    extraType: label.endsWith('wd') ? 'wide' : label.includes('nb') ? 'noball' : label.endsWith('lb') ? 'legbye' : /^\d+b$/.test(label) ? 'bye' : null,
    extraRuns: label.endsWith('wd') || label.endsWith('lb') || /^\d+b$/.test(label) ? parseInt(label, 10) : label.includes('nb') ? 1 : 0,
    wicketKind: label === 'W' ? 'bowled' : null,
    playerOut: null,
    fielder: null,
  } as const;
  return <BallChip d={d} fresh={fresh} />;
}
