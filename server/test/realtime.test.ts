import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { adminToken, bowl, connectWs, startTestApp } from './helpers.js';

let t: Awaited<ReturnType<typeof startTestApp>>;
let admin: string;
beforeAll(async () => {
  t = await startTestApp();
  admin = await adminToken(t);
});
afterAll(async () => {
  await t.stop();
});

const seqs = (balls: Array<{ seq: number }>) => balls.map((b) => b.seq);

describe('websocket hub', () => {
  it('fans every ball out to every connected client, with type "ball" and increasing seq', async () => {
    const clients = await Promise.all(Array.from({ length: 50 }, () => connectWs(t.url, 'matchId=demo')));
    const sent = await bowl(t, admin, 5);
    const want = sent.map((b) => b.seq);
    await Promise.all(clients.map((c) => c.waitFor(() => c.balls().length >= 5)));
    for (const c of clients) {
      expect(seqs(c.balls())).toEqual(want);
      expect(c.balls().every((b) => b.type === 'ball')).toBe(true);
    }
    clients.forEach((c) => c.close());
  });

  it('replays every missed ball in order, then continues live, with no gaps or duplicates', async () => {
    const before = await bowl(t, admin, 3);
    const lastSeen = before[0].seq; // pretend we only saw the first of these
    const c = await connectWs(t.url, `matchId=demo&since=${lastSeen}`);
    await c.waitFor((m) => m.some((x) => x.type === 'replay_done'));
    const live = await bowl(t, admin, 2);
    await c.waitFor(() => c.balls().length >= 4);
    const got = seqs(c.balls());
    expect(got).toEqual([before[1].seq, before[2].seq, live[0].seq, live[1].seq]);
    c.close();
  });

  it('does not lose balls published while the replay query is running', async () => {
    await bowl(t, admin, 4);
    const since = 1;
    // Connect and immediately bowl several balls concurrently with the replay.
    const connecting = connectWs(t.url, `matchId=demo&since=${since}`);
    const bowling = bowl(t, admin, 6);
    const c = await connecting;
    await bowling;
    const last = (await t.app.inject({ method: 'GET', url: '/api/matches/demo' })).json().match.lastSeq;
    await c.waitFor(() => c.balls().length >= last - since);
    const got = seqs(c.balls());
    expect(got).toEqual(Array.from({ length: last - since }, (_, i) => since + 1 + i));
    c.close();
  });

  it('since=0 replays the whole match', async () => {
    const last = (await t.app.inject({ method: 'GET', url: '/api/matches/demo' })).json().match.lastSeq;
    const c = await connectWs(t.url, 'matchId=demo&since=0');
    await c.waitFor((m) => m.some((x) => x.type === 'replay_done'));
    expect(seqs(c.balls())).toEqual(Array.from({ length: last }, (_, i) => i + 1));
    c.close();
  });

  it('delivers commentary for balls as a separate message', async () => {
    const c = await connectWs(t.url, 'matchId=demo');
    const [b] = await bowl(t, admin, 1);
    await c.waitFor((m) => m.some((x) => x.type === 'commentary' && x.seq === b.seq));
    const com = c.messages.find((x) => x.type === 'commentary' && x.seq === b.seq);
    expect(com.text.length).toBeGreaterThan(5);
    c.close();
  });

  it('rejects unknown matches', async () => {
    await expect(connectWs(t.url, 'matchId=nope')).rejects.toBeTruthy();
  });

  it('caps replay to the window and says so in hello', async () => {
    // Runs last: restarts the shared app with a tiny window.
    await t.stop();
    t = await startTestApp({ REPLAY_WINDOW: '10' });
    const tok = await adminToken(t);
    await bowl(t, tok, 14);
    const last = (await t.app.inject({ method: 'GET', url: '/api/matches/demo' })).json().match.lastSeq;
    const c = await connectWs(t.url, 'matchId=demo&since=0');
    await c.waitFor((m) => m.some((x) => x.type === 'replay_done'));
    const hello = c.messages.find((x) => x.type === 'hello');
    expect(hello.truncated).toBe(true);
    expect(hello.replayFrom).toBe(last - 10);
    expect(seqs(c.balls())).toEqual(Array.from({ length: 10 }, (_, i) => last - 9 + i));
    c.close();
    // Inside the window nothing is truncated.
    const d = await connectWs(t.url, `matchId=demo&since=${last - 3}`);
    await d.waitFor((m) => m.some((x) => x.type === 'replay_done'));
    expect(d.messages.find((x) => x.type === 'hello').truncated).toBe(false);
    expect(seqs(d.balls())).toEqual([last - 2, last - 1, last]);
    d.close();
  });
});
