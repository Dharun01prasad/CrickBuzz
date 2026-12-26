import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import cors from '@fastify/cors';
import compress from '@fastify/compress';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import { z } from 'zod';
import { milestonesFor } from '@krik/shared';
import { CommentaryBudget, CommentaryWorker } from './ai/commentary.js';
import { Llm } from './ai/llm.js';
import { Summaries, SummaryUpgrader } from './ai/summaries.js';
import { summariseInnings } from './ai/summary.js';
import { readAuth } from './auth/guard.js';
import { authRoutes } from './auth/routes.js';
import { Users } from './auth/users.js';
import { Moderator } from './chat/moderation.js';
import { MemoryRateLimiter, RedisRateLimiter, type RateLimiter } from './chat/ratelimit.js';
import { CHAT_LIMIT, CHAT_WINDOW_MS, Chat } from './chat/service.js';
import type { Config } from './config.js';
import type { Ctx } from './ctx.js';
import { migrate } from './db/migrate.js';
import { createPool } from './db/pool.js';
import { Leader } from './leader.js';
import { HttpError } from './lib/errors.js';
import { parse } from './lib/validate.js';
import { LiveMatch } from './match/live.js';
import { matchRoutes, runSim } from './match/routes.js';
import { MatchStore } from './match/store.js';
import { Predictions } from './predictions/service.js';
import { Push } from './push/service.js';
import { LocalBus, RedisBus, type Bus } from './realtime/bus.js';
import { Hub } from './realtime/hub.js';
import { seededRng } from './sim/engine.js';
import { SimRunner } from './sim/runner.js';

export const DEMO_MATCH_ID = 'demo';

export interface App {
  app: FastifyInstance;
  ctx: Ctx;
  start(): Promise<string>;
  stop(): Promise<void>;
}

export async function buildApp(config: Config): Promise<App> {
  const app = Fastify({
    logger: {
      level: config.LOG_LEVEL,
      ...(config.NODE_ENV === 'development' ? { transport: undefined } : {}),
    },
    trustProxy: config.TRUST_PROXY,
    bodyLimit: 16 * 1024,
  });

  const db = createPool(config.DATABASE_URL);
  let bus: Bus;
  let limiter: RateLimiter;
  if (config.REDIS_URL) {
    const rb = new RedisBus(config.REDIS_URL);
    await rb.init();
    bus = rb;
    limiter = new RedisRateLimiter(rb.client, CHAT_LIMIT, CHAT_WINDOW_MS);
  } else {
    bus = new LocalBus();
    limiter = new MemoryRateLimiter(CHAT_LIMIT, CHAT_WINDOW_MS);
  }

  const store = new MatchStore(db);
  const llm = new Llm(config);
  const matches = new Map<string, LiveMatch>();
  const runners = new Map<string, SimRunner>();

  const hub = new Hub({
    bus,
    instanceId: config.INSTANCE_ID,
    ballsSince: (id, since, limit) => store.ballsSince(id, since, limit),
    matchExists: (id) => matches.has(id),
    lastSeq: (id) => matches.get(id)?.lastSeq ?? 0,
    viewers: (id) => viewers.get(id) ?? 0,
    replayWindow: config.REPLAY_WINDOW,
    log: app.log,
  });

  const summaries = new Summaries(db);
  const ctx: Ctx = {
    config,
    db,
    log: app.log,
    users: new Users(db),
    store,
    bus,
    hub,
    llm,
    predictions: new Predictions(db),
    chat: new Chat(db, bus, limiter, new Moderator(llm)),
    summaries,
    summaryUpgrader: new SummaryUpgrader(llm, bus, summaries, store, app.log),
    push: new Push(db, config, app.log),
    matches,
    runners,
    leader: null,
  };

  // Keep every instance's match state in step with the bus (the hub registers its own listener).
  bus.onMessage((matchId, _raw, msg) => matches.get(matchId)?.onMessage(msg));
  // Admin commands forwarded from other instances.
  bus.onControl((cmd) => {
    const r = runners.get(cmd.matchId);
    if (r && ctx.leader?.isLeader) void runSim(r, cmd).catch((e) => app.log.error({ err: (e as Error).message }, 'control failed'));
  });

  // --- HTTP plumbing -------------------------------------------------------
  await app.register(cors, { origin: true, credentials: false });
  await app.register(compress, { global: true, threshold: 2048, encodings: ['gzip', 'deflate'] });
  app.addHook('onRequest', async (req) => {
    req.auth = readAuth(req, config.JWT_SECRET);
  });
  await app.register(rateLimit, { global: false });

  // Security headers on every response (Caddy adds HSTS in production).
  const CSP = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self' ws: wss:",
    "worker-src 'self'",
    "manifest-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ');
  app.addHook('onSend', async (_req, reply) => {
    reply.header('x-content-type-options', 'nosniff');
    reply.header('referrer-policy', 'strict-origin-when-cross-origin');
    reply.header('x-frame-options', 'DENY');
    reply.header('permissions-policy', 'microphone=(self), camera=(), geolocation=()');
    reply.header('content-security-policy', CSP);
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof HttpError) {
      if (err.headers) reply.headers(err.headers);
      return reply.code(err.status).send({ error: { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) } });
    }
    const e = err as { statusCode?: number; code?: string; message: string };
    const status = e.statusCode ?? 500;
    if (status === 429) return reply.code(429).send({ error: { code: 'RATE_LIMITED', message: 'Too many requests, slow down' } });
    if (status >= 400 && status < 500) return reply.code(status).send({ error: { code: e.code ?? 'BAD_REQUEST', message: e.message } });
    req.log.error({ err }, 'unhandled error');
    return reply.code(500).send({ error: { code: 'INTERNAL', message: 'Something went wrong on our side' } });
  });

  app.get('/api/health', async () => ({ status: 'ok' }));
  app.get('/api/health/details', async () => {
    const dbOk = await db.query('SELECT 1').then(() => true, () => false);
    return {
      status: dbOk ? 'ok' : 'degraded',
      instance: config.INSTANCE_ID,
      leader: ctx.leader?.isLeader ?? false,
      bus: bus.kind,
      db: dbOk,
      sockets: hub.count(),
      llm: { providers: llm.providerNames, ...llm.stats, budget: llm.budget() },
      matches: [...matches.values()].map((m) => ({ id: m.id, lastSeq: m.lastSeq, cycle: m.ready ? m.meta.cycle : null })),
      uptimeSec: Math.round(process.uptime()),
    };
  });

  await authRoutes(app, ctx);
  await matchRoutes(app, ctx);

  // Push subscriptions (wicket alerts)
  app.get('/api/push/key', async () => ({ publicKey: ctx.push.publicKey }));
  app.post('/api/push/subscribe', async (req, reply) => {
    const body = parse(
      z.object({
        matchId: z.string().default(DEMO_MATCH_ID),
        subscription: z.object({ endpoint: z.string().url().max(1000), keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(100) }) }),
      }),
      req.body,
    );
    await ctx.push.subscribe(body.subscription, body.matchId, req.auth?.sub ?? null);
    reply.code(201);
    return { ok: true };
  });
  app.post('/api/push/unsubscribe', async (req) => {
    const body = parse(z.object({ endpoint: z.string().url() }), req.body);
    await ctx.push.unsubscribe(body.endpoint);
    return { ok: true };
  });

  // --- Static web client (production) -------------------------------------
  const here = dirname(fileURLToPath(import.meta.url));
  const webDist = config.WEB_DIST ? resolve(config.WEB_DIST) : [join(here, '..', '..', 'web', 'dist'), join(here, '..', 'web', 'dist'), join(here, 'web')].find((p) => existsSync(join(p, 'index.html')));
  if (webDist && existsSync(join(webDist, 'index.html'))) {
    // index.html is served by hand so link previews get an absolute og:image for this host.
    const indexFile = join(webDist, 'index.html');
    const serveIndex = (req: FastifyRequest, reply: FastifyReply) => {
      const host = /^[A-Za-z0-9.:-]+$/.test(req.host) ? req.host : 'localhost';
      const html = readFileSync(indexFile, 'utf8').replace('content="/og.png"', `content="${req.protocol}://${host}/og.png"`);
      return reply.type('text/html; charset=utf-8').header('cache-control', 'no-cache').send(html);
    };
    await app.register(fastifyStatic, {
      root: webDist,
      wildcard: true,
      index: false,
      setHeaders(res, path) {
        // @fastify/static hands us either a raw ServerResponse or a FastifyReply depending on version.
        const r = res as unknown as { setHeader?: (k: string, v: string) => void; header?: (k: string, v: string) => void };
        const set = (k: string, v: string) => (r.setHeader ? r.setHeader(k, v) : r.header?.(k, v));
        set('cache-control', /[\\/]assets[\\/]/.test(path) ? 'public, max-age=31536000, immutable' : 'no-cache');
      },
    });
    app.get('/', serveIndex);
    app.get('/index.html', serveIndex);
    app.setNotFoundHandler((req, reply) => {
      if (req.method === 'GET' && !req.url.startsWith('/api') && !req.url.startsWith('/ws')) return serveIndex(req, reply);
      return reply.code(404).send({ error: { code: 'NOT_FOUND', message: `Route ${req.method} ${req.url} not found` } });
    });
  } else {
    app.setNotFoundHandler((req, reply) => reply.code(404).send({ error: { code: 'NOT_FOUND', message: `Route ${req.method} ${req.url} not found` } }));
  }

  // --- Leader duties: simulator + AI workers -------------------------------
  const rng = config.SIM_SEED ? seededRng(config.SIM_SEED) : Math.random;
  let presenceTimer: NodeJS.Timeout | null = null;
  /** Viewers across all instances, refreshed by the presence timer; gates LLM spend. */
  const viewers = new Map<string, number>();

  function wireRunner(match: LiveMatch): SimRunner {
    const runner = new SimRunner(match, store, bus, { intervalMs: config.BALL_INTERVAL_MS, formatOvers: config.FORMAT_OVERS, rng, log: app.log, maxPauseMs: config.SIM_AUTOSTART ? config.SIM_MAX_PAUSE_MS : 0 });
    const commentary = new CommentaryWorker(llm, async (out, ball) => {
      await store.setCommentary(ball.matchId, ball.seq, out.text, out.source === 'llm');
      await bus.publish(ball.matchId, { type: 'commentary', matchId: ball.matchId, seq: ball.seq, text: out.text, ai: out.source === 'llm' });
    }, new CommentaryBudget(() => viewers.get(match.id) ?? hub.count(match.id)));
    runner.onBall((e) => commentary.enqueue(e.ball, milestonesFor(e.before, e.after, e.ball).map((m) => m.text)));
    runner.onCycleEnd((cycle) => ctx.predictions.voidCycle(match.id, cycle));
    runner.onBall(async (e) => {
      const { ball } = e;
      if (e.overCompleted) {
        const r = await ctx.predictions.scoreOver(ball.matchId, ball.cycle, e.overCompleted.innings, e.overCompleted.over);
        await bus.publish(ball.matchId, { type: 'over_scored', matchId: ball.matchId, cycle: ball.cycle, innings: e.overCompleted.innings, over: e.overCompleted.over, runs: r.runs, bucket: r.bucket });
        if (e.inningsCompleted) await ctx.predictions.voidUnplayed(ball.matchId, ball.cycle, e.inningsCompleted, ball.over);
        const entries = await ctx.predictions.leaderboard(ball.matchId, { limit: 20 });
        await bus.publish(ball.matchId, { type: 'leaderboard', matchId: ball.matchId, entries });
      }
    });
    runner.onBall(async (e) => {
      if (!e.inningsCompleted) return;
      const s = await summariseInnings(e.after, e.inningsCompleted, llm, (viewers.get(match.id) ?? hub.count(match.id)) > 0);
      const summary = { matchId: e.ball.matchId, cycle: e.ball.cycle, innings: e.inningsCompleted, summary: s.summary, highlights: s.highlights, ts: Date.now(), source: s.source };
      await ctx.summaries.save(summary, s.source);
      await bus.publish(e.ball.matchId, { type: 'innings_summary', ...summary });
    });
    runner.onBall(async (e) => {
      if (!e.ball.wicketKind) return;
      await ctx.push.notifyWicket(e.ball, `WICKET! ${e.ball.playerOut} departs`);
    });
    return runner;
  }

  async function becomeLeader() {
    for (const m of matches.values()) {
      let r = runners.get(m.id);
      if (!r) {
        r = wireRunner(m);
        runners.set(m.id, r);
      }
      await r.init();
      if (config.SIM_ENABLED && config.SIM_AUTOSTART) r.start();
    }
    presenceTimer = setInterval(async () => {
      for (const m of matches.values()) {
        const n = await bus.totalPresence(m.id).catch(() => hub.count(m.id));
        viewers.set(m.id, n);
        await bus.publish(m.id, { type: 'presence', matchId: m.id, viewers: n }).catch(() => {});
      }
    }, 5000);
    presenceTimer.unref();
  }

  function stepDown() {
    for (const r of runners.values()) r.stop();
    if (presenceTimer) clearInterval(presenceTimer);
  }

  async function start(): Promise<string> {
    await migrate(db);
    await ctx.push.init();
    if (config.ADMIN_EMAIL && config.ADMIN_PASSWORD) await ctx.users.ensureAdmin(config.ADMIN_EMAIL, config.ADMIN_PASSWORD, config.ADMIN_NAME);
    await store.ensureMatch(DEMO_MATCH_ID, 'Krikbuzz Live: Demo League');
    for (const row of await store.listMatches()) {
      const m = new LiveMatch(row.id, row.title, store);
      await m.load();
      matches.set(row.id, m);
    }
    const address = await app.listen({ port: config.PORT, host: config.HOST });
    hub.attach(app.server);
    if (config.SIM_ENABLED) {
      ctx.leader = new Leader(config.DATABASE_URL, (isLeader) => void (isLeader ? becomeLeader() : stepDown()), app.log);
      await ctx.leader.start();
      // Wait briefly for the first cycle so the first requests see a ready match.
      for (let i = 0; i < 40 && [...matches.values()].some((m) => !m.ready); i++) await new Promise((r) => setTimeout(r, 50));
    }
    app.log.info({ address, instance: config.INSTANCE_ID, bus: bus.kind, llm: llm.providerNames }, 'krikbuzz live up');
    return address;
  }

  async function stop() {
    stepDown();
    await ctx.leader?.stop();
    await hub.close();
    await app.close();
    await bus.close();
    await db.end();
  }

  return { app, ctx, start, stop };
}
