import type { InningsSummary } from '@krik/shared';
import type { Db } from '../db/pool.js';
import type { Bus } from '../realtime/bus.js';
import type { LiveMatch } from '../match/live.js';
import type { MatchStore } from '../match/store.js';
import { buildScore, type MatchScore } from '@krik/shared';
import type { Llm } from './llm.js';
import { summariseInnings } from './summary.js';

type Row = { cycle?: number; innings: number; summary: string; highlights: string[]; source: string | null; created_at: Date };
const toSummary = (matchId: string, cycle: number, x: Row): InningsSummary => ({
  matchId,
  cycle: x.cycle ?? cycle,
  innings: x.innings,
  summary: x.summary,
  highlights: x.highlights,
  ts: x.created_at.getTime(),
  source: x.source === 'llm' ? 'llm' : 'template',
});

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
    const r = await this.db.query<Row>(
      'SELECT innings, summary, highlights, source, created_at FROM innings_summaries WHERE match_id = $1 AND cycle = $2 ORDER BY innings',
      [matchId, cycle],
    );
    return r.rows.map((x) => toSummary(matchId, cycle, x));
  }

  /** The most recent summaries across cycles (so a fresh loop still shows the last match's story). */
  async latest(matchId: string, limit = 2): Promise<InningsSummary[]> {
    const r = await this.db.query<Row>(
      'SELECT cycle, innings, summary, highlights, source, created_at FROM innings_summaries WHERE match_id = $1 ORDER BY cycle DESC, innings DESC LIMIT $2',
      [matchId, limit],
    );
    return r.rows.map((x) => toSummary(matchId, 0, x));
  }
}

/**
 * Innings that ended while nobody was watching got the data-only summary (to save LLM quota).
 * When someone opens the match, upgrade the current match's summaries to AI ones, once, in the
 * background, and broadcast the replacement.
 */
export class SummaryUpgrader {
  private tried = new Map<string, number>();

  constructor(
    private llm: Llm,
    private bus: Bus,
    private summaries: Summaries,
    private store: MatchStore,
    private log: { warn: (o: object, msg: string) => void },
  ) {}

  /** Score for a cycle: the live one for the current match, rebuilt from stored balls otherwise. */
  private async scoreFor(m: LiveMatch, cycle: number): Promise<MatchScore | null> {
    if (cycle === m.meta.cycle) return m.score;
    const meta = await this.store.getCycle(m.id, cycle);
    return meta ? buildScore(meta, await this.store.ballsForCycle(m.id, cycle)) : null;
  }

  maybeUpgrade(m: LiveMatch, list: InningsSummary[]): void {
    for (const s of list) {
      if (s.source === 'llm' || s.cycle < m.meta.cycle - 1) continue;
      const key = `${s.matchId}:${s.cycle}:${s.innings}`;
      const last = this.tried.get(key);
      if (last && Date.now() - last < 5 * 60_000) continue;
      if (!this.llm.available('summary')) return;
      this.tried.set(key, Date.now());
      if (this.tried.size > 200) this.tried.delete(this.tried.keys().next().value!);
      void (async () => {
        const score = await this.scoreFor(m, s.cycle);
        if (!score) return;
        const out = await summariseInnings(score, s.innings, this.llm);
        if (out.source !== 'llm') return;
        const next: InningsSummary = { ...s, summary: out.summary, highlights: out.highlights, source: 'llm' };
        await this.summaries.save(next, 'llm');
        await this.bus.publish(m.id, { type: 'innings_summary', ...next });
      })().catch((e) => this.log.warn({ err: (e as Error).message }, 'summary upgrade failed'));
    }
  }
}
