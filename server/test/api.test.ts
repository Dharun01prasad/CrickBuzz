import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { adminToken, bearer, bowl, signup, startTestApp } from './helpers.js';

let t: Awaited<ReturnType<typeof startTestApp>>;
beforeAll(async () => {
  t = await startTestApp();
});
afterAll(async () => {
  await t.stop();
});

describe('health', () => {
  it('GET /api/health → {status:"ok"}', async () => {
    const r = await t.app.inject({ method: 'GET', url: '/api/health' });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ status: 'ok' });
  });
});

describe('auth and roles', () => {
  it('signs up a fan and returns token + user without the password hash', async () => {
    const r = await t.app.inject({ method: 'POST', url: '/api/auth/signup', payload: { email: 'Asha@Test.dev', password: 'password123', name: 'Asha' } });
    expect(r.statusCode).toBe(201);
    const body = r.json();
    expect(body.token).toBeTypeOf('string');
    expect(body.user).toMatchObject({ email: 'asha@test.dev', name: 'Asha', role: 'fan' });
    expect(JSON.stringify(body)).not.toContain('password');
  });

  it('never lets a client choose its role', async () => {
    const r = await t.app.inject({ method: 'POST', url: '/api/auth/signup', payload: { email: 'sneaky@test.dev', password: 'password123', name: 'S', role: 'admin' } });
    expect(r.json().user.role).toBe('fan');
  });

  it('rejects duplicate emails (409) and bad input (400)', async () => {
    const dup = await t.app.inject({ method: 'POST', url: '/api/auth/signup', payload: { email: 'asha@test.dev', password: 'password123', name: 'Asha' } });
    expect(dup.statusCode).toBe(409);
    const bad = await t.app.inject({ method: 'POST', url: '/api/auth/signup', payload: { email: 'nope', password: '1', name: '' } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.code).toBe('BAD_REQUEST');
  });

  it('logs in with the right password only', async () => {
    const ok = await t.app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'asha@test.dev', password: 'password123' } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().user.role).toBe('fan');
    const bad = await t.app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'asha@test.dev', password: 'wrong-password' } });
    expect(bad.statusCode).toBe(401);
    const unknown = await t.app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'ghost@test.dev', password: 'password123' } });
    expect(unknown.statusCode).toBe(401);
  });

  it('GET /api/auth/me needs a valid bearer token', async () => {
    const { token } = await signup(t);
    expect((await t.app.inject({ method: 'GET', url: '/api/auth/me', headers: bearer(token) })).statusCode).toBe(200);
    expect((await t.app.inject({ method: 'GET', url: '/api/auth/me' })).statusCode).toBe(401);
    expect((await t.app.inject({ method: 'GET', url: '/api/auth/me', headers: bearer('garbage') })).statusCode).toBe(401);
  });

  it('simulate is admin only: 401 anonymous, 403 fan, 200 admin', async () => {
    const { token } = await signup(t);
    const anon = await t.app.inject({ method: 'POST', url: '/api/matches/demo/simulate', payload: {} });
    expect(anon.statusCode).toBe(401);
    const fan = await t.app.inject({ method: 'POST', url: '/api/matches/demo/simulate', headers: bearer(token), payload: {} });
    expect(fan.statusCode).toBe(403);
    const admin = await t.app.inject({ method: 'POST', url: '/api/matches/demo/simulate', headers: bearer(await adminToken(t)), payload: {} });
    expect(admin.statusCode).toBe(200);
    expect(admin.json().ball.seq).toBeTypeOf('number');
  });
});

describe('matches and balls', () => {
  it('lists the always-live demo match', async () => {
    const r = await t.app.inject({ method: 'GET', url: '/api/matches' });
    expect(r.statusCode).toBe(200);
    const demo = r.json().matches.find((m: { id: string }) => m.id === 'demo');
    expect(demo).toBeTruthy();
    expect(demo.status).toBe('live');
    expect(demo.teams).toHaveLength(2);
  });

  it('returns every ball after since, in seq order', async () => {
    const admin = await adminToken(t);
    await bowl(t, admin, 8);
    const all = (await t.app.inject({ method: 'GET', url: '/api/matches/demo/balls?since=0' })).json().balls;
    expect(all.length).toBeGreaterThanOrEqual(8);
    all.forEach((b: { seq: number }, i: number) => expect(b.seq).toBe(i + 1));
    const tail = (await t.app.inject({ method: 'GET', url: '/api/matches/demo/balls?since=5' })).json().balls;
    expect(tail[0].seq).toBe(6);
    expect(tail.length).toBe(all.length - 5);
    expect(tail[0]).toMatchObject({ matchId: 'demo', innings: 1 });
    expect(tail[0].score).toHaveProperty('runRate');
  });

  it('scoreboard snapshot matches the sum of balls', async () => {
    const balls = (await t.app.inject({ method: 'GET', url: '/api/matches/demo/balls?since=0' })).json().balls;
    const runs = balls.filter((b: { innings: number }) => b.innings === 1).reduce((a: number, b: { totalRuns: number }) => a + b.totalRuns, 0);
    const legal = balls.filter((b: { legal: boolean; innings: number }) => b.legal && b.innings === 1).length;
    const m = (await t.app.inject({ method: 'GET', url: '/api/matches/demo' })).json().match;
    expect(m.score.runs).toBe(runs);
    expect(m.score.legalBalls).toBe(legal);
    expect(m.score.overs).toBe(`${Math.floor(legal / 6)}.${legal % 6}`);
  });

  it('404s an unknown match', async () => {
    expect((await t.app.inject({ method: 'GET', url: '/api/matches/nope/balls' })).statusCode).toBe(404);
  });
});

describe('hardening', () => {
  it('sends security headers', async () => {
    const r = await t.app.inject({ method: 'GET', url: '/api/health' });
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(String(r.headers['content-security-policy'])).toContain("frame-ancestors 'none'");
  });

  it('limits repeated failed logins per account', async () => {
    const codes: number[] = [];
    for (let i = 0; i < 12; i++) {
      const r = await t.app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'victim@test.dev', password: `guess${i}` } });
      codes.push(r.statusCode);
    }
    expect(codes.slice(0, 10).every((c) => c === 401)).toBe(true);
    expect(codes.slice(10)).toEqual([429, 429]);
    // A different account from the same IP is unaffected.
    const other = await t.app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'someone@test.dev', password: 'x' } });
    expect(other.statusCode).toBe(401);
  });
});
