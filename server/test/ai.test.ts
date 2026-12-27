import { describe, expect, it } from 'vitest';
import { TEAM_POOL, type CycleMeta, type MatchScore, createScore, milestonesFor } from '@krik/shared';
import { ask, REFUSAL } from '../src/ai/ask.js';
import { templateCommentary, withMilestones } from '../src/ai/commentary.js';
import { buildFacts, factNumbers, ungroundedNumbers } from '../src/ai/facts.js';
import { Llm } from '../src/ai/llm.js';
import { templateSummary } from '../src/ai/summary.js';
import { blocklistCheck } from '../src/chat/blocklist.js';
import { loadConfig } from '../src/config.js';
import { buildBall, generateDelivery, seededRng } from '../src/sim/engine.js';

const meta: CycleMeta = { matchId: 'demo', cycle: 1, formatOvers: 4, teams: [TEAM_POOL[0], TEAM_POOL[1]], battingFirst: 0, tossWinner: 1, tossDecision: 'bowl', venue: 'Test Oval', startedAt: 0 };
const offline = new Llm(loadConfig({ LLM_DISABLED: 'true' }));

/** A fully simulated match, using the same engine as production. */
function simulate(seed: string, balls = 1000): MatchScore {
  const rng = seededRng(seed);
  let s = createScore(meta);
  for (let i = 1; i <= balls && s.status === 'live'; i++) {
    const { next } = buildBall(s, generateDelivery(s, rng), i);
    s = next;
  }
  return s;
}

describe('simulator', () => {
  it('plays a complete, valid match', () => {
    const s = simulate('full-match');
    expect(s.status).toBe('complete');
    expect(s.result).toBeTruthy();
    for (const inn of s.innings) {
      expect(inn.legalBalls).toBeLessThanOrEqual(24);
      expect(inn.wickets).toBeLessThanOrEqual(10);
      const batRuns = inn.batters.reduce((a, b) => a + b.runs, 0);
      expect(batRuns + inn.extras.total).toBe(inn.runs);
    }
  });

  it('produces overs across all three prediction buckets over many matches', () => {
    const buckets = { low: 0, mid: 0, high: 0 };
    for (let k = 0; k < 20; k++) {
      for (const inn of simulate(`bucket-${k}`).innings)
        for (const o of inn.overs) {
          if (o.legalBalls < 6) continue;
          if (o.runs <= 5) buckets.low++;
          else if (o.runs <= 10) buckets.mid++;
          else buckets.high++;
        }
    }
    const total = buckets.low + buckets.mid + buckets.high;
    for (const v of Object.values(buckets)) expect(v / total).toBeGreaterThan(0.15);
  });
});

describe('ask the match', () => {
  const s = simulate('ask-match');

  it('answers the top scorer from the data', async () => {
    const r = await ask(s, 'Who is the top scorer?', offline);
    const f = buildFacts(s);
    expect(r.source).toBe('data');
    expect(r.answer).toContain(f.leaders.topScorer!.name);
    expect(r.answer).toContain(String(f.leaders.topScorer!.runs));
  });

  it('answers common questions without inventing numbers', async () => {
    const allowed = factNumbers(buildFacts(s));
    for (const q of ['best bowler?', "what's the score", 'how many sixes', 'who won', 'extras conceded', 'run rate', 'who won the toss', 'fall of wickets']) {
      const r = await ask(s, q, offline);
      expect(r.source, q).toBe('data');
      expect(ungroundedNumbers(r.answer, allowed), `${q}: ${r.answer}`).toEqual([]);
    }
  });

  it('answers about a named player', async () => {
    const name = s.innings[0].batters[0].name;
    const r = await ask(s, `How did ${name.split(' ')[1]} do?`, offline);
    expect(r.answer).toContain(name);
  });

  it('refuses what the data cannot answer', async () => {
    for (const q of ["What is Kulkarni's career average?", 'Who will win?', 'What is the weather like?', 'Who won the IPL last year?']) {
      const r = await ask(s, q, offline);
      expect(r.answer, q).toBe(REFUSAL);
      expect(r.source).toBe('refusal');
    }
  });

  it('refuses unknown questions when no LLM is available', async () => {
    expect((await ask(s, 'Tell me a joke about the bowler', offline)).source).toBe('refusal');
  });

  it('sends a "why" question to the model even when a keyword shortcut matches', async () => {
    const q = 'Which bowler has been the most economical, and why does it matter for the chase?';
    const fake = (value: unknown) => ({ available: () => true, json: async () => ({ value }) }) as unknown as Llm;
    const r = await ask(s, q, fake({ answerable: true, answer: 'Tight bowling keeps the asking rate up.' }));
    expect(r).toMatchObject({ source: 'ai', intent: 'llm' });
    // If the model declines, the shortcut is still better than a refusal.
    expect((await ask(s, q, fake({ answerable: false }))).source).toBe('data');
    // A decline that explains itself beats a keyword answer, unless the explanation invents numbers.
    expect(await ask(s, q, fake({ answerable: false, answer: 'Only the openers have batted so far.' }))).toMatchObject({ source: 'refusal', intent: 'llm_declined' });
    expect((await ask(s, q, fake({ answerable: false, answer: 'They need 9999 more.' }))).source).toBe('data');
    // Without a model, the shortcut answers as before.
    expect((await ask(s, q, offline)).source).toBe('data');
  });
});

describe('grounding guard', () => {
  it('flags numbers that are not in the facts', () => {
    const allowed = factNumbers({ runs: 47, overs: '8.4' });
    expect(ungroundedNumbers('He made 47 in 8.4 overs', allowed)).toEqual([]);
    expect(ungroundedNumbers('He made 52 runs', allowed)).toEqual(['52']);
  });
});

describe('templates', () => {
  const s = simulate('templates');
  it('commentary only uses the ball data', () => {
    const rng = seededRng('c');
    let score = createScore(meta);
    for (let i = 1; i < 60; i++) {
      const { ball, next } = buildBall(score, generateDelivery(score, rng), i);
      const line = templateCommentary(ball);
      expect(line.length).toBeGreaterThan(5);
      expect(line).toContain(ball.wicketKind ? (ball.playerOut ?? '').split(' ').slice(-1)[0] : '');
      score = next;
      if (score.status === 'complete') break;
    }
  });
  it('weaves milestones from the scorecard into the line', () => {
    const rng = seededRng('m');
    const long = { ...meta, formatOvers: 20 };
    let score = createScore(long);
    let found = 0;
    for (let i = 1; i < 400 && found < 3; i++) {
      const { ball, next } = buildBall(score, generateDelivery(score, rng), i);
      const notes = milestonesFor(score, next, ball).map((m) => m.text);
      if (notes.length) {
        found++;
        const line = templateCommentary(ball, notes);
        for (const n of notes) expect(line.endsWith(n) || line.includes(`${n} `)).toBe(true);
      }
      score = next.status === 'complete' ? createScore({ ...long, cycle: long.cycle + i }) : next;
    }
    expect(found).toBeGreaterThan(0);
  });
  it('keeps a milestone the LLM line left out', () => {
    const note = "That's 50 for Desai, off 31 balls.";
    expect(withMilestones('Desai lifts it over long-on for six!', [note])).toBe(`Desai lifts it over long-on for six! ${note}`);
    expect(withMilestones('Six, and that brings up 50 for Desai!', [note])).toBe('Six, and that brings up 50 for Desai!');
    expect(withMilestones('Dot ball.', [])).toBe('Dot ball.');
    expect(withMilestones('Over the ropes, and that is fifty for Desai!', [note])).toBe('Over the ropes, and that is fifty for Desai!');
  });
  it('innings summary has three highlights', () => {
    const sum = templateSummary(s, 1);
    expect(sum.highlights).toHaveLength(3);
    expect(sum.summary).toContain(String(s.innings[0].runs));
  });
});

describe('moderation blocklist', () => {
  it('blocks abuse, including obfuscated and Hinglish', () => {
    for (const t of ['f u c k you', 'sh1t bowler', 'tu chutiya hai', 'BSDK', 'kys', 'mc umpire', 'bhen.chod', 'I will kill you']) {
      expect(blocklistCheck(t).blocked, t).toBe(true);
    }
  });
  it('lets normal cricket banter through', () => {
    for (const t of ['What a shot!', 'that bowling was terrible today', 'Scunthorpe fans here', 'hello dude', 'grand finish', 'Kohli-style cover drive', 'killer yorker', 'fall under pressure', 'MCG vibes']) {
      expect(blocklistCheck(t).blocked, t).toBe(false);
    }
  });
});

describe('number grounding covers spelled-out numbers', () => {
  it('parses number words', async () => {
    const { spelledNumbers } = await import('../src/ai/facts.js');
    expect(spelledNumbers('moves to seventy-five for no loss')).toEqual([75]);
    expect(spelledNumbers('one hundred and two needed, twenty one off nine')).toEqual([102, 21, 9]);
    expect(spelledNumbers('a hundred for the openers')).toEqual([100]);
  });
  it('rejects an invented number written in words', async () => {
    const { ungroundedNumbers } = await import('../src/ai/facts.js');
    expect(ungroundedNumbers('seventy-five for no loss', new Set(['74', '0']))).toEqual(['75']);
    expect(ungroundedNumbers('seventy-five for no loss', new Set(['75']))).toEqual([]);
  });
});
