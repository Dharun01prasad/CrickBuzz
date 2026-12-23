import pg from 'pg';

const LOCK_KEY = 7310042;

/**
 * Leader election with a Postgres session-level advisory lock. The instance holding the lock runs
 * the simulator and the AI workers. If its connection dies, Postgres releases the lock and another
 * instance takes over within `retryMs`.
 */
export class Leader {
  isLeader = false;
  private client: pg.Client | null = null;
  private timer: NodeJS.Timeout | null = null;
  private stopped = false;

  constructor(
    private url: string,
    private onChange: (leader: boolean) => void,
    private log: { info: (...a: unknown[]) => void; warn: (...a: unknown[]) => void },
    private retryMs = 3000,
  ) {}

  async start() {
    await this.attempt();
  }

  private async attempt() {
    if (this.stopped) return;
    try {
      if (!this.client) {
        const c = new pg.Client({ connectionString: this.url });
        c.on('error', (e) => this.lost(e.message));
        await c.connect();
        this.client = c;
      }
      const r = await this.client.query<{ ok: boolean }>('SELECT pg_try_advisory_lock($1) AS ok', [LOCK_KEY]);
      if (r.rows[0].ok && !this.isLeader) {
        this.isLeader = true;
        this.log.info('became leader');
        this.onChange(true);
      }
    } catch (e) {
      this.lost((e as Error).message);
    }
    if (!this.isLeader && !this.stopped) {
      this.timer = setTimeout(() => void this.attempt(), this.retryMs);
      this.timer.unref();
    } else if (this.isLeader && !this.stopped) {
      // Cheap liveness probe: if the session dies we find out and step down.
      this.timer = setTimeout(() => void this.probe(), this.retryMs);
      this.timer.unref();
    }
  }

  private async probe() {
    try {
      await this.client!.query('SELECT 1');
      this.timer = setTimeout(() => void this.probe(), this.retryMs);
      this.timer.unref();
    } catch (e) {
      this.lost((e as Error).message);
      void this.attempt();
    }
  }

  private lost(reason: string) {
    const c = this.client;
    this.client = null;
    c?.end().catch(() => {});
    if (this.isLeader) {
      this.isLeader = false;
      this.log.warn({ reason }, 'lost leadership');
      this.onChange(false);
    }
  }

  async stop() {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    if (this.client) {
      await this.client.query('SELECT pg_advisory_unlock_all()').catch(() => {});
      await this.client.end().catch(() => {});
    }
    this.client = null;
    this.isLeader = false;
  }
}
