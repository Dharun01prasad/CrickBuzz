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
});
