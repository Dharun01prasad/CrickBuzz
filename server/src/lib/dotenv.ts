import fs from 'node:fs';
import path from 'node:path';

/**
 * Minimal, forgiving .env loader for local runs (`KEY=value`, `KEY = "value"`, # comments).
 * Never overrides variables that are already set, so Docker/compose env always wins.
 */
export function loadDotEnv(files = ['.env', '../.env']): void {
  for (const f of files) {
    const file = path.resolve(process.cwd(), f);
    if (!fs.existsSync(file)) continue;
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
      if (!m) continue;
      const [, key, raw] = m;
      const value = raw.replace(/^(['"])(.*)\1$/, '$2');
      if (process.env[key] === undefined) process.env[key] = value;
    }
  }
}
