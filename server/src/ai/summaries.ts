import type { InningsSummary } from '@krik/shared';
import type { Db } from '../db/pool.js';

export class Summaries {
  constructor(private db: Db) {}

  async save(s: InningsSummary, source: string): Promise<void> {
    await this.db.query(
      `INSERT INTO innings_summaries(match_id, cycle, innings, summary, highlights, source) VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (match_id, cycle, innings) DO UPDATE SET summary = EXCLUDED.summary, highlights = EXCLUDED.highlights, source = EXCLUDED.source`,
      [s.matchId, s.cycle, s.innings, s.summary, JSON.stringify(s.highlights), source],
    );
  }

  async list(matchId: string, cycle: number): Promise<InningsSummary[]> {
    const r = await this.db.query<{ innings: number; summary: string; highlights: string[]; created_at: Date }>(
      'SELECT innings, summary, highlights, created_at FROM innings_summaries WHERE match_id = $1 AND cycle = $2 ORDER BY innings',
      [matchId, cycle],
    );
    return r.rows.map((x) => ({ matchId, cycle, innings: x.innings, summary: x.summary, highlights: x.highlights, ts: x.created_at.getTime() }));
  }

  /** The most recent summaries across cycles (so a fresh loop still shows the last match's story). */
  async latest(matchId: string, limit = 2): Promise<InningsSummary[]> {
    const r = await this.db.query<{ cycle: number; innings: number; summary: string; highlights: string[]; created_at: Date }>(
      'SELECT cycle, innings, summary, highlights, created_at FROM innings_summaries WHERE match_id = $1 ORDER BY cycle DESC, innings DESC LIMIT $2',
      [matchId, limit],
    );
    return r.rows.map((x) => ({ matchId, cycle: x.cycle, innings: x.innings, summary: x.summary, highlights: x.highlights, ts: x.created_at.getTime() }));
  }
}
