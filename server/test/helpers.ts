import pg from 'pg';
import WebSocket from 'ws';
import { buildApp, type App } from '../src/app.js';
import { loadConfig } from '../src/config.js';

export const TEST_DB_URL = process.env.TEST_DATABASE_URL ?? 'postgres://krik:krik@localhost:5433/krik_test';
export const ADMIN = { email: 'admin@test.dev', password: 'admin-pass-123' };

export async function resetDb() {
  const c = new pg.Client({ connectionString: TEST_DB_URL });
  await c.connect();
  await c.query(`DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM pg_tables WHERE tablename = 'matches') THEN
      TRUNCATE users, matches, match_cycles, balls, predictions, chat_messages, moderation_log, innings_summaries, push_subscriptions CASCADE;
    END IF; END $$;`);
  await c.end();
}

export async function startTestApp(overrides: Record<string, string> = {}): Promise<App & { url: string }> {
  await resetDb();
  const config = loadConfig({
    NODE_ENV: 'test',
    DATABASE_URL: TEST_DB_URL,
    PORT: '0',
    HOST: '127.0.0.1',
    LOG_LEVEL: 'warn',
    SIM_AUTOSTART: 'false',
    SIM_SEED: 'test-seed',
    LLM_DISABLED: 'true',
    FORMAT_OVERS: '2',
    ADMIN_EMAIL: ADMIN.email,
    ADMIN_PASSWORD: ADMIN.password,
    JWT_SECRET: 'test-secret-test-secret',
    ...overrides,
  });
  const app = await buildApp(config);
  const url = await app.start();
  return { ...app, url };
}

export async function signup(app: App, email = `fan${Math.random().toString(36).slice(2, 8)}@test.dev`, name = 'Test Fan') {
  const r = await app.app.inject({ method: 'POST', url: '/api/auth/signup', payload: { email, password: 'password123', name } });
  if (r.statusCode !== 201) throw new Error(`signup failed: ${r.body}`);
  return r.json() as { token: string; user: { id: string; role: string; name: string } };
}

export async function adminToken(app: App) {
  const r = await app.app.inject({ method: 'POST', url: '/api/auth/login', payload: ADMIN });
  return (r.json() as { token: string }).token;
}

export const bearer = (t: string) => ({ authorization: `Bearer ${t}` });

/** Bowl `n` balls through the admin endpoint, optionally forcing each delivery. */
export async function bowl(app: App, token: string, n = 1, ball?: Record<string, unknown>) {
  const balls = [];
  for (let i = 0; i < n; i++) {
    const r = await app.app.inject({ method: 'POST', url: '/api/matches/demo/simulate', headers: bearer(token), payload: { action: 'step', ...(ball ? { ball } : {}) } });
    if (r.statusCode !== 200) throw new Error(`simulate failed: ${r.statusCode} ${r.body}`);
    balls.push(r.json().ball);
  }
  return balls;
}

export interface WsProbe {
  ws: WebSocket;
  messages: any[];
  balls: () => any[];
  waitFor: (pred: (msgs: any[]) => boolean, ms?: number) => Promise<void>;
  close: () => void;
}

export function connectWs(baseUrl: string, query: string): Promise<WsProbe> {
  const ws = new WebSocket(`${baseUrl.replace('http', 'ws')}/ws?${query}`);
  const messages: any[] = [];
  ws.on('message', (d) => messages.push(JSON.parse(d.toString())));
  const probe: WsProbe = {
    ws,
    messages,
    balls: () => messages.filter((m) => m.type === 'ball'),
    waitFor: (pred, ms = 5000) =>
      new Promise((resolve, reject) => {
        const start = Date.now();
        const t = setInterval(() => {
          if (pred(messages)) {
            clearInterval(t);
            resolve();
          } else if (Date.now() - start > ms) {
            clearInterval(t);
            reject(new Error(`timeout waiting; got ${messages.map((m) => m.type + (m.seq ? ':' + m.seq : '')).join(',')}`));
          }
        }, 10);
      }),
    close: () => ws.close(),
  };
  return new Promise((resolve, reject) => {
    ws.once('open', () => resolve(probe));
    ws.once('error', reject);
  });
}
