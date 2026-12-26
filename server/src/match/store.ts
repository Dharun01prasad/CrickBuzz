import type { Ball, CycleMeta, ScoreSnapshot } from '@krik/shared';
import type { Db } from '../db/pool.js';

interface BallRow {
  match_id: string;
  seq: number;
  cycle: number;
  innings: number;
  over: number;
  ball_in_over: number;
  legal: boolean;
  batter: string;
  non_striker: string;
  bowler: string;
  runs_bat: number;
  extra_type: Ball['extraType'];
  extra_runs: number;
  wicket_kind: Ball['wicketKind'];
  player_out: string | null;
  fielder: string | null;
  total_runs: number;
  score: ScoreSnapshot;
  commentary: string | null;
  commentary_ai: boolean;
  created_at: Date;
}

const COLS =
  'match_id, seq, cycle, innings, over, ball_in_over, legal, batter, non_striker, bowler, runs_bat, extra_type, extra_runs, wicket_kind, player_out, fielder, total_runs, score, commentary, commentary_ai, created_at';

export function rowToBall(r: BallRow): Ball {
  return {
    seq: r.seq,
    matchId: r.match_id,
    cycle: r.cycle,
    innings: r.innings,
    over: r.over,
    ballInOver: r.ball_in_over,
    legal: r.legal,
    batter: r.batter,
    nonStriker: r.non_striker,
    bowler: r.bowler,
    runsBat: r.runs_bat,
    extraType: r.extra_type,
    extraRuns: r.extra_runs,
    wicketKind: r.wicket_kind,
    playerOut: r.player_out,
    fielder: r.fielder,
    totalRuns: r.total_runs,
    score: r.score,
    commentary: r.commentary,
    commentaryAi: r.commentary_ai,
    ts: r.created_at.getTime(),
  };
}

export interface MatchRow {
  id: string;
  title: string;
  current_cycle: number;
}

export class MatchStore {
  constructor(private db: Db) {}

  async ensureMatch(id: string, title: string): Promise<void> {
    await this.db.query('INSERT INTO matches(id, title) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING', [id, title]);
  }

  async listMatches(): Promise<MatchRow[]> {
    return (await this.db.query<MatchRow>('SELECT id, title, current_cycle FROM matches ORDER BY created_at')).rows;
  }

  async getMatch(id: string): Promise<MatchRow | null> {
    return (await this.db.query<MatchRow>('SELECT id, title, current_cycle FROM matches WHERE id = $1', [id])).rows[0] ?? null;
  }

  async createCycle(meta: CycleMeta): Promise<void> {
    const c = await this.db.connect();
    try {
      await c.query('BEGIN');
      await c.query('INSERT INTO match_cycles(match_id, cycle, meta) VALUES ($1, $2, $3)', [meta.matchId, meta.cycle, meta]);
      await c.query('UPDATE matches SET current_cycle = $2 WHERE id = $1', [meta.matchId, meta.cycle]);
      await c.query('COMMIT');
    } catch (e) {
      await c.query('ROLLBACK');
      throw e;
    } finally {
      c.release();
    }
  }

  async getCycle(matchId: string, cycle: number): Promise<CycleMeta | null> {
    const r = await this.db.query<{ meta: CycleMeta }>('SELECT meta FROM match_cycles WHERE match_id = $1 AND cycle = $2', [matchId, cycle]);
    return r.rows[0]?.meta ?? null;
  }

  async completeCycle(matchId: string, cycle: number, result: string | null): Promise<void> {
    await this.db.query(`UPDATE match_cycles SET status = 'complete', result = $3 WHERE match_id = $1 AND cycle = $2`, [matchId, cycle, result]);
  }

  async insertBall(b: Ball): Promise<Ball> {
    const r = await this.db.query<{ created_at: Date }>(
      `INSERT INTO balls(match_id, seq, cycle, innings, over, ball_in_over, legal, batter, non_striker, bowler,
         runs_bat, extra_type, extra_runs, wicket_kind, player_out, fielder, total_runs, score, commentary)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19) RETURNING created_at`,
      [
        b.matchId, b.seq, b.cycle, b.innings, b.over, b.ballInOver, b.legal, b.batter, b.nonStriker, b.bowler,
        b.runsBat, b.extraType, b.extraRuns, b.wicketKind, b.playerOut, b.fielder, b.totalRuns, b.score, b.commentary,
      ],
    );
    return { ...b, ts: r.rows[0].created_at.getTime() };
  }

  async ballsSince(matchId: string, since: number, limit: number): Promise<Ball[]> {
    const r = await this.db.query<BallRow>(`SELECT ${COLS} FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq LIMIT $3`, [matchId, since, limit]);
    return r.rows.map(rowToBall);
  }

  async ballsForCycle(matchId: string, cycle: number): Promise<Ball[]> {
    const r = await this.db.query<BallRow>(`SELECT ${COLS} FROM balls WHERE match_id = $1 AND cycle = $2 ORDER BY seq`, [matchId, cycle]);
    return r.rows.map(rowToBall);
  }

  async recentBalls(matchId: string, limit: number): Promise<Ball[]> {
    const r = await this.db.query<BallRow>(`SELECT ${COLS} FROM balls WHERE match_id = $1 ORDER BY seq DESC LIMIT $2`, [matchId, limit]);
    return r.rows.map(rowToBall).reverse();
  }

  async lastSeq(matchId: string): Promise<number> {
    const r = await this.db.query<{ m: number | null }>('SELECT MAX(seq) AS m FROM balls WHERE match_id = $1', [matchId]);
    return r.rows[0].m ?? 0;
  }

  async setCommentary(matchId: string, seq: number, text: string, ai = false): Promise<void> {
    await this.db.query('UPDATE balls SET commentary = $3, commentary_ai = $4 WHERE match_id = $1 AND seq = $2', [matchId, seq, text, ai]);
  }
}
