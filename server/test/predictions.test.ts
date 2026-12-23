import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { adminToken, bearer, bowl, signup, startTestApp } from './helpers.js';

let t: Awaited<ReturnType<typeof startTestApp>>;
let admin: string;
beforeAll(async () => {
  t = await startTestApp();
  admin = await adminToken(t);
});
afterAll(async () => {
  await t.stop();
});

const predict = (token: string, body: Record<string, unknown>) =>
  t.app.inject({ method: 'POST', url: '/api/matches/demo/predictions', headers: bearer(token), payload: body });

async function waitFor<T>(fn: () => Promise<T>, ok: (v: T) => boolean, ms = 5000): Promise<T> {
  const start = Date.now();
  for (;;) {
    const v = await fn();
    if (ok(v)) return v;
    if (Date.now() - start > ms) throw new Error(`timeout: ${JSON.stringify(v)}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

describe('predictions', () => {
  it('needs auth and a valid bucket', async () => {
    const anon = await t.app.inject({ method: 'POST', url: '/api/matches/demo/predictions', payload: { innings: 1, over: 0, bucket: '0-5' } });
    expect(anon.statusCode).toBe(401);
    const { token } = await signup(t);
    expect((await predict(token, { innings: 1, over: 0, bucket: '7-9' })).statusCode).toBe(400);
    expect((await predict(token, { innings: 1, bucket: '0-5' })).statusCode).toBe(400);
  });

  it('accepts one prediction per fan per over, locks when the over starts, and scores 10 / 3 / 0', async () => {
    const m = (await t.app.inject({ method: 'GET', url: '/api/matches/demo' })).json().match;
    const target = m.predictionOpenFor;
    expect(target).toEqual({ innings: 1, over: 0 });

    const [a, b, c, late] = await Promise.all([signup(t, undefined, 'Exact'), signup(t, undefined, 'Close'), signup(t, undefined, 'Miss'), signup(t, undefined, 'Late')]);
    expect((await predict(a.token, { ...target, bucket: '0-5' })).statusCode).toBe(201);
    expect((await predict(b.token, { ...target, bucket: '6-10' })).statusCode).toBe(201);
    expect((await predict(c.token, { ...target, bucket: '11+' })).statusCode).toBe(201);

    const dup = await predict(a.token, { ...target, bucket: '11+' });
    expect(dup.statusCode).toBe(409);
    expect(dup.json().error.code).toBe('ALREADY_PREDICTED');

    // Concurrent double-submit: exactly one wins.
    const both = await Promise.all([predict(late.token, { innings: 1, over: 1, bucket: '0-5' }), predict(late.token, { innings: 1, over: 1, bucket: '6-10' })]);
    expect(both.map((r) => r.statusCode).sort()).toEqual([201, 409]);

    // First ball of over 0 → locked.
    await bowl(t, admin, 1, { runsBat: 0 });
    const locked = await predict(late.token, { ...target, bucket: '0-5' });
    expect(locked.statusCode).toBe(409);
    expect(locked.json().error.code).toBe('OVER_LOCKED');

    // Finish the over with dots: 0 runs → bucket 0-5.
    await bowl(t, admin, 5, { runsBat: 0 });

    const board = await waitFor(
      async () => (await t.app.inject({ method: 'GET', url: '/api/matches/demo/leaderboard' })).json(),
      (v) => v.leaderboard.some((e: { name: string; points: number }) => e.name === 'Exact' && e.points === 10),
    );
    const pts = Object.fromEntries(board.leaderboard.map((e: { name: string; points: number }) => [e.name, e.points]));
    expect(pts.Exact).toBe(10);
    expect(pts.Close).toBe(3);
    expect(pts.Miss).toBe(0);
    expect(board.leaderboard[0].name).toBe('Exact');
    expect(board.leaderboard[0].rank).toBe(1);

    const mine = (await t.app.inject({ method: 'GET', url: '/api/matches/demo/predictions/me', headers: bearer(a.token) })).json();
    expect(mine.predictions[0]).toMatchObject({ innings: 1, over: 0, bucket: '0-5', points: 10, actualRuns: 0 });
  });

  it('rejects overs outside the match or already bowled', async () => {
    const { token } = await signup(t);
    expect((await predict(token, { innings: 1, over: 0, bucket: '0-5' })).statusCode).toBe(409);
    expect((await predict(token, { innings: 1, over: 40, bucket: '0-5' })).statusCode).toBe(409);
  });

  it('scores an over with extras using total runs', async () => {
    const { token } = await signup(t, undefined, 'BigOver');
    const target = (await t.app.inject({ method: 'GET', url: '/api/matches/demo' })).json().match.predictionOpenFor;
    expect(target).toEqual({ innings: 1, over: 1 });
    expect((await predict(token, { ...target, bucket: '11+' })).statusCode).toBe(201);
    await bowl(t, admin, 1, { extraType: 'wide', extraRuns: 1 });
    await bowl(t, admin, 2, { runsBat: 6 });
    await bowl(t, admin, 4, { runsBat: 0 }); // 13 runs
    const board = await waitFor(
      async () => (await t.app.inject({ method: 'GET', url: '/api/matches/demo/leaderboard' })).json(),
      (v) => v.leaderboard.some((e: { name: string; points: number }) => e.name === 'BigOver' && e.points === 10),
    );
    expect(board.leaderboard.find((e: { name: string }) => e.name === 'BigOver').points).toBe(10);
  });
});
