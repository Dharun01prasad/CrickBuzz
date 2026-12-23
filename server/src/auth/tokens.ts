import jwt from 'jsonwebtoken';
import type { Role } from '@krik/shared';

export interface TokenClaims {
  sub: string;
  role: Role;
  name: string;
}

export function signToken(claims: TokenClaims, secret: string, ttl: string): string {
  return jwt.sign({ role: claims.role, name: claims.name }, secret, {
    subject: claims.sub,
    expiresIn: ttl as jwt.SignOptions['expiresIn'],
    algorithm: 'HS256',
  });
}

export function verifyToken(token: string, secret: string): TokenClaims | null {
  try {
    const p = jwt.verify(token, secret, { algorithms: ['HS256'] }) as jwt.JwtPayload;
    if (!p.sub || (p.role !== 'fan' && p.role !== 'admin')) return null;
    return { sub: p.sub, role: p.role, name: String(p.name ?? '') };
  } catch {
    return null;
  }
}
