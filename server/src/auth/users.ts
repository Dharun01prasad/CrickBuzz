import bcrypt from 'bcryptjs';
import type { Role, UserPublic } from '@krik/shared';
import type { Db } from '../db/pool.js';

interface UserRow {
  id: string;
  email: string;
  name: string;
  role: Role;
  password_hash: string;
}

const toPublic = (r: UserRow): UserPublic => ({ id: r.id, email: r.email, name: r.name, role: r.role });

// Precomputed hash so a login for an unknown email costs the same as a wrong password.
const DUMMY_HASH = bcrypt.hashSync('timing-equaliser', 10);

export class Users {
  constructor(private db: Db) {}

  async create(email: string, password: string, name: string, role: Role = 'fan'): Promise<UserPublic | null> {
    const hash = await bcrypt.hash(password, 10);
    const r = await this.db.query<UserRow>(
      `INSERT INTO users(email, name, password_hash, role) VALUES ($1, $2, $3, $4)
       ON CONFLICT (email) DO NOTHING RETURNING *`,
      [email.toLowerCase(), name, hash, role],
    );
    return r.rows[0] ? toPublic(r.rows[0]) : null;
  }

  async verify(email: string, password: string): Promise<UserPublic | null> {
    const r = await this.db.query<UserRow>('SELECT * FROM users WHERE email = $1', [email.toLowerCase()]);
    const row = r.rows[0];
    const ok = await bcrypt.compare(password, row?.password_hash ?? DUMMY_HASH);
    return row && ok ? toPublic(row) : null;
  }

  async byId(id: string): Promise<UserPublic | null> {
    const r = await this.db.query<UserRow>('SELECT * FROM users WHERE id = $1', [id]);
    return r.rows[0] ? toPublic(r.rows[0]) : null;
  }

  /** Creates or updates the configured admin account at boot. */
  async ensureAdmin(email: string, password: string, name: string): Promise<void> {
    const hash = await bcrypt.hash(password, 10);
    await this.db.query(
      `INSERT INTO users(email, name, password_hash, role) VALUES ($1, $2, $3, 'admin')
       ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash, role = 'admin'`,
      [email.toLowerCase(), name, hash],
    );
  }
}
