import { currentInnings, oversString, runRate, type InningsScore, type MatchScore } from '@krik/shared';

export interface BatterFact {
  name: string;
  team: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: number;
  status: string;
}

export interface BowlerFact {
  name: string;
  team: string;
  overs: string;
  maidens: number;
  runs: number;
  wickets: number;
  economy: number;
  wides: number;
  noballs: number;
  dots: number;
}

export interface InningsFact {
  innings: number;
  battingTeam: string;
  bowlingTeam: string;
  score: string;
  runs: number;
  wickets: number;
  overs: string;
  runRate: number;
  fours: number;
  sixes: number;
  extras: { total: number; wides: number; noballs: number; byes: number; legbyes: number };
  batting: BatterFact[];
  bowling: BowlerFact[];
  fallOfWickets: string[];
  overByOver: Array<{ overNumber: number; bowler: string; runs: number; wickets: number }>;
  complete: boolean;
  atCrease?: { striker: string | null; nonStriker: string | null; partnershipRuns: number; partnershipBalls: number };
}

export interface MatchFacts {
  match: {
    teams: string[];
    venue: string;
    format: string;
    toss: string;
    status: 'live' | 'complete';
    result: string | null;
    currentInnings: number;
    target: number | null;
    chase: { runsNeeded: number; ballsLeft: number; requiredRate: number } | null;
  };
  innings: InningsFact[];
  leaders: {
    topScorer: BatterFact | null;
    bestBowler: BowlerFact | null;
    mostSixes: BatterFact | null;
    mostFours: BatterFact | null;
    highestStrikeRate: BatterFact | null;
    bestEconomy: BowlerFact | null;
  };
}

const sr = (runs: number, balls: number) => (balls ? Math.round((runs * 10000) / balls) / 100 : 0);
const econ = (runs: number, legal: number) => runRate(runs, legal);

function inningsFact(score: MatchScore, inn: InningsScore, live: boolean): InningsFact {
  const teams = score.meta.teams;
  const bat = teams[inn.battingTeam].name;
  const bowl = teams[inn.bowlingTeam].name;
  return {
    innings: inn.number,
    battingTeam: bat,
    bowlingTeam: bowl,
    score: `${inn.runs}/${inn.wickets}`,
    runs: inn.runs,
    wickets: inn.wickets,
    overs: oversString(inn.legalBalls),
    runRate: runRate(inn.runs, inn.legalBalls),
    fours: inn.fours,
    sixes: inn.sixes,
    extras: { ...inn.extras },
    batting: inn.batters
      .filter((b) => b.balls > 0 || b.out || b.name === inn.striker || b.name === inn.nonStriker)
      .map((b) => ({
        name: b.name,
        team: bat,
        runs: b.runs,
        balls: b.balls,
        fours: b.fours,
        sixes: b.sixes,
        strikeRate: sr(b.runs, b.balls),
        status: b.out ? (b.dismissal ?? 'out') : inn.complete ? 'not out' : live ? 'batting' : 'not out',
      })),
    bowling: inn.bowlers.map((b) => ({
      name: b.name,
      team: bowl,
      overs: oversString(b.legalBalls),
      maidens: b.maidens,
      runs: b.runs,
      wickets: b.wickets,
      economy: econ(b.runs, b.legalBalls),
      wides: b.wides,
      noballs: b.noballs,
      dots: b.dots,
    })),
    fallOfWickets: inn.fow.map((f) => `${f.wicket}-${f.runs} (${f.batter}, ${f.overs} ov)`),
    overByOver: inn.overs.map((o) => ({ overNumber: o.over + 1, bowler: o.bowler, runs: o.runs, wickets: o.wickets })),
    complete: inn.complete,
    ...(live && !inn.complete
      ? { atCrease: { striker: inn.striker, nonStriker: inn.nonStriker, partnershipRuns: inn.partnership.runs, partnershipBalls: inn.partnership.balls } }
      : {}),
  };
}

function best<T>(items: T[], better: (a: T, b: T) => boolean): T | null {
  let r: T | null = null;
  for (const x of items) if (r === null || better(x, r)) r = x;
  return r;
}

/** Everything "Ask the match" and the summariser are allowed to know. Derived only from stored balls. */
export function buildFacts(score: MatchScore): MatchFacts {
  const m = score.meta;
  const live = score.status === 'live';
  const innings = score.innings
    .filter((inn) => inn.legalBalls > 0 || inn.overs.length > 0 || inn.number === 1)
    .map((inn) => inningsFact(score, inn, live && inn.number === score.current));
  const cur = currentInnings(score);
  const ballsLeft = m.formatOvers * 6 - cur.legalBalls;
  const allBat = innings.flatMap((i) => i.batting).filter((b) => b.balls > 0);
  const allBowl = innings.flatMap((i) => i.bowling).filter((b) => b.overs !== '0.0');
  return {
    match: {
      teams: [m.teams[0].name, m.teams[1].name],
      venue: m.venue,
      format: `${m.formatOvers} overs a side`,
      toss: `${m.teams[m.tossWinner].name} won the toss and chose to ${m.tossDecision}`,
      status: score.status,
      result: score.result,
      currentInnings: score.current,
      target: score.target,
      chase:
        live && score.current === 2 && score.target !== null
          ? { runsNeeded: score.target - cur.runs, ballsLeft, requiredRate: ballsLeft > 0 ? runRate(score.target - cur.runs, ballsLeft) : 0 }
          : null,
    },
    innings,
    leaders: {
      topScorer: best(allBat, (a, b) => a.runs > b.runs || (a.runs === b.runs && a.balls < b.balls)),
      bestBowler: best(allBowl, (a, b) => a.wickets > b.wickets || (a.wickets === b.wickets && a.runs < b.runs)),
      mostSixes: best(allBat.filter((b) => b.sixes > 0), (a, b) => a.sixes > b.sixes),
      mostFours: best(allBat.filter((b) => b.fours > 0), (a, b) => a.fours > b.fours),
      highestStrikeRate: best(allBat.filter((b) => b.balls >= 6), (a, b) => a.strikeRate > b.strikeRate),
      bestEconomy: best(allBowl.filter((b) => Number(b.overs) >= 1), (a, b) => a.economy < b.economy),
    },
  };
}

/** Every number that appears anywhere in the facts: the only numbers an AI answer may contain. */
export function factNumbers(facts: unknown, extra: string[] = []): Set<string> {
  const set = new Set<string>();
  const add = (s: string) => {
    for (const m of s.matchAll(/\d+(?:\.\d+)?/g)) set.add(normNum(m[0]));
  };
  add(JSON.stringify(facts));
  for (const e of extra) add(e);
  return set;
}

export function normNum(s: string): string {
  const n = Number(s);
  return Number.isFinite(n) ? String(n) : s;
}

/** Numbers in `text` that do not appear in the facts. Empty means the answer is grounded. */
export function ungroundedNumbers(text: string, allowed: Set<string>): string[] {
  const bad: string[] = [];
  // Strip ordinals' suffixes ("2nd") and scores like "86/3" are split into their parts by the regex.
  for (const m of text.matchAll(/\d+(?:\.\d+)?/g)) {
    const n = normNum(m[0]);
    if (!allowed.has(n)) bad.push(m[0]);
  }
  return bad;
}
