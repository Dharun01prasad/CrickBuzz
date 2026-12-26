import { useState } from 'react';
import { Database, Sparkles } from 'lucide-react';
import { oversString, runRate, type InningsScore, type InningsSummary, type MatchScore } from '@krik/shared';
import { Manhattan } from './Manhattan';
import { Worm } from './Worm';

export function Scorecard({ score }: { score: MatchScore }) {
  const played = score.innings.filter((i) => i.legalBalls > 0 || i.overs.length > 0 || i.number === 1);
  const [tab, setTab] = useState(played.length - 1);
  const idx = Math.min(tab, played.length - 1);
  const inn = played[idx];
  const teams = score.meta.teams;

  return (
    <section aria-labelledby="sc-heading" className="space-y-4">
      <h2 id="sc-heading" className="sr-only">
        Full scorecard
      </h2>
      <div className="card p-4">
        <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          <Meta k="Venue" v={score.meta.venue} />
          <Meta k="Toss" v={`${teams[score.meta.tossWinner].short}, chose to ${score.meta.tossDecision}`} />
          <Meta k="Format" v={`${score.meta.formatOvers} overs a side`} />
          <Meta k="Status" v={score.result ?? (score.current === 2 ? `Target ${score.target}` : 'First innings')} />
        </dl>
      </div>

      {played.some((i) => i.overs.length > 0) && (
        <div className="card p-4">
          <div className="label mb-2">Run race</div>
          <Worm
            lines={played.filter((i) => i.overs.length > 0).map((i) => ({ team: teams[i.battingTeam], innings: i }))}
            formatOvers={score.meta.formatOvers}
            target={score.target}
          />
        </div>
      )}

      <div role="tablist" aria-label="Innings" className="flex gap-2">
        {played.map((i, k) => (
          <button
            key={i.number}
            role="tab"
            aria-selected={k === idx}
            onClick={() => setTab(k)}
            className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-sm ${k === idx ? 'border-lime bg-lime/10' : 'border-line bg-turf hover:bg-turf-2'}`}
          >
            <span className="h-3 w-1 rounded-full" style={{ background: teams[i.battingTeam].color }} aria-hidden="true" />
            <span className="num">{teams[i.battingTeam].short}</span>
            <span className="num text-dim">
              {i.runs}/{i.wickets}
            </span>
          </button>
        ))}
      </div>

      <InningsCard inn={inn} score={score} />
    </section>
  );
}

function Meta({ k, v }: { k: string; v: string }) {
  return (
    <div>
      <dt className="label !text-[10px]">{k}</dt>
      <dd className="mt-0.5">{v}</dd>
    </div>
  );
}

function InningsCard({ inn, score }: { inn: InningsScore; score: MatchScore }) {
  const teams = score.meta.teams;
  const bat = teams[inn.battingTeam];
  const batted = inn.batters.filter((b) => b.balls > 0 || b.out || b.name === inn.striker || b.name === inn.nonStriker);
  const yet = bat.players.map((p) => p.name).filter((n) => !inn.batters.some((b) => b.name === n));
  return (
    <div className="card overflow-hidden" role="tabpanel">
      <div className="flex items-baseline justify-between border-b border-line px-4 py-3">
        <h3 className="font-semibold">{bat.name}</h3>
        <span className="num text-lg">
          {inn.runs}/{inn.wickets} <span className="text-sm text-dim">({oversString(inn.legalBalls)} ov, RR {runRate(inn.runs, inn.legalBalls).toFixed(2)})</span>
        </span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[330px] text-sm">
          <caption className="sr-only">Batting, {bat.name}</caption>
          <thead>
            <tr className="label border-b border-line text-left">
              <th scope="col" className="px-4 py-2 font-semibold">
                Batter
              </th>
              <th scope="col" className="px-1.5 py-2 text-right font-semibold">
                R
              </th>
              <th scope="col" className="px-1.5 py-2 text-right font-semibold">
                B
              </th>
              <th scope="col" className="px-1.5 py-2 text-right font-semibold">
                4s
              </th>
              <th scope="col" className="px-1.5 py-2 text-right font-semibold">
                6s
              </th>
              <th scope="col" className="pl-1.5 pr-4 py-2 text-right font-semibold">
                SR
              </th>
            </tr>
          </thead>
          <tbody>
            {batted.map((b) => (
              <tr key={b.name} className="border-b border-line/50">
                <th scope="row" className="px-4 py-2 text-left font-normal">
                  <span className={b.out ? '' : 'font-semibold'}>
                    {b.name}
                    {(b.name === inn.striker || b.name === inn.nonStriker) && !inn.complete && !b.out ? <span className="text-lime">*</span> : null}
                  </span>
                  <span className="block text-xs text-faint">{b.out ? b.dismissal : inn.complete ? 'not out' : 'batting'}</span>
                </th>
                <td className="num px-1.5 py-2 text-right text-base">{b.runs}</td>
                <td className="num px-1.5 py-2 text-right text-dim">{b.balls}</td>
                <td className="num px-1.5 py-2 text-right text-dim">{b.fours}</td>
                <td className="num px-1.5 py-2 text-right text-dim">{b.sixes}</td>
                <td className="num pl-1.5 pr-4 py-2 text-right text-dim">{b.balls ? ((b.runs * 100) / b.balls).toFixed(1) : '–'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="space-y-1 border-b border-line px-4 py-3 text-sm">
        <p>
          <span className="text-dim">Extras </span>
          <span className="num">{inn.extras.total}</span>
          <span className="text-faint">
            {' '}
            (wd {inn.extras.wides}, nb {inn.extras.noballs}, b {inn.extras.byes}, lb {inn.extras.legbyes})
          </span>
        </p>
        {yet.length > 0 && (
          <p>
            <span className="text-dim">Yet to bat </span>
            <span className="text-faint">{yet.join(', ')}</span>
          </p>
        )}
        {inn.fow.length > 0 && (
          <p>
            <span className="text-dim">Fall of wickets </span>
            <span className="text-faint">{inn.fow.map((f) => `${f.wicket}-${f.runs} (${f.batter.split(' ').slice(-1)[0]}, ${f.overs})`).join(' · ')}</span>
          </p>
        )}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[330px] text-sm">
          <caption className="sr-only">Bowling, {teams[inn.bowlingTeam].name}</caption>
          <thead>
            <tr className="label border-b border-line text-left">
              <th scope="col" className="px-4 py-2 font-semibold">
                Bowler
              </th>
              <th scope="col" className="px-1.5 py-2 text-right font-semibold">
                O
              </th>
              <th scope="col" className="px-1.5 py-2 text-right font-semibold">
                M
              </th>
              <th scope="col" className="px-1.5 py-2 text-right font-semibold">
                R
              </th>
              <th scope="col" className="px-1.5 py-2 text-right font-semibold">
                W
              </th>
              <th scope="col" className="pl-1.5 pr-4 py-2 text-right font-semibold">
                Econ
              </th>
            </tr>
          </thead>
          <tbody>
            {inn.bowlers.map((b) => (
              <tr key={b.name} className="border-b border-line/50">
                <th scope="row" className="px-4 py-2 text-left font-normal">
                  {b.name}
                  {b.wides + b.noballs > 0 && <span className="ml-1 text-xs text-faint">({[b.wides && `${b.wides}wd`, b.noballs && `${b.noballs}nb`].filter(Boolean).join(', ')})</span>}
                </th>
                <td className="num px-1.5 py-2 text-right text-dim">{oversString(b.legalBalls)}</td>
                <td className="num px-1.5 py-2 text-right text-dim">{b.maidens}</td>
                <td className="num px-1.5 py-2 text-right text-dim">{b.runs}</td>
                <td className="num px-1.5 py-2 text-right text-base">{b.wickets}</td>
                <td className="num pl-1.5 pr-4 py-2 text-right text-dim">{runRate(b.runs, b.legalBalls).toFixed(2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="px-4 py-4">
        <div className="label mb-2">Runs per over</div>
        <Manhattan innings={inn} formatOvers={score.meta.formatOvers} color={bat.color} />
      </div>
    </div>
  );
}

export function SummaryCard({ s, score }: { s: InningsSummary; score: MatchScore | null }) {
  const sameMatch = score && score.meta.cycle === s.cycle;
  return (
    <article className="card relative overflow-hidden p-4" aria-label={`Innings ${s.innings} summary`}>
      <div className="absolute inset-y-0 left-0 w-1 bg-lime" aria-hidden="true" />
      <div className="flex items-center gap-2">
        {s.source === 'llm' ? <Sparkles className="h-3.5 w-3.5 text-lime" aria-hidden="true" /> : <Database className="h-3.5 w-3.5 text-dim" aria-hidden="true" />}
        <h3 className="label !text-chalk">
          {!sameMatch && score && s.cycle === score.meta.cycle - 1 && s.innings === 2 ? `Last match · result` : `Innings ${s.innings} summary${!sameMatch ? ` · match ${s.cycle}` : ''}`}
        </h3>
        <span className="ml-auto text-[11px] text-faint" title={s.source === 'llm' ? 'Written by the AI from the match data; every number checked against it' : 'Built straight from the match data'}>
          {s.source === 'llm' ? 'AI · numbers checked' : 'From match data'}
        </span>
      </div>
      <p className="mt-2 text-[15px] leading-relaxed">{s.summary}</p>
      <ul className="mt-3 space-y-1.5">
        {s.highlights.map((h, i) => (
          <li key={i} className="flex gap-2 text-sm text-dim">
            <span className="num text-lime">{i + 1}</span>
            <span>{h}</span>
          </li>
        ))}
      </ul>
    </article>
  );
}
