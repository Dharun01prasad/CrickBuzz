import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { BUCKETS, predictionOpenFor, snapshot } from '@krik/shared';
import { ask } from '../ai/ask.js';
import { requireAdmin, requireUser } from '../auth/guard.js';
import type { Ctx } from '../ctx.js';
import { HttpError, notFound } from '../lib/errors.js';
import { parse } from '../lib/validate.js';
import type { LiveMatch } from './live.js';

const MAX_BALLS_PAGE = 20_000;

export async function matchRoutes(app: FastifyInstance, ctx: Ctx) {
  function live(req: FastifyRequest): LiveMatch {
    const id = (req.params as { id: string }).id;
    const m = ctx.matches.get(id);
    if (!m) throw notFound(`No match with id "${id}"`);
    if (!m.ready) throw new HttpError(503, 'MATCH_STARTING', 'The match is starting, try again in a moment');
    return m;
  }

  async function summary(m: LiveMatch) {
    const s = m.score;
    return {
      id: m.id,
      title: m.title,
      status: s.status === 'complete' ? 'completed' : 'live',
      cycle: s.meta.cycle,
      venue: s.meta.venue,
      formatOvers: s.meta.formatOvers,
      teams: s.meta.teams.map((t) => ({ id: t.id, name: t.name, short: t.short, color: t.color })),
      score: snapshot(s),
      innings: s.innings.map((i) => ({ number: i.number, team: s.meta.teams[i.battingTeam].short, runs: i.runs, wickets: i.wickets, overs: `${Math.floor(i.legalBalls / 6)}.${i.legalBalls % 6}` })),
      target: s.target,
      result: s.result,
      lastSeq: m.lastSeq,
      viewers: await ctx.bus.totalPresence(m.id).catch(() => ctx.hub.count(m.id)),
    };
  }

  app.get('/api/matches', async () => {
    const out = [];
    for (const m of ctx.matches.values()) if (m.ready) out.push(await summary(m));
    return { matches: out };
  });

  app.get('/api/matches/:id', async (req) => {
    const m = live(req);
    const runner = ctx.runners.get(m.id);
    const summaries = await ctx.summaries.latest(m.id, 2);
    ctx.summaryUpgrader.maybeUpgrade(m, summaries);
    return {
      match: {
        ...(await summary(m)),
        meta: m.meta,
        scorecard: { innings: m.score.innings, current: m.score.current, target: m.score.target, status: m.score.status, result: m.score.result, winner: m.score.winner },
        predictionOpenFor: predictionOpenFor(m.score),
        buckets: BUCKETS,
        sim: runner ? { running: runner.running, intervalMs: runner.intervalMs } : null,
        summaries,
      },
    };
  });

  const ballsQuery = z.object({
    since: z.coerce.number().int().min(0).default(0),
    limit: z.coerce.number().int().min(1).max(MAX_BALLS_PAGE).default(MAX_BALLS_PAGE),
  });

  app.get('/api/matches/:id/balls', async (req) => {
    const m = ctx.matches.get((req.params as { id: string }).id);
    if (!m) throw notFound('No such match');
    const q = parse(ballsQuery, req.query);
    const balls = await ctx.store.ballsSince(m.id, q.since, q.limit);
    const last = balls.length ? balls[balls.length - 1].seq : q.since;
    return { balls, lastSeq: Math.max(m.lastSeq, last), hasMore: balls.length === q.limit };
  });

  app.get('/api/matches/:id/recent', async (req) => {
    const m = live(req);
    const q = parse(z.object({ limit: z.coerce.number().int().min(1).max(500).default(120) }), req.query);
    return { balls: await ctx.store.recentBalls(m.id, q.limit), lastSeq: m.lastSeq };
  });

  // Predictions
  const predictionBody = z.object({
    innings: z.coerce.number().int().min(1).max(2),
    over: z.coerce.number().int().min(0).max(49),
    bucket: z.enum(['0-5', '6-10', '11+'], { message: 'bucket must be one of 0-5, 6-10, 11+' }),
  });

  app.post('/api/matches/:id/predictions', async (req, reply) => {
    const user = requireUser(req);
    const m = live(req);
    const body = parse(predictionBody, req.body);
    const p = await ctx.predictions.create(m, user.sub, body.innings, body.over, body.bucket);
    reply.code(201);
    return { prediction: p };
  });

  app.get('/api/matches/:id/predictions/me', async (req) => {
    const user = requireUser(req);
    const m = live(req);
    return { predictions: await ctx.predictions.mine(m.id, user.sub, m.meta.cycle), openFor: predictionOpenFor(m.score) };
  });

  app.get('/api/matches/:id/leaderboard', async (req) => {
    const m = ctx.matches.get((req.params as { id: string }).id);
    if (!m) throw notFound('No such match');
    const q = parse(z.object({ limit: z.coerce.number().int().min(1).max(100).default(20), scope: z.enum(['all', 'cycle']).default('all') }), req.query);
    const entries = await ctx.predictions.leaderboard(m.id, { limit: q.limit, cycle: q.scope === 'cycle' && m.ready ? m.meta.cycle : undefined });
    const me = req.auth ? await ctx.predictions.rankOf(m.id, req.auth.sub) : null;
    return { matchId: m.id, scope: q.scope, leaderboard: entries, entries, me };
  });

  // Chat
  app.post('/api/matches/:id/chat', async (req, reply) => {
    const user = requireUser(req);
    const m = ctx.matches.get((req.params as { id: string }).id);
    if (!m) throw notFound('No such match');
    const body = parse(z.object({ text: z.string().trim().min(1, 'text is required').max(280) }), req.body);
    const msg = await ctx.chat.post(m.id, { id: user.sub, name: user.name }, body.text);
    reply.code(201);
    return { message: msg };
  });

  app.get('/api/matches/:id/chat', async (req) => {
    const m = ctx.matches.get((req.params as { id: string }).id);
    if (!m) throw notFound('No such match');
    const q = parse(z.object({ limit: z.coerce.number().int().min(1).max(200).default(50) }), req.query);
    return { messages: await ctx.chat.recent(m.id, q.limit) };
  });

  // Ask the match
  app.post(
    '/api/matches/:id/ask',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute', keyGenerator: (r: FastifyRequest) => r.auth?.sub ?? r.ip } } },
    async (req) => {
      requireUser(req);
      const m = live(req);
      const body = parse(z.object({ question: z.string().trim().min(2, 'question is required').max(300) }), req.body);
      const r = await ask(m.score, body.question, ctx.llm);
      return { answer: r.answer, source: r.source, intent: r.intent, asOfSeq: m.lastSeq };
    },
  );

  app.get('/api/matches/:id/summaries', async (req) => {
    const m = live(req);
    return { summaries: await ctx.summaries.latest(m.id, 4) };
  });

  // Admin: drive the simulator. Executed by the leader instance; any instance accepts the request.
  const simBody = z.object({
    action: z.enum(['step', 'pause', 'resume', 'speed', 'reset']).default('step'),
    intervalMs: z.coerce.number().int().min(200).max(3000).optional(),
    ball: z
      .object({
        runsBat: z.coerce.number().int().min(0).max(6).optional(),
        extraType: z.enum(['wide', 'noball', 'bye', 'legbye']).optional(),
        extraRuns: z.coerce.number().int().min(1).max(5).optional(),
        wicketKind: z.enum(['bowled', 'caught', 'lbw', 'runout', 'stumped']).optional(),
      })
      .optional(),
  });

  app.post('/api/matches/:id/simulate', async (req, reply) => {
    requireAdmin(req);
    const m = ctx.matches.get((req.params as { id: string }).id);
    if (!m) throw notFound('No such match');
    const body = parse(simBody, req.body);
    const runner = ctx.runners.get(m.id);
    if (runner && ctx.leader?.isLeader) {
      const result = await runSim(runner, body);
      return { ok: true, executedBy: ctx.config.INSTANCE_ID, ...result, sim: { running: runner.running, intervalMs: runner.intervalMs } };
    }
    await ctx.bus.publishControl({ matchId: m.id, action: body.action, intervalMs: body.intervalMs, ball: body.ball, from: ctx.config.INSTANCE_ID });
    reply.code(202);
    return { ok: true, forwardedToLeader: true };
  });
}

export async function runSim(
  runner: import('../sim/runner.js').SimRunner,
  body: { action: string; intervalMs?: number; ball?: Record<string, unknown> },
): Promise<{ ball?: unknown; resumesAt?: number | null }> {
  switch (body.action) {
    case 'pause':
      return { resumesAt: runner.pause() };
    case 'resume':
      runner.start();
      return {};
    case 'speed':
      if (body.intervalMs) runner.setSpeed(body.intervalMs);
      return {};
    case 'reset':
      await runner.reset();
      return {};
    default: {
      const ball = await runner.step(body.ball);
      return { ball };
    }
  }
}
