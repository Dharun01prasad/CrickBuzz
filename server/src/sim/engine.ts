import {
  TEAM_POOL,
  VENUES,
  applyBall,
  bowlersOf,
  cloneScore,
  currentInnings,
  isLegal,
  keeperOf,
  nextBallPosition,
  snapshot,
  type Ball,
  type CycleMeta,
  type Delivery,
  type ExtraType,
  type MatchScore,
  type WicketKind,
} from '@krik/shared';

export type Rng = () => number;

/** Small, fast, seedable PRNG (mulberry32). */
export function seededRng(seed: string | number): Rng {
  let h = typeof seed === 'number' ? seed >>> 0 : [...seed].reduce((a, c) => Math.imul(a ^ c.charCodeAt(0), 2654435761) >>> 0, 1779033703);
  return () => {
    h = (h + 0x6d2b79f5) >>> 0;
    let t = h;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(rng: Rng, items: readonly T[]): T {
  return items[Math.floor(rng() * items.length)];
}

function weighted<T extends string>(rng: Rng, table: Record<T, number>): T {
  const entries = Object.entries(table) as Array<[T, number]>;
  const total = entries.reduce((a, [, w]) => a + w, 0);
  let r = rng() * total;
  for (const [k, w] of entries) {
    r -= w;
    if (r <= 0) return k;
  }
  return entries[entries.length - 1][0];
}

export function newCycleMeta(matchId: string, cycle: number, formatOvers: number, rng: Rng, now = Date.now()): CycleMeta {
  // Rotate fixtures so consecutive loops show different sides.
  const a = (cycle * 2) % TEAM_POOL.length;
  let b = (a + 1 + Math.floor(rng() * (TEAM_POOL.length - 1))) % TEAM_POOL.length;
  if (b === a) b = (a + 1) % TEAM_POOL.length;
  const tossWinner = (rng() < 0.5 ? 0 : 1) as 0 | 1;
  const tossDecision = rng() < 0.6 ? 'bowl' : 'bat';
  const battingFirst = (tossDecision === 'bat' ? tossWinner : 1 - tossWinner) as 0 | 1;
  return {
    matchId,
    cycle,
    formatOvers,
    teams: [TEAM_POOL[a], TEAM_POOL[b]],
    battingFirst,
    tossWinner,
    tossDecision,
    venue: VENUES[a % VENUES.length],
    startedAt: now,
  };
}

type Outcome = '0' | '1' | '2' | '3' | '4' | '6' | 'W' | 'wd' | 'nb' | 'b' | 'lb';

/** Outcome weights, nudged by match phase so overs land in all three prediction buckets. */
function outcomeTable(score: MatchScore): Record<Outcome, number> {
  const inn = currentInnings(score);
  const overs = score.meta.formatOvers;
  const over = Math.floor(inn.legalBalls / 6);
  const powerplay = over < Math.max(1, Math.round(overs * 0.3));
  const death = over >= overs - Math.max(1, Math.round(overs * 0.2));
  const t: Record<Outcome, number> = { '0': 34, '1': 33, '2': 8, '3': 1, '4': 11, '6': 4.5, W: 4.3, wd: 3.2, nb: 0.9, b: 0.4, lb: 1 };
  if (powerplay) {
    t['4'] += 4;
    t['1'] -= 3;
  }
  if (death) {
    t['6'] += 4;
    t['4'] += 2;
    t.W += 2;
    t['0'] -= 6;
  }
  // A chase that is slipping away makes the batters swing harder.
  if (inn.number === 2 && score.target !== null) {
    const left = overs * 6 - inn.legalBalls;
    const need = score.target - inn.runs;
    const rrr = left > 0 ? (need * 6) / left : 0;
    if (rrr > 11) {
      t['6'] += 3;
      t['4'] += 2;
      t.W += 2;
      t['0'] -= 4;
    } else if (rrr < 6) {
      t['1'] += 6;
      t['6'] -= 2;
    }
  }
  return t;
}

const WICKET_KINDS: Record<WicketKind, number> = { caught: 55, bowled: 19, lbw: 13, runout: 8, stumped: 5 };

export interface Position {
  innings: number;
  over: number;
  ballInOver: number;
  batter: string;
  nonStriker: string;
  bowler: string;
}

/** Who is where for the next delivery. */
export function position(score: MatchScore): Position {
  const inn = currentInnings(score);
  const pos = nextBallPosition(score);
  const bowlers = bowlersOf(score.meta.teams[inn.bowlingTeam]);
  return {
    ...pos,
    batter: inn.striker!,
    nonStriker: inn.nonStriker!,
    bowler: bowlers[pos.over % bowlers.length],
  };
}

/** Generate what happens on the next ball. Pure given the rng. */
export function generateDelivery(score: MatchScore, rng: Rng): Delivery {
  const inn = currentInnings(score);
  const pos = position(score);
  const fieldingTeam = score.meta.teams[inn.bowlingTeam];
  const o = weighted(rng, outcomeTable(score));
  const d: Delivery = { runsBat: 0, extraType: null, extraRuns: 0, wicketKind: null, playerOut: null, fielder: null };
  switch (o) {
    case 'W': {
      const kind = weighted(rng, WICKET_KINDS);
      d.wicketKind = kind;
      d.playerOut = kind === 'runout' && rng() < 0.3 ? pos.nonStriker : pos.batter;
      if (kind === 'caught') {
        d.fielder = rng() < 0.08 ? pos.bowler : rng() < 0.2 ? keeperOf(fieldingTeam) : pick(rng, fieldingTeam.players.filter((p) => p.name !== pos.bowler)).name;
      } else if (kind === 'stumped') {
        d.fielder = keeperOf(fieldingTeam);
      } else if (kind === 'runout') {
        d.fielder = pick(rng, fieldingTeam.players).name;
      }
      break;
    }
    case 'wd':
      d.extraType = 'wide';
      d.extraRuns = rng() < 0.1 ? 5 : 1;
      break;
    case 'nb':
      d.extraType = 'noball';
      d.extraRuns = 1;
      d.runsBat = Number(pick(rng, ['0', '0', '1', '1', '2', '4', '6']));
      break;
    case 'b':
    case 'lb':
      d.extraType = (o === 'b' ? 'bye' : 'legbye') as ExtraType;
      d.extraRuns = rng() < 0.75 ? 1 : 4;
      break;
    default:
      d.runsBat = Number(o);
  }
  return d;
}

/** Normalise a delivery forced by an admin (e.g. {wicketKind:"bowled"}), filling sensible defaults. */
export function normaliseForced(score: MatchScore, raw: Record<string, unknown>): Delivery {
  const pos = position(score);
  const inn = currentInnings(score);
  const fieldingTeam = score.meta.teams[inn.bowlingTeam];
  const extraType = (['wide', 'noball', 'bye', 'legbye'] as const).find((x) => x === raw.extraType) ?? null;
  const wicketKind = (['bowled', 'caught', 'lbw', 'runout', 'stumped'] as const).find((x) => x === raw.wicketKind) ?? null;
  const runsBat = extraType === 'wide' || extraType === 'bye' || extraType === 'legbye' || wicketKind ? 0 : clampInt(raw.runsBat, 0, 6);
  let extraRuns = 0;
  if (extraType === 'wide' || extraType === 'noball') extraRuns = Math.max(1, clampInt(raw.extraRuns ?? 1, 1, 5));
  if (extraType === 'bye' || extraType === 'legbye') extraRuns = Math.max(1, clampInt(raw.extraRuns ?? 1, 1, 4));
  const d: Delivery = { runsBat, extraType, extraRuns, wicketKind: null, playerOut: null, fielder: null };
  if (wicketKind && !extraType) {
    d.wicketKind = wicketKind;
    d.playerOut = pos.batter;
    d.fielder =
      wicketKind === 'caught' || wicketKind === 'runout'
        ? fieldingTeam.players[1].name
        : wicketKind === 'stumped'
          ? keeperOf(fieldingTeam)
          : null;
  }
  return d;
}

function clampInt(v: unknown, min: number, max: number): number {
  const n = Math.floor(Number(v));
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, n));
}

/** Turn a delivery into a full Ball plus the score after it. Does not mutate `score`. */
export function buildBall(score: MatchScore, d: Delivery, seq: number, now = Date.now()): { ball: Ball; next: MatchScore } {
  const pos = position(score);
  const ball: Ball = {
    seq,
    matchId: score.meta.matchId,
    cycle: score.meta.cycle,
    innings: pos.innings,
    over: pos.over,
    ballInOver: pos.ballInOver,
    legal: isLegal(d),
    batter: pos.batter,
    nonStriker: pos.nonStriker,
    bowler: pos.bowler,
    ...d,
    totalRuns: d.runsBat + d.extraRuns,
    score: null as unknown as Ball['score'],
    commentary: null,
    ts: now,
  };
  const next = cloneScore(score);
  applyBall(next, ball);
  ball.score = snapshot(next);
  return { ball, next };
}
