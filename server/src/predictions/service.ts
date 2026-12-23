import { BUCKETS, bucketFor, isOverOpen, predictionPoints, type Bucket, type LeaderboardEntry } from '@krik/shared';
import type { Db } from '../db/pool.js';
import { conflict } from '../lib/errors.js';
import type { LiveMatch } from '../match/live.js';

export interface PredictionRow {
  id: string;
  matchId: string;
  cycle: number;
  innings: number;
  over: number;
  bucket: Bucket;
  points: number | null;
  actualRuns: number | null;
  createdAt: number;
}

interface Row {
  id: string;
  match_id: string;
  cycle: number;
  innings: number;
  over: number;
  bucket: Bucket;
  points: number | null;
  actual_runs: number | null;
  created_at: Date;
}

const toPrediction = (r: Row): PredictionRow => ({
  id: r.id,
  matchId: r.match_id,
  cycle: r.cycle,
  innings: r.innings,
  over: r.over,
  bucket: r.bucket,
  points: r.points,
  actualRuns: r.actual_runs,
  createdAt: r.created_at.getTime(),
});

export class Predictions {
  constructor(private db: Db) {}

  /**
   * One prediction per fan per over, only before the over's first delivery.
   * Two guards: the in-memory match state (fast, friendly error) and the INSERT itself, which only
   * succeeds if no ball of that over exists yet and no prediction by this fan exists (unique key).
   */
  async create(match: LiveMatch, userId: string, innings: number, over: number, bucket: Bucket): Promise<PredictionRow> {
    const cycle = match.meta.cycle;
    if (!isOverOpen(match.score, { innings, over })) {
      throw conflict('OVER_LOCKED', 'Predictions for that over are closed: it has started, finished or is outside the match', {
        openFor: null,
      });
    }
    const r = await this.db.query<Row>(
      `INSERT INTO predictions(match_id, user_id, cycle, innings, over, bucket)
       SELECT $1, $2, $3, $4, $5, $6
       WHERE NOT EXISTS (
         SELECT 1 FROM balls WHERE match_id = $1 AND cycle = $3 AND (innings > $4 OR (innings = $4 AND over >= $5))
       )
       ON CONFLICT (match_id, user_id, cycle, innings, over) DO NOTHING
       RETURNING *`,
      [match.id, userId, cycle, innings, over, bucket],
    );
    if (r.rows[0]) return toPrediction(r.rows[0]);
    const dup = await this.db.query(
      'SELECT 1 FROM predictions WHERE match_id = $1 AND user_id = $2 AND cycle = $3 AND innings = $4 AND over = $5',
      [match.id, userId, cycle, innings, over],
    );
    if (dup.rowCount) throw conflict('ALREADY_PREDICTED', 'You have already predicted this over');
    throw conflict('OVER_LOCKED', 'Predictions for that over are closed: it has already started');
  }

  async mine(matchId: string, userId: string, cycle: number): Promise<PredictionRow[]> {
    const r = await this.db.query<Row>(
      'SELECT * FROM predictions WHERE match_id = $1 AND user_id = $2 AND cycle = $3 ORDER BY innings, over',
      [matchId, userId, cycle],
    );
    return r.rows.map(toPrediction);
  }

  /**
   * Score every prediction for a finished over. A prediction only counts if it was made before the
   * over's first ball was stored (guards the millisecond race between the lock check and the insert).
   */
  async scoreOver(matchId: string, cycle: number, innings: number, over: number): Promise<{ runs: number; bucket: Bucket; scored: number }> {
    const agg = await this.db.query<{ runs: number | null; first: Date | null }>(
      `SELECT SUM(total_runs)::int AS runs, MIN(created_at) AS first FROM balls WHERE match_id = $1 AND cycle = $2 AND innings = $3 AND over = $4`,
      [matchId, cycle, innings, over],
    );
    const runs = agg.rows[0].runs ?? 0;
    const first = agg.rows[0].first ?? new Date();
    const pts = Object.fromEntries(BUCKETS.map((b) => [b, predictionPoints(b, runs)])) as Record<Bucket, number>;
    const u = await this.db.query(
      `UPDATE predictions SET actual_runs = $5,
         points = CASE WHEN created_at < $6 THEN (CASE bucket WHEN '0-5' THEN $7::int WHEN '6-10' THEN $8::int ELSE $9::int END) ELSE 0 END
       WHERE match_id = $1 AND cycle = $2 AND innings = $3 AND over = $4 AND points IS NULL`,
      [matchId, cycle, innings, over, runs, first, pts['0-5'], pts['6-10'], pts['11+']],
    );
    return { runs, bucket: bucketFor(runs), scored: u.rowCount ?? 0 };
  }

  /** Overs that will never be bowled (innings ended early, match reset): their predictions score 0. */
  async voidUnplayed(matchId: string, cycle: number, innings: number, afterOver: number): Promise<void> {
    await this.db.query(
      `UPDATE predictions SET points = 0 WHERE match_id = $1 AND cycle = $2 AND points IS NULL AND (innings > $3 OR (innings = $3 AND over > $4))`,
      [matchId, cycle, innings, afterOver],
    );
  }

  async voidCycle(matchId: string, cycle: number): Promise<void> {
    await this.db.query('UPDATE predictions SET points = 0 WHERE match_id = $1 AND cycle = $2 AND points IS NULL', [matchId, cycle]);
  }

  /** All-time standings for a match (across every loop of the demo), or just one cycle. */
  async leaderboard(matchId: string, opts: { cycle?: number; limit?: number } = {}): Promise<LeaderboardEntry[]> {
    const limit = Math.min(100, Math.max(1, opts.limit ?? 20));
    const params: unknown[] = [matchId, limit];
    let cycleClause = '';
    if (opts.cycle !== undefined) {
      params.push(opts.cycle);
      cycleClause = 'AND p.cycle = $3';
    }
    const r = await this.db.query<{ user_id: string; name: string; points: number; predictions: number; exact: number }>(
      `SELECT p.user_id, u.name,
              COALESCE(SUM(p.points), 0)::int AS points,
              COUNT(*)::int AS predictions,
              COUNT(*) FILTER (WHERE p.points = 10)::int AS exact
       FROM predictions p JOIN users u ON u.id = p.user_id
       WHERE p.match_id = $1 ${cycleClause}
       GROUP BY p.user_id, u.name
       ORDER BY points DESC, exact DESC, MIN(p.created_at) ASC
       LIMIT $2`,
      params,
    );
    return r.rows.map((x, i) => ({ rank: i + 1, userId: x.user_id, name: x.name, points: x.points, predictions: x.predictions, exact: x.exact }));
  }

  async rankOf(matchId: string, userId: string): Promise<{ rank: number; points: number } | null> {
    const r = await this.db.query<{ rank: number; points: number }>(
      `WITH t AS (
         SELECT user_id, COALESCE(SUM(points), 0)::int AS points, COUNT(*) FILTER (WHERE points = 10) AS exact, MIN(created_at) AS first
         FROM predictions WHERE match_id = $1 GROUP BY user_id
       ), r AS (
         SELECT user_id, points, ROW_NUMBER() OVER (ORDER BY points DESC, exact DESC, first ASC)::int AS rank FROM t
       )
       SELECT rank, points FROM r WHERE user_id = $2`,
      [matchId, userId],
    );
    return r.rows[0] ?? null;
  }
}
