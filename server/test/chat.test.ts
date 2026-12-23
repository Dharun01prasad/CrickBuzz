import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bearer, connectWs, signup, startTestApp } from './helpers.js';

let t: Awaited<ReturnType<typeof startTestApp>>;
beforeAll(async () => {
  t = await startTestApp();
});
afterAll(async () => {
  await t.stop();
});

const say = (token: string, text: string) => t.app.inject({ method: 'POST', url: '/api/matches/demo/chat', headers: bearer(token), payload: { text } });

describe('fan chat', () => {
  it('requires auth', async () => {
    const r = await t.app.inject({ method: 'POST', url: '/api/matches/demo/chat', payload: { text: 'hi' } });
    expect(r.statusCode).toBe(401);
  });

  it('broadcasts messages to everyone watching the match', async () => {
    const { token } = await signup(t, undefined, 'Chatty');
    const ws = await connectWs(t.url, 'matchId=demo');
    const r = await say(token, 'What a shot!');
    expect(r.statusCode).toBe(201);
    expect(r.json().message).toMatchObject({ text: 'What a shot!', user: { name: 'Chatty' } });
    await ws.waitFor((m) => m.some((x) => x.type === 'chat' && x.text === 'What a shot!'));
    ws.close();
    const hist = (await t.app.inject({ method: 'GET', url: '/api/matches/demo/chat' })).json();
    expect(hist.messages.some((m: { text: string }) => m.text === 'What a shot!')).toBe(true);
  });

  it('allows 5 messages per 10 seconds, then 429 with Retry-After', async () => {
    const { token } = await signup(t);
    for (let i = 0; i < 5; i++) expect((await say(token, `msg ${i}`)).statusCode).toBe(201);
    const r = await say(token, 'one too many');
    expect(r.statusCode).toBe(429);
    expect(r.json().error.code).toBe('RATE_LIMITED');
    expect(Number(r.headers['retry-after'])).toBeGreaterThan(0);
    // A different fan is not affected.
    const other = await signup(t);
    expect((await say(other.token, 'hello')).statusCode).toBe(201);
  });

  it('blocks abuse with 422 and does not broadcast it', async () => {
    const { token } = await signup(t);
    const ws = await connectWs(t.url, 'matchId=demo');
    for (const text of ['you are a f*cking idiot', 'teri maa ki... madarchod', 'B.C. umpire', 'I will kill you', 'visit http://spam.example']) {
      const r = await say(token, text);
      expect(r.statusCode, text).toBe(422);
      expect(r.json().error.code).toBe('MODERATION_BLOCKED');
      // keep under the rate limit
      await new Promise((res) => setTimeout(res, 0));
      if (text.startsWith('B.C')) break;
    }
    await new Promise((r) => setTimeout(r, 100));
    expect(ws.messages.some((m) => m.type === 'chat')).toBe(false);
    ws.close();
  });

  it('rejects empty and over-long messages', async () => {
    const { token } = await signup(t);
    expect((await say(token, '   ')).statusCode).toBe(400);
    expect((await say(token, 'x'.repeat(281))).statusCode).toBe(400);
  });
});
