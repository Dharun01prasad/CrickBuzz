import { describe, expect, it } from 'vitest';
import { createScore, projectedScore, TEAM_POOL, winProbability, type CycleMeta, type MatchScore } from './index.js';

const meta: CycleMeta = {
  matchId: 'demo', cycle: 1, formatOvers: 10, teams: [TEAM_POOL[0], TEAM_POOL[1]], battingFirst: 0,
  tossWinner: 0, tossDecision: 'bat', venue: 'Test Ground', startedAt: 0,
} as CycleMeta;

/** A chase position: first innings `first` runs in 60 balls; chase at runs/wickets after `balls`. */
function chase(first: number, runs: number, wickets: number, balls: number): MatchScore {
  const s = createScore(meta);
  s.innings[0] = { ...s.innings[0], runs: first, legalBalls: 60, complete: true };
  s.innings[1] = { ...s.innings[0], number: 2, battingTeam: 1, bowlingTeam: 0, runs, wickets, legalBalls: balls, complete: false };
  s.current = 2;
  s.target = first + 1;
  return s;
}

describe('winProbability', () => {
  it('is null outside a chase', () => {
    expect(winProbability(createScore(meta))).toBeNull();
  });

  it('is even-ish at the start of a par chase and moves with the game', () => {
    const start = winProbability(chase(100, 0, 0, 0))!;
    expect(start.chasing).toBeGreaterThan(30);
    expect(start.chasing).toBeLessThan(70);
    expect(winProbability(chase(100, 80, 1, 42))!.chasing).toBeGreaterThan(80); // 21 off 18, 9 wickets in hand
    expect(winProbability(chase(100, 40, 7, 48))!.chasing).toBeLessThan(5); // 61 off 12, 3 in hand
    const a = winProbability(chase(100, 50, 2, 36))!.chasing;
    const b = winProbability(chase(100, 50, 6, 36))!.chasing;
    expect(a).toBeGreaterThan(b); // wickets matter
  });

  it('settles at the ends', () => {
    expect(winProbability(chase(100, 101, 3, 50))).toEqual({ chasing: 100, defending: 0 });
    expect(winProbability(chase(100, 90, 10, 50))).toEqual({ chasing: 0, defending: 100 });
    expect(winProbability(chase(100, 95, 4, 60))).toEqual({ chasing: 0, defending: 100 });
  });

  it('always sums to 100', () => {
    for (let r = 0; r <= 100; r += 7) for (let w = 0; w < 10; w += 3) {
      const p = winProbability(chase(100, r, w, 30))!;
      expect(p.chasing + p.defending).toBe(100);
    }
  });
});

describe('projectedScore', () => {
  it('projects the first innings at the current rate', () => {
    const s = createScore(meta);
    s.innings[0] = { ...s.innings[0], runs: 45, legalBalls: 30 };
    expect(projectedScore(s)).toEqual({ rate: 9, atCurrent: 90, atPlus2: 100 });
  });
  it('waits for the first over', () => {
    const s = createScore(meta);
    s.innings[0] = { ...s.innings[0], runs: 4, legalBalls: 3 };
    expect(projectedScore(s)).toBeNull();
  });
});
