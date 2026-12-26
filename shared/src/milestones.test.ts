import { describe, expect, it } from 'vitest';
import {
  applyBall,
  bowlersOf,
  cloneScore,
  createScore,
  currentInnings,
  milestonesFor,
  TEAM_POOL,
  type Ball,
  type CycleMeta,
  type Delivery,
  type MatchScore,
  type Milestone,
} from './index.js';

const meta: CycleMeta = {
  matchId: 'demo', cycle: 1, formatOvers: 20, teams: [TEAM_POOL[0], TEAM_POOL[1]], battingFirst: 0,
  tossWinner: 0, tossDecision: 'bat', venue: 'Test Ground', startedAt: 0,
};

/** Bowl one delivery and return the milestones it brought up. */
function bowl(score: MatchScore, d: Partial<Delivery> = {}, bowlerIdx?: number): Milestone[] {
  const inn = currentInnings(score);
  const over = Math.floor(inn.legalBalls / 6);
  const full: Delivery = { runsBat: 0, extraType: null, extraRuns: 0, wicketKind: null, playerOut: null, fielder: null, ...d };
  if (full.wicketKind && !full.playerOut) full.playerOut = inn.striker;
  const ball: Ball = {
    seq: score.lastSeq + 1, matchId: 'demo', cycle: 1, innings: inn.number, over,
    ballInOver: (inn.legalBalls % 6) + 1, legal: full.extraType !== 'wide' && full.extraType !== 'noball',
    batter: inn.striker!, nonStriker: inn.nonStriker!,
    bowler: bowlersOf(score.meta.teams[inn.bowlingTeam])[bowlerIdx ?? over % 5],
    ...full, totalRuns: full.runsBat + full.extraRuns, score: null as never, commentary: null, ts: 0,
  };
  const before = cloneScore(score);
  applyBall(score, ball);
  return milestonesFor(before, score, ball);
}

describe('milestonesFor', () => {
  it('flags a batter fifty, the 50 stand and the team 50 on the ball that crosses them, once', () => {
    const s = createScore(meta);
    const seen: Milestone[] = [];
    // Opener A: six sixes (36). Over ends, B on strike, takes a single; A hits 6, 6 (48, team 49), then a 4 (52).
    for (let i = 0; i < 6; i++) seen.push(...bowl(s, { runsBat: 6 }));
    seen.push(...bowl(s, { runsBat: 1 }), ...bowl(s, { runsBat: 6 }), ...bowl(s, { runsBat: 6 }));
    expect(seen).toEqual([]);
    const at52 = bowl(s, { runsBat: 4 });
    expect(at52.map((m) => m.kind).sort()).toEqual(['batter', 'partnership', 'team']);
    const fifty = at52.find((m) => m.kind === 'batter')!;
    expect(fifty.label).toBe('FIFTY');
    expect(fifty.text).toMatch(/That's 50 for \w+, off 9 balls\./);
    expect(at52.find((m) => m.kind === 'team')!.text).toBe(`${TEAM_POOL[0].short} bring up 50.`);
    expect(bowl(s, { runsBat: 4 })).toEqual([]); // nothing new
  });

  it('does not credit a partnership milestone on the ball that ends it', () => {
    const s = createScore(meta);
    for (let i = 0; i < 8; i++) bowl(s, { runsBat: 6 }); // 48 stand (strike swaps at the over, the pair stays)
    // Run out going for the third run off a no-ball: 48 + 1 + 2 = 51. The team 50 counts, the stand is over.
    const m = bowl(s, { runsBat: 2, extraType: 'noball', extraRuns: 1, wicketKind: 'runout' });
    expect(m.map((x) => x.kind)).toEqual(['team']);
  });

  it('flags a bowler reaching 3 wickets, but not for a run out', () => {
    const s = createScore(meta);
    expect(bowl(s, { wicketKind: 'bowled' }, 0)).toEqual([]);
    expect(bowl(s, { wicketKind: 'runout' }, 0)).toEqual([]);
    expect(bowl(s, { wicketKind: 'lbw' }, 0)).toEqual([]);
    const third = bowl(s, { wicketKind: 'bowled' }, 0);
    expect(third).toHaveLength(1);
    expect(third[0]).toMatchObject({ kind: 'bowler', label: '3 WICKETS' });
    expect(third[0].text).toMatch(/now has 3 wickets for 0 runs\./);
  });
});
