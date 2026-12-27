// Read-only screenshots of every screen (no sign-ups, no writes). Usage: node scripts/view.mjs [baseUrl] [outDir]
import { chromium } from 'playwright';
const base = process.argv[2] ?? 'http://localhost:5173';
const out = process.argv[3] ?? '.';
const b = await chromium.launch();
async function shot(name, vp, fn, full = false) {
  const ctx = await b.newContext({ viewport: vp, deviceScaleFactor: vp.width < 600 ? 2 : 1 });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => console.log(name, 'pageerror', e.message));
  p.on('console', (m) => m.type() === 'error' && console.log(name, 'console', m.text()));
  await p.goto(base + (fn?.path ?? '/'), { waitUntil: 'networkidle' }).catch(() => {});
  await p.waitForTimeout(3000);
  if (fn?.run) await fn.run(p).catch((e) => console.log(name, 'step', e.message.split('\n')[0]));
  await p.screenshot({ path: `${out}/${name}.png`, fullPage: full });
  await ctx.close();
}
await shot('desk', { width: 1440, height: 900 });
await shot('desk-full', { width: 1440, height: 900 }, null, true);
await shot('mob', { width: 390, height: 844 });
await shot('mob-predict', { width: 390, height: 844 }, { run: (p) => p.getByRole('button', { name: 'Predict' }).click().then(() => p.waitForTimeout(800)) });
await shot('mob-ask', { width: 390, height: 844 }, { run: (p) => p.getByRole('button', { name: 'Ask' }).click().then(() => p.waitForTimeout(800)) });
await shot('mob-card', { width: 390, height: 844 }, { run: (p) => p.getByRole('button', { name: 'Scorecard' }).click().then(() => p.waitForTimeout(800)) }, true);
await shot('desk-chat', { width: 1440, height: 900 }, { run: (p) => p.getByRole('tab', { name: 'Chat' }).click().then(() => p.waitForTimeout(800)) });
await shot('desk-auth', { width: 1440, height: 900 }, { run: (p) => p.getByRole('button', { name: 'Sign in' }).first().click().then(() => p.waitForTimeout(600)) });
await shot('status', { width: 1440, height: 900 }, { path: '/status' });
await b.close();
