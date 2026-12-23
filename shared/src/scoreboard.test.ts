import { describe, expect, it } from 'vitest';
import {
  applyBall,
  bucketFor,
  createScore,
  currentInnings,
  isOverOpen,
  oversString,
  predictionOpenFor,
  predictionPoints,
  runRate,
  snapshot,
  TEAM_POOL,
  type Ball,
  type CycleMeta,
  type Delivery,
  type MatchScore,
  bowlersOf,
} from './index.js';

const meta = (formatOvers = 2): CycleMeta => ({
  matchId: 'demo',
  cycle: 1,
  formatOvers,
  teams: [TEAM_POOL[0], TEAM_POOL[1]],
  battingFirst: 0,
  tossWinner: 0,
  tossDecision: 'bat',
  venue: 'Test Ground',
  startedAt: 0,
});

/** Bowl a delivery using the reducer's own idea of striker / bowler / position. */
function bowl(score: MatchScore, d: Partial<Delivery> = {}): Ball {
  const inn = currentInnings(score);
  const over = Math.floor(inn.legalBalls / 6);
  const full: Delivery = { runsBat: 0, extraType: null, extraRuns: 0, wicketKind: null, playerOut: null, fielder: null, ...d };
  if (full.wicketKind && !full.playerOut) full.playerOut = inn.striker;
  const ball: Ball = {
    seq: score.lastSeq + 1,
    matchId: 'demo',
    cycle: 1,
    innings: inn.number,
    over,
    ballInOver: (inn.legalBalls % 6) + 1,
    legal: full.extraType !== 'wide' && full.extraType !== 'noball',
    batter: inn.striker!,
    nonStriker: inn.nonStriker!,
    bowler: bowlersOf(score.meta.teams[inn.bowlingTeam])[over % 5],
    ...full,
    totalRuns: full.runsBat + full.extraRuns,
    score: null as never,
    commentary: null,
    ts: 0,
  };
  applyBall(score, ball);
  return ball;
}

describe('overs and run rate', () => {
  it('formats overs from legal balls', () => {
    expect(oversString(0)).toBe('0.0');
    expect(oversString(5)).toBe('0.5');
    expect(oversString(6)).toBe('1.0');
    expect(oversString(23)).toBe('3.5');
  });
  it('run rate is 0 before a legal ball and 2-dp after', () => {
    expect(runRate(10, 0)).toBe(0);
    expect(runRate(10, 6)).toBe(10);
    expect(runRate(7, 4)).toBe(10.5);
    expect(runRate(1, 3)).toBe(2);
  });
});

describe('applyBall', () => {
  it('counts runs, legal balls and rotates strike on odd runs', () => {
    const s = createScore(meta());
    const [a, b] = [s.meta.teams[0].players[0].name, s.meta.teams[0].players[1].name];
    bowl(s, { runsBat: 1 });
    const inn = currentInnings(s);
    expect(inn.runs).toBe(1);
    expect(inn.legalBalls).toBe(1);
    expect(inn.striker).toBe(b);
    expect(inn.nonStriker).toBe(a);
    bowl(s, { runsBat: 4 });
    expect(inn.striker).toBe(b); // boundaries do not swap
    expect(inn.batters.find((x) => x.name === b)!.fours).toBe(1);
  });

  it('wides and no-balls do not count as legal balls but add runs', () => {
    const s = createScore(meta());
    bowl(s, { extraType: 'wide', extraRuns: 1 });
    bowl(s, { extraType: 'noball', extraRuns: 1, runsBat: 4 });
    const inn = currentInnings(s);
    expect(inn.legalBalls).toBe(0);
    expect(inn.runs).toBe(6);
    expect(inn.extras).toMatchObject({ wides: 1, noballs: 1, total: 2 });
    // The batter faces the no-ball (ball counts for him) but not the wide.
    expect(inn.batters[0].balls).toBe(1);
    expect(inn.batters[0].runs).toBe(4);
    // Bowler is charged for both.
    expect(inn.bowlers[0].runs).toBe(6);
    expect(inn.bowlers[0].legalBalls).toBe(0);
    expect(snapshot(s).overs).toBe('0.0');
  });

  it('byes and leg-byes count to the total, not the batter or bowler', () => {
    const s = createScore(meta());
    bowl(s, { extraType: 'bye', extraRuns: 1 });
    bowl(s, { extraType: 'legbye', extraRuns: 4 });
    const inn = currentInnings(s);
    expect(inn.runs).toBe(5);
    expect(inn.legalBalls).toBe(2);
    expect(inn.bowlers[0].runs).toBe(0);
    expect(inn.batters.every((b) => b.runs === 0)).toBe(true);
  });

  it('ends the over after 6 legal balls, swaps strike and records a maiden', () => {
    const s = createScore(meta());
    const opener = currentInnings(s).striker;
    bowl(s, { extraType: 'wide', extraRuns: 1 });
    for (let i = 0; i < 6; i++) bowl(s);
    const inn = currentInnings(s);
    expect(oversString(inn.legalBalls)).toBe('1.0');
    expect(inn.striker).not.toBe(opener);
    expect(inn.overs[0].balls).toEqual(['1wd', '0', '0', '0', '0', '0', '0']);
    // A wide spoils the maiden.
    expect(inn.bowlers[0].maidens).toBe(0);
    for (let i = 0; i < 6; i++) bowl(s);
    expect(inn.bowlers[1].maidens).toBe(1);
  });

  it('handles wickets: dismissal text, fall of wickets, next batter in', () => {
    const s = createScore(meta());
    bowl(s, { runsBat: 2 });
    const b = bowl(s, { wicketKind: 'caught', fielder: 'Someone Else' });
    const inn = currentInnings(s);
    expect(inn.wickets).toBe(1);
    expect(inn.fow[0]).toMatchObject({ wicket: 1, runs: 2, overs: '0.2' });
    const out = inn.batters.find((x) => x.name === b.playerOut)!;
    expect(out.dismissal).toBe(`c Someone Else b ${b.bowler}`);
    expect(inn.striker).toBe(s.meta.teams[0].players[2].name);
    expect(inn.bowlers[0].wickets).toBe(1);
  });

  it('run outs do not count for the bowler', () => {
    const s = createScore(meta());
    bowl(s, { wicketKind: 'runout', fielder: 'X' });
    expect(currentInnings(s).bowlers[0].wickets).toBe(0);
    expect(currentInnings(s).wickets).toBe(1);
  });

  it('moves to the second innings when overs run out and sets the target', () => {
    const s = createScore(meta(1));
    for (let i = 0; i < 6; i++) bowl(s, { runsBat: 1 });
    expect(s.current).toBe(2);
    expect(s.target).toBe(7);
    expect(s.innings[0].complete).toBe(true);
    // Snapshot still describes the finished innings until the chase starts.
    expect(snapshot(s)).toMatchObject({ innings: 1, runs: 6, overs: '1.0' });
  });

  it('ends the match when the target is chased', () => {
    const s = createScore(meta(1));
    for (let i = 0; i < 6; i++) bowl(s, { runsBat: 1 });
    bowl(s, { runsBat: 6 });
    bowl(s, { runsBat: 1 });
    expect(s.status).toBe('complete');
    expect(s.result).toMatch(/won by 10 wickets \(4 balls left\)/);
    expect(s.winner).toBe(1);
  });

  it('ends the innings at 10 wickets', () => {
    const s = createScore(meta(5));
    for (let i = 0; i < 10; i++) bowl(s, { wicketKind: 'bowled' });
    expect(s.innings[0].complete).toBe(true);
    expect(s.innings[0].wickets).toBe(10);
    expect(s.current).toBe(2);
  });

  it('declares a defended total', () => {
    const s = createScore(meta(1));
    for (let i = 0; i < 6; i++) bowl(s, { runsBat: 2 });
    for (let i = 0; i < 6; i++) bowl(s, { runsBat: 1 });
    expect(s.result).toBe(`${s.meta.teams[0].name} won by 6 runs`);
  });
});

describe('predictions', () => {
  it('buckets runs', () => {
    expect(bucketFor(0)).toBe('0-5');
    expect(bucketFor(5)).toBe('0-5');
    expect(bucketFor(6)).toBe('6-10');
    expect(bucketFor(10)).toBe('6-10');
    expect(bucketFor(11)).toBe('11+');
    expect(bucketFor(36)).toBe('11+');
  });

  it('scores 10 for the right bucket, 3 for the adjacent one, 0 otherwise', () => {
    expect(predictionPoints('6-10', 8)).toBe(10);
    expect(predictionPoints('0-5', 8)).toBe(3);
    expect(predictionPoints('11+', 8)).toBe(3);
    expect(predictionPoints('11+', 2)).toBe(0);
    expect(predictionPoints('0-5', 14)).toBe(0);
  });

  it('opens the next unstarted over and locks one that has a delivery', () => {
    const s = createScore(meta(2));
    expect(predictionOpenFor(s)).toEqual({ innings: 1, over: 0 });
    bowl(s, { extraType: 'wide', extraRuns: 1 }); // a wide starts the over
    expect(predictionOpenFor(s)).toEqual({ innings: 1, over: 1 });
    expect(isOverOpen(s, { innings: 1, over: 0 })).toBe(false);
    expect(isOverOpen(s, { innings: 1, over: 1 })).toBe(true);
    for (let i = 0; i < 6; i++) bowl(s);
    // Over 0 finished, over 1 not started: still open.
    expect(isOverOpen(s, { innings: 1, over: 1 })).toBe(true);
    bowl(s);
    expect(isOverOpen(s, { innings: 1, over: 1 })).toBe(false);
    // Last over of innings 1 in progress: innings 2's first over opens.
    expect(predictionOpenFor(s)).toEqual({ innings: 2, over: 0 });
    expect(isOverOpen(s, { innings: 1, over: 5 })).toBe(false); // outside the 2-over match
    expect(isOverOpen(s, { innings: 3, over: 0 })).toBe(false);
  });
});
