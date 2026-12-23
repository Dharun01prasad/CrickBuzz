import type { FastifyReply, FastifyRequest } from 'fastify';
import { forbidden, unauthorized } from '../lib/errors.js';
import { verifyToken, type TokenClaims } from './tokens.js';

declare module 'fastify' {
  interface FastifyRequest {
    auth: TokenClaims | null;
  }
}

export function readAuth(req: FastifyRequest, secret: string): TokenClaims | null {
  const h = req.headers.authorization;
  if (!h || !h.toLowerCase().startsWith('bearer ')) return null;
  return verifyToken(h.slice(7).trim(), secret);
}

export function requireUser(req: FastifyRequest): TokenClaims {
  if (!req.auth) throw unauthorized();
  return req.auth;
}

export function requireAdmin(req: FastifyRequest): TokenClaims {
  const a = requireUser(req);
  if (a.role !== 'admin') throw forbidden('Admin role required');
  return a;
}

export type Handler = (req: FastifyRequest, reply: FastifyReply) => unknown;
