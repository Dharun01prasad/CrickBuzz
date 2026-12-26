import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../src/config.js';
import { Llm, parseDuration } from '../src/ai/llm.js';
import { CommentaryBudget } from '../src/ai/commentary.js';
import type { Ball } from '@krik/shared';

const cfg = loadConfig({ GROQ_API_KEY: 'g', GEMINI_API_KEY: 'm', GEMINI_DAILY_CAP: '10' });

/** Fake provider: records which model was called, replies with the given remaining quota. */
function fakeFetch(remaining: Record<string, number>, status: Record<string, number> = {}) {
  const calls: string[] = [];
  const fn = vi.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as { model: string };
    calls.push(body.model);
    const code = status[body.model] ?? 200;
    const headers = new Headers();
    if (remaining[body.model] !== undefined) headers.set('x-ratelimit-remaining-requests', String(remaining[body.model]));
    if (code === 429) headers.set('x-ratelimit-reset-requests', '2m');
    return new Response(JSON.stringify({ choices: [{ message: { content: `from ${body.model}` } }] }), { status: code, headers });
  });
  vi.stubGlobal('fetch', fn);
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

describe('parseDuration', () => {
  it('reads Groq reset formats', () => {
    expect(parseDuration('2m59.5s')).toBe(179_500);
    expect(parseDuration('1h2m')).toBe(3_720_000);
    expect(parseDuration('120ms')).toBe(120);
    expect(parseDuration(null)).toBeNull();
  });
});

describe('Llm task routing and quota', () => {
  it('ask goes to the smart Groq model first', async () => {
    const calls = fakeFetch({});
    const c = await new Llm(cfg).complete({ task: 'ask', system: 's', user: 'u' });
    expect(c?.model).toBe(cfg.GROQ_MODEL_SMART);
    expect(calls).toEqual([cfg.GROQ_MODEL_SMART]);
  });

  it('commentary uses Gemini first, keeping Groq quota for interactive work', async () => {
    const calls = fakeFetch({});
    const c = await new Llm(cfg).complete({ task: 'commentary', system: 's', user: 'u' });
    expect(c?.provider).toBe('gemini');
    expect(calls).toEqual([cfg.GEMINI_MODEL]);
  });

  it('background work stops using a Groq model once its quota nears the reserve; ask still may', async () => {
    const llm = new Llm(loadConfig({ GROQ_API_KEY: 'g' }));
    fakeFetch({ [cfg.GROQ_MODEL_ALT]: 10, [cfg.GROQ_MODEL]: 10, [cfg.GROQ_MODEL_SMART]: 10 });
    await llm.complete({ task: 'commentary', system: 's', user: 'u' }); // learns remaining=10
    await llm.complete({ task: 'ask', system: 's', user: 'u' });
    await llm.complete({ task: 'moderation', system: 's', user: 'u' });
    const calls = fakeFetch({ [cfg.GROQ_MODEL_ALT]: 9, [cfg.GROQ_MODEL]: 9, [cfg.GROQ_MODEL_SMART]: 9 });
    expect(llm.available('commentary')).toBe(false);
    expect(await llm.complete({ task: 'commentary', system: 's', user: 'u' })).toBeNull();
    expect(await llm.complete({ task: 'ask', system: 's', user: 'u' })).not.toBeNull();
    expect(calls).toEqual([cfg.GROQ_MODEL_SMART]);
  });

  it('a 429 cools that model down and the chain moves on', async () => {
    const llm = new Llm(cfg);
    const calls = fakeFetch({ [cfg.GROQ_MODEL_SMART]: 0 }, { [cfg.GROQ_MODEL_SMART]: 429 });
    const c = await llm.complete({ task: 'ask', system: 's', user: 'u' });
    expect(c?.model).toBe(cfg.GROQ_MODEL);
    await llm.complete({ task: 'ask', system: 's', user: 'u' });
    expect(calls.filter((m) => m === cfg.GROQ_MODEL_SMART)).toHaveLength(1);
  });

  it('caps its own Gemini use per day', async () => {
    const llm = new Llm(loadConfig({ GEMINI_API_KEY: 'm', GEMINI_DAILY_CAP: '4' }));
    fakeFetch({});
    let ok = 0;
    for (let i = 0; i < 6; i++) if (await llm.complete({ task: 'ask', system: 's', user: 'u' })) ok++;
    expect(ok).toBe(4);
  });
});

describe('CommentaryBudget', () => {
  const ball = (o: Partial<Ball>) => ({ runsBat: 0, extraType: null, extraRuns: 0, wicketKind: null, ballInOver: 2, ...o }) as Ball;

  it('spends nothing when nobody is watching', () => {
    const b = new CommentaryBudget(() => 0);
    expect(b.take(ball({ runsBat: 6 }))).toBe(false);
  });

  it('prefers big moments and rations plain balls', () => {
    const b = new CommentaryBudget(() => 3, 6, 0);
    expect(b.take(ball({}))).toBe(true); // nearly full bucket: plain balls allowed
    expect(b.take(ball({}))).toBe(true);
    expect(b.take(ball({}))).toBe(false); // below the plain-ball threshold now
    let big = 0;
    for (let i = 0; i < 10; i++) if (b.take(ball({ wicketKind: 'bowled' }))) big++;
    expect(big).toBe(4); // big moments drain what is left
  });
});
