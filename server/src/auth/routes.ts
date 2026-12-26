import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Ctx } from '../ctx.js';
import { conflict, unauthorized, notFound } from '../lib/errors.js';
import { parse } from '../lib/validate.js';
import { requireUser } from './guard.js';
import { signToken } from './tokens.js';

const signupSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(8, 'must be at least 8 characters').max(128),
  name: z.string().trim().min(1).max(40),
});
const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1).max(128),
});

export async function authRoutes(app: FastifyInstance, ctx: Ctx) {
  // Generous per IP (a load test may sign up many fans from one machine), strict per account for login.
  const rl = { config: { rateLimit: { max: 300, timeWindow: '1 minute' } } };
  const loginRl = {
    config: {
      rateLimit: {
        max: 10,
        timeWindow: '1 minute',
        hook: 'preHandler' as const, // after body parsing, so the key can include the email
        keyGenerator: (r: FastifyRequest) => `${r.ip}|${String((r.body as { email?: unknown } | undefined)?.email ?? '').toLowerCase()}`,
      },
    },
  };
  const issue = (u: { id: string; role: 'fan' | 'admin'; name: string }) =>
    signToken({ sub: u.id, role: u.role, name: u.name }, ctx.config.JWT_SECRET, ctx.config.JWT_TTL);

  app.post('/api/auth/signup', rl, async (req, reply) => {
    const body = parse(signupSchema, req.body);
    // Role is never taken from the request: everyone signs up as a fan.
    const user = await ctx.users.create(body.email, body.password, body.name, 'fan');
    if (!user) throw conflict('EMAIL_TAKEN', 'An account with that email already exists');
    reply.code(201);
    return { token: issue(user), user };
  });

  app.post('/api/auth/login', loginRl, async (req) => {
    const body = parse(loginSchema, req.body);
    const user = await ctx.users.verify(body.email, body.password);
    if (!user) throw unauthorized('Invalid email or password');
    return { token: issue(user), user };
  });

  app.get('/api/auth/me', async (req) => {
    const a = requireUser(req);
    const user = await ctx.users.byId(a.sub);
    if (!user) throw notFound('User no longer exists');
    return { user };
  });
}
