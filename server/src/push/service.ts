import * as webpush from 'web-push';
import type { Ball } from '@krik/shared';
import type { Config } from '../config.js';
import type { Db } from '../db/pool.js';

interface Keys {
  publicKey: string;
  privateKey: string;
}

export interface PushSubscriptionInput {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

/** Web Push for wickets. VAPID keys come from env, or are generated once and kept in the DB. */
export class Push {
  private keys: Keys | null = null;
  sent = 0;

  constructor(
    private db: Db,
    private cfg: Config,
    private log: { warn: (...a: unknown[]) => void },
  ) {}

  async init() {
    if (this.cfg.VAPID_PUBLIC_KEY && this.cfg.VAPID_PRIVATE_KEY) {
      this.keys = { publicKey: this.cfg.VAPID_PUBLIC_KEY, privateKey: this.cfg.VAPID_PRIVATE_KEY };
    } else {
      const fresh = webpush.generateVAPIDKeys();
      await this.db.query(`INSERT INTO kv(key, value) VALUES ('vapid', $1) ON CONFLICT (key) DO NOTHING`, [JSON.stringify(fresh)]);
      const r = await this.db.query<{ value: Keys }>(`SELECT value FROM kv WHERE key = 'vapid'`);
      this.keys = r.rows[0].value;
    }
    webpush.setVapidDetails(this.cfg.VAPID_SUBJECT, this.keys.publicKey, this.keys.privateKey);
  }

  get publicKey(): string | null {
    return this.keys?.publicKey ?? null;
  }

  async subscribe(sub: PushSubscriptionInput, matchId: string, userId: string | null) {
    await this.db.query(
      `INSERT INTO push_subscriptions(endpoint, user_id, match_id, keys) VALUES ($1, $2, $3, $4)
       ON CONFLICT (endpoint) DO UPDATE SET match_id = EXCLUDED.match_id, keys = EXCLUDED.keys, user_id = COALESCE(EXCLUDED.user_id, push_subscriptions.user_id)`,
      [sub.endpoint, userId, matchId, JSON.stringify(sub.keys)],
    );
  }

  async unsubscribe(endpoint: string) {
    await this.db.query('DELETE FROM push_subscriptions WHERE endpoint = $1', [endpoint]);
  }

  async notifyWicket(ball: Ball, title: string) {
    if (!this.keys) return;
    const r = await this.db.query<{ endpoint: string; keys: { p256dh: string; auth: string } }>(
      'SELECT endpoint, keys FROM push_subscriptions WHERE match_id = $1 LIMIT 5000',
      [ball.matchId],
    );
    const payload = JSON.stringify({
      title,
      body: `${ball.playerOut} is out (${ball.wicketKind}). ${ball.score.battingTeam} ${ball.score.runs}/${ball.score.wickets} (${ball.score.overs} ov)`,
      tag: `wicket-${ball.matchId}`,
      url: `/?match=${ball.matchId}`,
      seq: ball.seq,
    });
    // Small concurrency pool: a slow push service must not pile up requests.
    const subs = r.rows;
    let i = 0;
    const worker = async () => {
      while (i < subs.length) {
        const s = subs[i++];
        try {
          await webpush.sendNotification({ endpoint: s.endpoint, keys: s.keys }, payload, { TTL: 60, urgency: 'high', timeout: 5000 });
          this.sent++;
        } catch (e) {
          const code = (e as { statusCode?: number }).statusCode;
          if (code === 404 || code === 410) await this.unsubscribe(s.endpoint).catch(() => {});
          else this.log.warn({ code }, 'push failed');
        }
      }
    };
    await Promise.all(Array.from({ length: 8 }, worker));
  }
}
