import type { ChatMessage } from '@krik/shared';
import type { Db } from '../db/pool.js';
import { HttpError } from '../lib/errors.js';
import type { Bus } from '../realtime/bus.js';
import type { Moderator } from './moderation.js';
import type { RateLimiter } from './ratelimit.js';

export const CHAT_LIMIT = 5;
export const CHAT_WINDOW_MS = 10_000;

export class Chat {
  constructor(
    private db: Db,
    private bus: Bus,
    private limiter: RateLimiter,
    private moderator: Moderator,
  ) {}

  /** Rate limit → moderation → store → fan out. Blocked messages still count toward the limit. */
  async post(matchId: string, user: { id: string; name: string }, text: string): Promise<ChatMessage> {
    const rl = await this.limiter.hit(`chat:${user.id}`);
    if (!rl.allowed) {
      const secs = Math.max(1, Math.ceil(rl.retryAfterMs / 1000));
      throw new HttpError(
        429,
        'RATE_LIMITED',
        `Slow down: at most ${CHAT_LIMIT} messages every ${CHAT_WINDOW_MS / 1000} seconds. Try again in ${secs}s.`,
        { retryAfterMs: rl.retryAfterMs },
        { 'retry-after': String(secs) },
      );
    }
    const mod = await this.moderator.check(text);
    if (!mod.allowed) {
      await this.db
        .query('INSERT INTO moderation_log(match_id, user_id, text, reason, source) VALUES ($1, $2, $3, $4, $5)', [
          matchId,
          user.id,
          text,
          mod.reason,
          mod.source,
        ])
        .catch(() => {});
      throw new HttpError(422, 'MODERATION_BLOCKED', `Message blocked: ${mod.reason}`, { reason: mod.reason, source: mod.source });
    }
    const r = await this.db.query<{ id: string; created_at: Date }>(
      'INSERT INTO chat_messages(match_id, user_id, text) VALUES ($1, $2, $3) RETURNING id, created_at',
      [matchId, user.id, text],
    );
    const msg: ChatMessage = { id: r.rows[0].id, matchId, user, text, ts: r.rows[0].created_at.getTime() };
    await this.bus.publish(matchId, { type: 'chat', ...msg });
    return msg;
  }

  async recent(matchId: string, limit = 50): Promise<ChatMessage[]> {
    const r = await this.db.query<{ id: string; text: string; created_at: Date; user_id: string; name: string }>(
      `SELECT c.id, c.text, c.created_at, c.user_id, u.name FROM chat_messages c JOIN users u ON u.id = c.user_id
       WHERE c.match_id = $1 ORDER BY c.created_at DESC LIMIT $2`,
      [matchId, Math.min(200, Math.max(1, limit))],
    );
    return r.rows.reverse().map((x) => ({ id: x.id, matchId, user: { id: x.user_id, name: x.name }, text: x.text, ts: x.created_at.getTime() }));
  }
}
