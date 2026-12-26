import { MAX_WICKETS, type MatchScore } from './scoreboard.js';

/**
 * Data-derived insights shown next to the scoreboard. These are transparent formulas over the ball
 * data, not AI output, and the UI labels them as model estimates.
 */

/** Share of a side's scoring power left with `w` wickets in hand (a rough DLS-style resource curve). */
const WICKET_RESOURCE = [0, 0.3, 0.5, 0.64, 0.75, 0.83, 0.89, 0.94, 0.97, 0.99, 1];

function normalCdf(x: number): number {
  // Abramowitz-Stegun 7.1.26
  const t = 1 / (1 + 0.3275911 * Math.abs(x) / Math.SQRT2);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t) * Math.exp(-(x * x) / 2);
  return x >= 0 ? (1 + y) / 2 : (1 - y) / 2;
}

/**
 * Chance the chasing side wins, from runs needed, balls left and wickets in hand.
 * Expected runs from here = balls left x par rate x wicket resource; spread grows with balls left.
 * Par rate is the first-innings rate (floored at 7 an over), so a big total makes the chase harder.
 */
export function winProbability(score: MatchScore): { chasing: number; defending: number } | null {
  if (score.current !== 2 || score.target === null || score.innings.length < 2) return null;
  const [first, chase] = score.innings;
  const maxBalls = score.meta.formatOvers * 6;
  const need = score.target - chase.runs;
  const ballsLeft = maxBalls - chase.legalBalls;
  const wicketsLeft = MAX_WICKETS - chase.wickets;
  let p: number;
  if (need <= 0) p = 1;
  else if (ballsLeft <= 0 || wicketsLeft <= 0) p = 0;
  else {
    const parPerBall = Math.max(7, (first.runs / Math.max(1, first.legalBalls)) * 6) / 6;
    const expected = ballsLeft * parPerBall * WICKET_RESOURCE[wicketsLeft];
    const sd = Math.max(1.5, Math.sqrt(ballsLeft) * 1.7);
    p = normalCdf((expected - need + 0.5) / sd);
  }
  const chasing = Math.round(Math.min(0.99, Math.max(0.01, p)) * 100);
  return need <= 0 ? { chasing: 100, defending: 0 } : ballsLeft <= 0 || wicketsLeft <= 0 ? { chasing: 0, defending: 100 } : { chasing, defending: 100 - chasing };
}

/** First-innings projection at the current run rate (and at +2 an over), to the full quota of overs. */
export function projectedScore(score: MatchScore): { atCurrent: number; atPlus2: number; rate: number } | null {
  if (score.current !== 1 || score.status !== 'live') return null;
  const inn = score.innings[0];
  if (!inn || inn.legalBalls < 6 || inn.complete) return null;
  const ballsLeft = score.meta.formatOvers * 6 - inn.legalBalls;
  const rate = (inn.runs / inn.legalBalls) * 6;
  return {
    rate,
    atCurrent: Math.round(inn.runs + (rate * ballsLeft) / 6),
    atPlus2: Math.round(inn.runs + ((rate + 2) * ballsLeft) / 6),
  };
}
