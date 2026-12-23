// Visual check: screenshots of the app at mobile and desktop sizes.
// Usage: node scripts/shots.mjs [baseUrl] [outDir]
import { chromium } from 'playwright';

const base = process.argv[2] ?? 'http://localhost:8080';
const out = process.argv[3] ?? '.';
const browser = await chromium.launch();

async function shoot(name, viewport, fn) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2, colorScheme: 'dark' });
  const page = await ctx.newPage();
  page.on('console', (m) => m.type() === 'error' && console.log(`[${name}] console:`, m.text()));
  page.on('pageerror', (e) => console.log(`[${name}] pageerror:`, e.message));
  await page.goto(base, { waitUntil: 'networkidle' });
  await page.waitForTimeout(2500);
  if (fn) await fn(page).catch((e) => console.log(`[${name}] step failed:`, e.message.split('\n')[0]));
  await page.screenshot({ path: `${out}/${name}.png`, fullPage: false });
  await ctx.close();
}

const email = `shot${Date.now()}@test.dev`;
async function signIn(page) {
  await page.getByRole('button', { name: 'Sign in' }).first().click();
  await page.getByLabel('Display name').fill('Riya Sharma');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill('password123');
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.waitForTimeout(800);
}

await shoot('desktop-live', { width: 1440, height: 900 });
await shoot('mobile-live', { width: 390, height: 844 });
await shoot('mobile-predict', { width: 390, height: 844 }, async (p) => {
  await signIn(p);
  await p.getByRole('button', { name: 'Predict' }).click();
  await p.waitForTimeout(400);
  await p.getByRole('button', { name: /6-10/ }).click();
  await p.waitForTimeout(800);
});
await shoot('mobile-chat', { width: 390, height: 844 }, async (p) => {
  await p.getByRole('button', { name: 'Chat' }).click();
  await p.getByRole('button', { name: 'Sign in to chat' }).click();
  await p.getByRole('button', { name: 'Sign in', exact: true }).last().click();
  await p.getByLabel('Email').fill(email);
  await p.getByLabel('Password').fill('password123');
  await p.getByRole('button', { name: 'Sign in', exact: true }).last().click();
  await p.waitForTimeout(600);
  for (const t of ['What a start by the openers!', 'This bowler is leaking runs', 'you are a f*cking idiot']) {
    await p.getByLabel('Message', { exact: true }).fill(t);
    await p.getByRole('button', { name: 'Send message' }).click();
    await p.waitForTimeout(500);
  }
});
await shoot('mobile-ask', { width: 390, height: 844 }, async (p) => {
  await p.getByRole('button', { name: 'Sign in' }).first().click();
  await p.getByRole('button', { name: 'Sign in', exact: true }).last().click();
  await p.getByLabel('Email').fill(email);
  await p.getByLabel('Password').fill('password123');
  await p.getByRole('button', { name: 'Sign in', exact: true }).last().click();
  await p.waitForTimeout(600);
  await p.getByRole('button', { name: 'Ask', exact: true }).click();
  await p.getByRole('button', { name: 'Who is the top scorer?' }).click();
  await p.waitForTimeout(700);
  await p.getByLabel('Your question').fill("What's Kulkarni's career average?");
  await p.locator('form button[type=submit]').last().click();
  await p.waitForTimeout(700);
});
await shoot('mobile-card', { width: 390, height: 844 }, async (p) => {
  await p.getByRole('button', { name: 'Scorecard' }).click();
  await p.waitForTimeout(400);
});
await browser.close();
console.log('done');
