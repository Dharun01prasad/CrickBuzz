import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { loadDotEnv } from './lib/dotenv.js';

loadDotEnv();

const config = loadConfig();
const { start, stop, app } = await buildApp(config);

let stopping = false;
async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  app.log.info({ signal }, 'shutting down');
  const t = setTimeout(() => process.exit(1), 10_000);
  t.unref();
  await stop().catch(() => {});
  process.exit(0);
}
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

try {
  await start();
} catch (e) {
  app.log.error({ err: e }, 'failed to start');
  process.exit(1);
}
