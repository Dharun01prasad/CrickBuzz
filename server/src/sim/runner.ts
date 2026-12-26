import type { Ball, MatchScore } from '@krik/shared';
import type { LiveMatch } from '../match/live.js';
import type { MatchStore } from '../match/store.js';
import type { Bus } from '../realtime/bus.js';
import { buildBall, generateDelivery, newCycleMeta, normaliseForced, type Rng } from './engine.js';

export interface BallEvent {
  ball: Ball;
  before: MatchScore;
  after: MatchScore;
  /** The over this ball completed (6th legal ball, or the innings ended mid-over). */
  overCompleted: { innings: number; over: number } | null;
  inningsCompleted: number | null;
  matchCompleted: boolean;
}

export type BallListener = (e: BallEvent) => Promise<void> | void;

export interface RunnerOptions {
  intervalMs: number;
  formatOvers: number;
  rng: Rng;
  /** Longest an admin pause lasts before auto-resume (0 = until resumed). */
  maxPauseMs?: number;
  log: { info: (...a: unknown[]) => void; error: (...a: unknown[]) => void };
}

/**
 * Drives one match: a ball every `intervalMs`, forever. Runs only on the leader instance.
 * Every tick is serialised through `chain`, so admin steps and timer ticks never interleave.
 */
export class SimRunner {
  private timer: NodeJS.Timeout | null = null;
  private resumeTimer: NodeJS.Timeout | null = null;
  private chain: Promise<unknown> = Promise.resolve();
  private listeners: BallListener[] = [];
  private cycleEndListeners: Array<(cycle: number) => Promise<void> | void> = [];
  running = false;
  intervalMs: number;

  constructor(
    private match: LiveMatch,
    private store: MatchStore,
    private bus: Bus,
    private opts: RunnerOptions,
  ) {
    this.intervalMs = opts.intervalMs;
  }

  onBall(l: BallListener) {
    this.listeners.push(l);
  }

  /** Called when a cycle ends (finished or reset), before the next one starts. */
  onCycleEnd(l: (cycle: number) => Promise<void> | void) {
    this.cycleEndListeners.push(l);
  }

  /** Make sure the match has a cycle to play. */
  async init() {
    if (!(await this.match.load())) await this.newCycle();
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.schedule();
    void this.announce();
  }

  stop() {
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
    if (this.resumeTimer) clearTimeout(this.resumeTimer);
    this.timer = null;
    this.resumeTimer = null;
  }

  /**
   * Admin pause. The demo match must stay live (a ball at least every 3 s), so a pause only lasts
   * `maxPauseMs` before the match resumes by itself; 0 means pause until resumed (used by tests).
   */
  pause(): number | null {
    this.stop();
    const max = this.opts.maxPauseMs ?? 0;
    let resumesAt: number | null = null;
    if (max > 0) {
      resumesAt = Date.now() + max;
      this.resumeTimer = setTimeout(() => this.start(), max);
      this.resumeTimer.unref?.();
    }
    void this.announce();
    return resumesAt;
  }

  setSpeed(ms: number) {
    this.intervalMs = Math.min(3000, Math.max(200, Math.floor(ms)));
    if (this.running) this.schedule();
    void this.announce();
  }

  private announce() {
    return this.bus.publish(this.match.id, { type: 'sim', matchId: this.match.id, running: this.running, intervalMs: this.intervalMs }).catch(() => {});
  }

  private schedule() {
    if (this.timer) clearTimeout(this.timer);
    if (!this.running) return;
    this.timer = setTimeout(() => {
      void this.step().finally(() => this.schedule());
    }, this.intervalMs);
  }

  /** Bowl one ball now (optionally a forced delivery). Resolves with the stored ball. */
  step(forced?: Record<string, unknown>): Promise<Ball | null> {
    const run = this.chain.then(() => this.tick(forced));
    this.chain = run.catch(() => null);
    return run;
  }

  /** Abandon the current cycle and start a fresh match. */
  reset(): Promise<void> {
    const run = this.chain.then(async () => {
      const old = this.match.meta.cycle;
      await this.store.completeCycle(this.match.id, old, 'Abandoned (reset by admin)');
      for (const l of this.cycleEndListeners) await Promise.resolve(l(old)).catch(() => {});
      await this.newCycle();
    });
    this.chain = run.catch(() => null);
    return run;
  }

  private async newCycle() {
    const cycle = (this.match.ready ? this.match.meta.cycle : 0) + 1;
    const meta = newCycleMeta(this.match.id, cycle, this.opts.formatOvers, this.opts.rng);
    await this.store.createCycle(meta);
    this.match.startCycle(meta);
    await this.bus.publish(this.match.id, { type: 'cycle', matchId: this.match.id, meta });
    this.opts.log.info({ matchId: this.match.id, cycle, teams: meta.teams.map((t) => t.short) }, 'new match cycle');
  }

  private async tick(forced?: Record<string, unknown>): Promise<Ball | null> {
    try {
      if (this.match.score.status === 'complete') {
        const old = this.match.meta.cycle;
        await this.store.completeCycle(this.match.id, old, this.match.score.result);
        for (const l of this.cycleEndListeners) await Promise.resolve(l(old)).catch(() => {});
        await this.newCycle();
      }
      const before = this.match.score;
      const delivery = forced ? normaliseForced(before, forced) : generateDelivery(before, this.opts.rng);
      const { ball: draft, next } = buildBall(before, delivery, this.match.lastSeq + 1);
      const ball = await this.store.insertBall(draft);
      this.match.adopt(next, ball);
      await this.bus.publish(this.match.id, { type: 'ball', ...ball });

      const innBefore = before.current;
      const inningsCompleted = next.innings[innBefore - 1].complete ? innBefore : null;
      const overCompleted =
        (ball.legal && ball.ballInOver === 6) || inningsCompleted !== null ? { innings: ball.innings, over: ball.over } : null;
      const event: BallEvent = {
        ball,
        before,
        after: next,
        overCompleted,
        inningsCompleted,
        matchCompleted: next.status === 'complete',
      };
      for (const l of this.listeners) {
        Promise.resolve()
          .then(() => l(event))
          .catch((e) => this.opts.log.error({ err: (e as Error).message }, 'ball listener failed'));
      }
      return ball;
    } catch (e) {
      this.opts.log.error({ err: (e as Error).message }, 'simulator tick failed');
      // Our in-memory view may be out of step with the DB (e.g. a seq clash after failover): reload.
      await this.match.load().catch(() => {});
      throw e;
    }
  }
}
