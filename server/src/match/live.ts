import { applyBall, buildScore, createScore, type Ball, type CycleMeta, type MatchScore, type ServerMessage } from '@krik/shared';
import type { MatchStore } from './store.js';

/**
 * The in-memory view of one match, kept on every instance. Rebuilt from Postgres at boot and kept
 * current from the bus. The leader also updates it directly after inserting each ball.
 */
export class LiveMatch {
  score!: MatchScore;
  lastSeq = 0;
  private resyncing: Promise<void> | null = null;

  constructor(
    public readonly id: string,
    public title: string,
    private store: MatchStore,
  ) {}

  get meta(): CycleMeta {
    return this.score.meta;
  }

  get ready(): boolean {
    return !!this.score;
  }

  /** Load the current cycle from the database. Returns false when the match has no cycle yet. */
  async load(): Promise<boolean> {
    const m = await this.store.getMatch(this.id);
    if (!m || m.current_cycle === 0) return false;
    const meta = await this.store.getCycle(this.id, m.current_cycle);
    if (!meta) return false;
    const balls = await this.store.ballsForCycle(this.id, meta.cycle);
    this.score = buildScore(meta, balls);
    this.lastSeq = Math.max(await this.store.lastSeq(this.id), this.score.lastSeq);
    this.score.lastSeq = this.lastSeq;
    return true;
  }

  startCycle(meta: CycleMeta) {
    this.score = createScore(meta);
    this.score.lastSeq = this.lastSeq;
  }

  /** Apply a ball the leader just produced (already in the DB). */
  adopt(next: MatchScore, ball: Ball) {
    this.score = next;
    this.lastSeq = ball.seq;
  }

  /** Keep follower instances in step with what the bus delivers. */
  onMessage(msg: ServerMessage) {
    if (msg.type === 'cycle') {
      if (!this.score || msg.meta.cycle > this.score.meta.cycle) this.startCycle(msg.meta);
      return;
    }
    if (msg.type !== 'ball') return;
    if (msg.seq <= this.lastSeq) return; // already applied (the leader's own echo)
    if (!this.score || msg.seq !== this.lastSeq + 1 || msg.cycle !== this.score.meta.cycle) {
      void this.resync();
      return;
    }
    try {
      const { type: _t, ...ball } = msg;
      applyBall(this.score, ball);
      this.lastSeq = msg.seq;
    } catch {
      void this.resync();
    }
  }

  resync(): Promise<void> {
    if (!this.resyncing) {
      this.resyncing = this.load()
        .then(() => undefined)
        .catch(() => undefined)
        .finally(() => (this.resyncing = null));
    }
    return this.resyncing;
  }
}
