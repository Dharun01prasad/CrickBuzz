import type { Ball, Bucket, CycleMeta, Delivery, OverTarget, ScoreSnapshot } from './types.js';

export interface BatterCard {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  out: boolean;
  dismissal: string | null;
}

export interface BowlerCard {
  name: string;
  legalBalls: number;
  runs: number;
  wickets: number;
  maidens: number;
  wides: number;
  noballs: number;
  dots: number;
}

export interface OverSummary {
  over: number;
  bowler: string;
  runs: number;
  /** Runs charged to the bowler (excludes byes and leg-byes): decides maidens. */
  bowlerRuns: number;
  wickets: number;
  legalBalls: number;
  /** Display chips, e.g. "0", "4", "W", "1wd", "2lb". */
  balls: string[];
}

export interface FallOfWicket {
  wicket: number;
  runs: number;
  overs: string;
  batter: string;
}

export interface InningsScore {
  number: number;
  battingTeam: 0 | 1;
  bowlingTeam: 0 | 1;
  runs: number;
  wickets: number;
  legalBalls: number;
  extras: { wides: number; noballs: number; byes: number; legbyes: number; total: number };
  batters: BatterCard[];
  bowlers: BowlerCard[];
  fow: FallOfWicket[];
  overs: OverSummary[];
  striker: string | null;
  nonStriker: string | null;
  nextBatterIdx: number;
  partnership: { runs: number; balls: number };
  fours: number;
  sixes: number;
  complete: boolean;
}

export interface MatchScore {
  meta: CycleMeta;
  innings: InningsScore[];
  /** 1-based number of the innings in progress (or the last one when complete). */
  current: number;
  target: number | null;
  status: 'live' | 'complete';
  result: string | null;
  winner: 0 | 1 | null;
  lastSeq: number;
}

export const MAX_WICKETS = 10;

export function oversString(legalBalls: number): string {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}

export function runRate(runs: number, legalBalls: number): number {
  return legalBalls === 0 ? 0 : Math.round((runs * 600) / legalBalls) / 100;
}

export function bucketFor(runs: number): Bucket {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

const BUCKET_ORDER: Bucket[] = ['0-5', '6-10', '11+'];
export const BUCKETS = BUCKET_ORDER;

export function isBucket(v: unknown): v is Bucket {
  return typeof v === 'string' && (BUCKET_ORDER as string[]).includes(v);
}

/** 10 for the right bucket, 3 for an adjacent one, 0 otherwise. */
export function predictionPoints(predicted: Bucket, actualRuns: number): number {
  const a = BUCKET_ORDER.indexOf(bucketFor(actualRuns));
  const p = BUCKET_ORDER.indexOf(predicted);
  if (a === p) return 10;
  if (Math.abs(a - p) === 1) return 3;
  return 0;
}

function newInnings(meta: CycleMeta, number: number): InningsScore {
  const battingTeam = (number === 1 ? meta.battingFirst : 1 - meta.battingFirst) as 0 | 1;
  const team = meta.teams[battingTeam];
  return {
    number,
    battingTeam,
    bowlingTeam: (1 - battingTeam) as 0 | 1,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    extras: { wides: 0, noballs: 0, byes: 0, legbyes: 0, total: 0 },
    batters: [card(team.players[0].name), card(team.players[1].name)],
    bowlers: [],
    fow: [],
    overs: [],
    striker: team.players[0].name,
    nonStriker: team.players[1].name,
    nextBatterIdx: 2,
    partnership: { runs: 0, balls: 0 },
    fours: 0,
    sixes: 0,
    complete: false,
  };
}

function card(name: string): BatterCard {
  return { name, runs: 0, balls: 0, fours: 0, sixes: 0, out: false, dismissal: null };
}

export function createScore(meta: CycleMeta): MatchScore {
  return {
    meta,
    innings: [newInnings(meta, 1)],
    current: 1,
    target: null,
    status: 'live',
    result: null,
    winner: null,
    lastSeq: 0,
  };
}

export function currentInnings(score: MatchScore): InningsScore {
  return score.innings[score.current - 1];
}

function batterCard(inn: InningsScore, name: string): BatterCard {
  let c = inn.batters.find((b) => b.name === name);
  if (!c) {
    c = card(name);
    inn.batters.push(c);
  }
  return c;
}

function bowlerCard(inn: InningsScore, name: string): BowlerCard {
  let c = inn.bowlers.find((b) => b.name === name);
  if (!c) {
    c = { name, legalBalls: 0, runs: 0, wickets: 0, maidens: 0, wides: 0, noballs: 0, dots: 0 };
    inn.bowlers.push(c);
  }
  return c;
}

export function dismissalText(d: Delivery, bowler: string): string {
  switch (d.wicketKind) {
    case 'caught':
      return d.fielder === bowler ? `c & b ${bowler}` : `c ${d.fielder ?? 'sub'} b ${bowler}`;
    case 'bowled':
      return `b ${bowler}`;
    case 'lbw':
      return `lbw b ${bowler}`;
    case 'stumped':
      return `st ${d.fielder ?? 'keeper'} b ${bowler}`;
    case 'runout':
      return `run out (${d.fielder ?? 'sub'})`;
    default:
      return '';
  }
}

export function ballChip(d: Delivery): string {
  const total = d.runsBat + d.extraRuns;
  if (d.wicketKind) return 'W';
  switch (d.extraType) {
    case 'wide':
      return `${d.extraRuns}wd`;
    case 'noball':
      return d.runsBat ? `${d.runsBat}+nb` : 'nb';
    case 'bye':
      return `${d.extraRuns}b`;
    case 'legbye':
      return `${d.extraRuns}lb`;
    default:
      return String(total);
  }
}

export function isLegal(d: Pick<Delivery, 'extraType'>): boolean {
  return d.extraType !== 'wide' && d.extraType !== 'noball';
}

/**
 * Where the next delivery sits: over index, ball number, who is on strike, who bowls.
 * The simulator uses this to fill in a Ball so it always agrees with the reducer.
 */
export function nextBallPosition(score: MatchScore): { innings: number; over: number; ballInOver: number } {
  const inn = currentInnings(score);
  return {
    innings: inn.number,
    over: Math.floor(inn.legalBalls / 6),
    ballInOver: (inn.legalBalls % 6) + 1,
  };
}

/** Applies one ball to the score. Mutates `score` in place and returns it. */
export function applyBall(score: MatchScore, ball: Ball): MatchScore {
  if (score.status === 'complete') return score;
  const inn = currentInnings(score);
  if (ball.innings !== inn.number) {
    throw new Error(`ball ${ball.seq} is for innings ${ball.innings}, but innings ${inn.number} is in progress`);
  }
  const legal = isLegal(ball);
  const total = ball.runsBat + ball.extraRuns;

  inn.runs += total;
  inn.partnership.runs += total;
  if (legal) {
    inn.legalBalls += 1;
    inn.partnership.balls += 1;
  }

  // Extras
  if (ball.extraType === 'wide') inn.extras.wides += ball.extraRuns;
  if (ball.extraType === 'noball') inn.extras.noballs += ball.extraRuns;
  if (ball.extraType === 'bye') inn.extras.byes += ball.extraRuns;
  if (ball.extraType === 'legbye') inn.extras.legbyes += ball.extraRuns;
  inn.extras.total += ball.extraRuns;

  // Batter
  const bat = batterCard(inn, ball.batter);
  batterCard(inn, ball.nonStriker);
  if (ball.extraType !== 'wide') bat.balls += 1;
  bat.runs += ball.runsBat;
  if (ball.runsBat === 4) {
    bat.fours += 1;
    inn.fours += 1;
  }
  if (ball.runsBat === 6) {
    bat.sixes += 1;
    inn.sixes += 1;
  }

  // Bowler
  const bowl = bowlerCard(inn, ball.bowler);
  const bowlerRuns = ball.runsBat + (ball.extraType === 'wide' || ball.extraType === 'noball' ? ball.extraRuns : 0);
  bowl.runs += bowlerRuns;
  if (legal) bowl.legalBalls += 1;
  if (legal && total === 0) bowl.dots += 1;
  if (ball.extraType === 'wide') bowl.wides += 1;
  if (ball.extraType === 'noball') bowl.noballs += 1;

  // Over summary
  let ov = inn.overs.find((o) => o.over === ball.over);
  if (!ov) {
    ov = { over: ball.over, bowler: ball.bowler, runs: 0, bowlerRuns: 0, wickets: 0, legalBalls: 0, balls: [] };
    inn.overs.push(ov);
  }
  ov.runs += total;
  ov.bowlerRuns += bowlerRuns;
  if (legal) ov.legalBalls += 1;
  ov.balls.push(ballChip(ball));

  // Strike rotation for runs actually run
  const ran =
    ball.extraType === 'wide'
      ? ball.extraRuns - 1
      : ball.extraType === 'bye' || ball.extraType === 'legbye'
        ? ball.extraRuns
        : ball.runsBat === 4 || ball.runsBat === 6
          ? 0
          : ball.runsBat;
  inn.striker = ball.batter;
  inn.nonStriker = ball.nonStriker;
  if (ran % 2 === 1) swapStrike(inn);

  // Wicket
  if (ball.wicketKind && ball.playerOut) {
    inn.wickets += 1;
    ov.wickets += 1;
    if (ball.wicketKind !== 'runout') bowl.wickets += 1;
    const out = batterCard(inn, ball.playerOut);
    out.out = true;
    out.dismissal = dismissalText(ball, ball.bowler);
    inn.fow.push({ wicket: inn.wickets, runs: inn.runs, overs: oversString(inn.legalBalls), batter: ball.playerOut });
    inn.partnership = { runs: 0, balls: 0 };
    const team = score.meta.teams[inn.battingTeam];
    const incoming = inn.wickets < MAX_WICKETS ? (team.players[inn.nextBatterIdx]?.name ?? null) : null;
    if (incoming) {
      inn.nextBatterIdx += 1;
      batterCard(inn, incoming);
    }
    if (inn.striker === ball.playerOut) inn.striker = incoming;
    else if (inn.nonStriker === ball.playerOut) inn.nonStriker = incoming;
  }

  // End of over
  const overDone = legal && inn.legalBalls % 6 === 0;
  if (overDone) {
    if (ov.bowlerRuns === 0 && ov.legalBalls === 6) bowl.maidens += 1;
    swapStrike(inn);
  }

  score.lastSeq = ball.seq;

  // End of innings / match
  const maxBalls = score.meta.formatOvers * 6;
  const chased = score.target !== null && inn.runs >= score.target;
  if (inn.wickets >= MAX_WICKETS || inn.legalBalls >= maxBalls || chased) {
    inn.complete = true;
    if (inn.number === 1) {
      score.target = inn.runs + 1;
      score.innings.push(newInnings(score.meta, 2));
      score.current = 2;
    } else {
      finishMatch(score);
    }
  }
  return score;
}

function swapStrike(inn: InningsScore) {
  const s = inn.striker;
  inn.striker = inn.nonStriker;
  inn.nonStriker = s;
}

function finishMatch(score: MatchScore) {
  const [first, second] = score.innings;
  const teams = score.meta.teams;
  score.status = 'complete';
  if (second.runs > first.runs) {
    const wk = MAX_WICKETS - second.wickets;
    const left = score.meta.formatOvers * 6 - second.legalBalls;
    score.winner = second.battingTeam;
    score.result = `${teams[second.battingTeam].name} won by ${wk} wicket${wk === 1 ? '' : 's'}${left > 0 ? ` (${left} ball${left === 1 ? '' : 's'} left)` : ''}`;
  } else if (second.runs < first.runs) {
    const by = first.runs - second.runs;
    score.winner = first.battingTeam;
    score.result = `${teams[first.battingTeam].name} won by ${by} run${by === 1 ? '' : 's'}`;
  } else {
    score.winner = null;
    score.result = 'Match tied';
  }
}

export function snapshot(score: MatchScore): ScoreSnapshot {
  // After an innings break the "current" innings has 0 balls; the snapshot should still
  // describe the innings that the last ball belonged to when the next has not started.
  const inn = currentInnings(score);
  const shown = inn.legalBalls === 0 && inn.overs.length === 0 && score.innings.length > 1 ? score.innings[score.current - 2] : inn;
  const target = shown.number === 2 ? score.target : null;
  const ballsLeft = score.meta.formatOvers * 6 - shown.legalBalls;
  return {
    innings: shown.number,
    battingTeam: score.meta.teams[shown.battingTeam].short,
    runs: shown.runs,
    wickets: shown.wickets,
    overs: oversString(shown.legalBalls),
    legalBalls: shown.legalBalls,
    runRate: runRate(shown.runs, shown.legalBalls),
    target,
    requiredRate:
      target !== null && ballsLeft > 0 && score.status === 'live'
        ? Math.round(((target - shown.runs) * 600) / ballsLeft) / 100
        : null,
  };
}

/**
 * The first over that has not had a delivery yet: predictions for it (and any later over) are open.
 * Null when the match is complete.
 */
export function predictionOpenFor(score: MatchScore): OverTarget | null {
  if (score.status === 'complete') return null;
  const inn = currentInnings(score);
  const idx = Math.floor(inn.legalBalls / 6);
  const started = inn.overs.some((o) => o.over === idx);
  const over = started ? idx + 1 : idx;
  if (over >= score.meta.formatOvers) {
    return inn.number === 1 ? { innings: 2, over: 0 } : null;
  }
  return { innings: inn.number, over };
}

/** Whether an over can still take predictions (it has not started and is inside the match). */
export function isOverOpen(score: MatchScore, target: OverTarget): boolean {
  if (score.status === 'complete') return false;
  if (!Number.isInteger(target.innings) || !Number.isInteger(target.over)) return false;
  if (target.innings < 1 || target.innings > 2) return false;
  if (target.over < 0 || target.over >= score.meta.formatOvers) return false;
  const open = predictionOpenFor(score);
  if (!open) return false;
  if (target.innings < open.innings) return false;
  if (target.innings === open.innings && target.over < open.over) return false;
  return true;
}

export function cloneScore(score: MatchScore): MatchScore {
  return structuredClone(score);
}

/** Rebuild a score from scratch. Balls must be in seq order and belong to meta's cycle. */
export function buildScore(meta: CycleMeta, balls: Ball[]): MatchScore {
  const s = createScore(meta);
  for (const b of balls) applyBall(s, b);
  return s;
}
