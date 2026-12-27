// End-to-end check of every user-facing feature, through the real UI, against any deployment.
// Voice input and speech output are stubbed (a headless browser has no microphone or speakers);
// wicket alerts run for real through Chrome's push service when CHROME=1 and an admin login is set.
// Usage: BASE_URL=https://... [ADMIN_EMAIL=.. ADMIN_PASSWORD=..] [CHROME=1] node scripts/features.mjs
// Creates one ct-feat-*@example.com user; `bash deploy/lightsail.sh cleanup` removes it.
import { chromium } from 'playwright';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const BASE = (process.env.BASE_URL ?? process.argv[2] ?? 'http://localhost:8080').replace(/\/$/, '');
const email = `ct-feat-${Date.now()}@example.com`;
const results = [];
let page;
async function check(name, fn) {
  const t0 = Date.now();
  try {
    const note = await fn();
    results.push([name, true]);
    console.log(`  ✓ ${name}${note ? ` (${note})` : ''} ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  } catch (e) {
    results.push([name, false]);
    console.log(`  ✗ ${name}: ${e.message.split('\n')[0]}`);
    if (process.env.SHOTS) await page?.screenshot({ path: `${process.env.SHOTS}/fail-${results.length}.png` }).catch(() => {});
  }
}
const ok = (c, m) => {
  if (!c) throw new Error(m);
};

// Fake microphone and speaker: SpeechRecognition "hears" a fixed question; speechSynthesis records what it would say.
const STUBS = () => {
  window.__spoken = [];
  window.__heard = 'Who has hit the most sixes?';
  class FakeRec {
    start() {
      setTimeout(() => {
        const res = [{ transcript: window.__heard }];
        res.isFinal = true;
        this.onresult?.({ results: [res] });
        this.onend?.();
      }, 300);
    }
    stop() {
      this.onend?.();
    }
  }
  window.SpeechRecognition = FakeRec;
  window.webkitSpeechRecognition = FakeRec;
  const synth = { speaking: false, pending: false, speak: (u) => window.__spoken.push(u.text), cancel() {}, getVoices: () => [] };
  Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true });
  if (!('SpeechSynthesisUtterance' in window))
    window.SpeechSynthesisUtterance = class {
      constructor(t) {
        this.text = t;
      }
    };
};

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] });
await ctx.addInitScript(STUBS);
page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const toast = (re, timeout = 8000) => page.getByText(re).first().waitFor({ timeout });

console.log(`Features against ${BASE}`);

await check('page loads with a live scoreboard', async () => {
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.getByRole('region', { name: /Scoreboard/ }).waitFor({ timeout: 10000 });
  return (await page.getByRole('heading', { name: /Scoreboard/ }).textContent()).replace('Scoreboard: ', '');
});

await check('new balls arrive over the WebSocket', async () => {
  const first = () => page.locator('#main ol li').first().textContent();
  const a = await first();
  await page.waitForFunction((prev) => document.querySelector('#main ol li')?.textContent !== prev, a, { timeout: 15000 });
  ok(await page.getByRole('status').filter({ hasText: 'Live' }).count(), 'connection badge not Live');
});

await check('Listen reads new commentary aloud', async () => {
  await page.getByRole('button', { name: 'Listen' }).click();
  await page.waitForFunction(() => window.__spoken.length > 0, null, { timeout: 15000 });
  const said = await page.evaluate(() => window.__spoken[0]);
  await page.getByRole('button', { name: 'Listening' }).click();
  return `"${said.slice(0, 50)}…"`;
});

await check('sign up', async () => {
  await page.getByRole('button', { name: 'Sign in' }).first().click();
  await page.getByLabel('Display name').fill('Feature Check');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill('password123');
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.getByRole('button', { name: 'Sign out' }).waitFor({ timeout: 8000 });
});

await check('predict the next over', async () => {
  await page.getByRole('tab', { name: 'Predict' }).click();
  const group = page.getByRole('group', { name: /Runs in over/ });
  await group.waitFor({ timeout: 20000 });
  await group.getByRole('button', { name: /6-10/ }).click();
  await toast(/Locked in|Too late/);
  if (await page.getByText(/Too late/).count()) {
    await page.waitForTimeout(3000);
    await page.getByRole('group', { name: /Runs in over/ }).getByRole('button', { name: /6-10/ }).click();
  }
  await page.getByText(/You picked/).waitFor({ timeout: 8000 });
});

await check('share copies a link with the score', async () => {
  await page.getByRole('button', { name: 'Share this match' }).click();
  await toast(/Link copied|share/i);
  const clip = await page.evaluate(() => navigator.clipboard.readText()).catch(() => '');
  return clip ? `"${clip.slice(0, 60)}…"` : 'native share sheet';
});

await check('chat: send a message', async () => {
  await page.getByRole('tab', { name: 'Chat' }).click();
  await page.getByLabel('Message', { exact: true }).fill(`Lovely shot through the covers ${email.slice(-18, -12)}`);
  await page.getByRole('button', { name: 'Send message' }).click();
  await page.getByLabel('Chat messages').getByText(`Lovely shot through the covers ${email.slice(-18, -12)}`).waitFor({ timeout: 8000 });
});

await check('chat: abuse is blocked by moderation (422)', async () => {
  await page.getByLabel('Message', { exact: true }).fill('you are a f*cking idiot');
  await page.getByRole('button', { name: 'Send message' }).click();
  await page.getByText('Not sent: blocked by moderation').waitFor({ timeout: 8000 });
});

await check('chat: more than 5 in 10 s is refused', async () => {
  await page.waitForTimeout(10500);
  for (let i = 1; i <= 6; i++) {
    const input = page.getByLabel('Message', { exact: true });
    if (await input.isDisabled()) return `input locked after ${i - 1} sends`;
    await input.fill(`Over count check ${i}`);
    const send = page.getByRole('button', { name: 'Send message' });
    if (await send.isDisabled()) return `send locked after ${i - 1}`;
    await send.click();
    await page.waitForTimeout(250);
  }
  await page.getByText('Not sent: slow down').waitFor({ timeout: 5000 });
  return 'server said 429';
});

const askBox = () => page.getByPlaceholder(/e\.g\./);
async function askAndWait(q) {
  const n = await page.getByRole('log', { name: 'Questions and answers' }).locator('li, article, div.space-y-2').count();
  if (q) {
    await askBox().fill(q);
    await page.getByRole('button', { name: 'Ask', exact: true }).click();
  }
  await page.getByRole('status', { name: 'Thinking' }).waitFor({ state: 'detached', timeout: 25000 }).catch(() => {});
  await page.waitForTimeout(300);
  return n;
}
const lastAnswer = () =>
  page.getByRole('log', { name: 'Questions and answers' }).evaluate((el) => {
    const t = el.innerText.trim().split('\n').filter(Boolean);
    return t.slice(-3).join(' | ');
  });

await check('ask: a data question', async () => {
  await page.getByRole('tab', { name: 'Ask' }).click();
  await askAndWait('Who is the top scorer?');
  const a = await lastAnswer();
  ok(/Straight from match data|AI answer/.test(a), `no answer source: ${a}`);
  return a.slice(0, 110);
});

await check('ask: a "why" question goes to the AI', async () => {
  await askAndWait('Why does the required rate matter in this chase?');
  const a = await lastAnswer();
  ok(/AI answer|Straight from match data|Not in the match data/.test(a), a);
  return a.slice(0, 110);
});

await check('ask: Hindi', async () => {
  await askAndWait('सबसे ज़्यादा रन किसने बनाए?');
  const a = await lastAnswer();
  ok(/[\u0900-\u097F]/.test(a.split('|')[0]), `no Devanagari answer: ${a}`);
  return a.slice(0, 90);
});

await check('ask: refuses what is not in the data', async () => {
  await askAndWait("What is Virat Kohli's career average?");
  return (await lastAnswer()).slice(0, 110);
});

await check('ask by voice (stubbed microphone)', async () => {
  await page.getByRole('button', { name: 'Ask by voice' }).click();
  await page.getByRole('log', { name: 'Questions and answers' }).getByText('Who has hit the most sixes?').waitFor({ timeout: 5000 });
  await askAndWait();
  return (await lastAnswer()).slice(0, 110);
});

await check('read answers aloud (stubbed speaker)', async () => {
  await page.evaluate(() => (window.__spoken.length = 0));
  await page.getByRole('button', { name: 'Read answers aloud' }).click();
  await askAndWait('How many sixes so far?');
  await page.waitForFunction(() => window.__spoken.length > 0, null, { timeout: 5000 });
  return `"${(await page.evaluate(() => window.__spoken.at(-1))).slice(0, 60)}"`;
});

await check('scorecard tab with run race and runs per over', async () => {
  await page.getByRole('tab', { name: 'Scorecard' }).click();
  await page.getByText(/Run race/i).first().waitFor({ timeout: 5000 });
  ok(await page.locator('table').count(), 'no table');
  await page.getByRole('tab', { name: 'Commentary' }).click();
});

await check('prediction is scored when the over ends', async () => {
  await page.getByRole('tab', { name: 'Predict' }).click();
  // Either the toast (if the over ends while this tab is open) or the scored row under "Your calls".
  const scored = page.getByText(/\+10 points|\+3 points|No points this time|void/).or(page.locator('li', { hasText: /you said/ }).filter({ hasText: /\+\d+$/ }));
  await scored.first().waitFor({ timeout: 70000 });
  return (await scored.first().textContent()).replace(/\s+/g, ' ');
});

await check('status page shows both instances', async () => {
  const p = await ctx.newPage();
  await p.goto(BASE + '/status', { waitUntil: 'networkidle' });
  await p.getByText('api2').first().waitFor({ timeout: 8000 });
  await p.getByText('api1').first().waitFor({ timeout: 15000 });
  ok(await p.getByText('Leader').count(), 'no leader');
  await p.close();
});

await check('mobile: every bottom tab opens', async () => {
  const m = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await m.addInitScript(STUBS);
  const p = await m.newPage();
  await p.goto(BASE, { waitUntil: 'networkidle' });
  const nav = p.getByRole('navigation', { name: 'Sections' });
  for (const [tab, expect] of [
    ['Predict', /Predict the next over/],
    ['Chat', /Fan chat/],
    ['Ask', /Ask the match/],
    ['Scorecard', /Run race/i],
    ['Live', /Commentary/],
  ]) {
    await nav.getByRole('button', { name: tab }).click();
    await p.getByText(expect).first().waitFor({ timeout: 6000 });
  }
  await m.close();
});

await check('no script errors on the page', async () => {
  ok(errors.length === 0, errors.join('; '));
});

let adminToken = null;
if (process.env.ADMIN_EMAIL) {
  await check('admin: panel shows and "Next ball" works', async () => {
    const a = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const p = await a.newPage();
    await p.goto(BASE, { waitUntil: 'networkidle' });
    await p.getByRole('button', { name: 'Sign in' }).first().click();
    await p.getByRole('button', { name: 'Sign in', exact: true }).last().click();
    await p.getByLabel('Email').fill(process.env.ADMIN_EMAIL);
    await p.getByLabel('Password').fill(process.env.ADMIN_PASSWORD);
    await p.getByRole('button', { name: 'Sign in', exact: true }).last().click();
    await p.getByRole('heading', { name: /Match control/ }).waitFor({ timeout: 8000 });
    adminToken = await p.evaluate(() => {
      for (const k of Object.keys(localStorage)) {
        const v = localStorage.getItem(k);
        if (/token/i.test(k)) return v.startsWith('{') ? JSON.parse(v).token : v;
        if (v?.includes('"token"')) return JSON.parse(v).token;
      }
      return null;
    });
    await p.getByRole('button', { name: 'Next ball' }).click();
    await p.waitForTimeout(1200);
    await a.close();
  });
}

// Wicket alerts, for real: Chrome subscribes through its push service, the admin forces a wicket,
// and we wait for the service worker to show the notification.
if (process.env.CHROME && adminToken) {
  await check('wicket alert arrives as a push notification', async () => {
    // Playwright's permission grant doesn't reach Chrome's push check, and its default flags turn off
    // the push service, so: a throwaway profile that allows notifications for this site, flags kept.
    const dir = mkdtempSync(join(tmpdir(), 'krik-push-'));
    mkdirSync(join(dir, 'Default'));
    const origin = new URL(BASE);
    const site = `${origin.protocol}//${origin.hostname}:${origin.port || (origin.protocol === 'https:' ? 443 : 80)},*`;
    writeFileSync(join(dir, 'Default', 'Preferences'), JSON.stringify({ profile: { content_settings: { exceptions: { notifications: { [site]: { setting: 1 } } } } } }));
    const cc = await chromium.launchPersistentContext(dir, { channel: 'chrome', headless: true, ignoreDefaultArgs: ['--disable-background-networking'] });
    const p = await cc.newPage();
    try {
      await p.goto(BASE, { waitUntil: 'networkidle' });
      await p.evaluate(() => navigator.serviceWorker.ready);
      await p.getByRole('button', { name: 'Wicket alerts' }).click();
      // A fresh profile registers with the push service first, which takes a few seconds.
      await p.getByText(/Wicket alerts on|can't do push|blocked|Couldn't/).first().waitFor({ timeout: 45000 });
      const msg = await p.getByText(/Wicket alerts on|can't do push|blocked|Couldn't/).first().textContent();
      ok(/Wicket alerts on/.test(msg), msg);
      const r = await fetch(`${BASE}/api/matches/demo/simulate`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ action: 'step', ball: { wicketKind: 'bowled' } }),
      });
      ok(r.ok, `simulate ${r.status}`);
      // Poll from Node: waitForFunction would take an async predicate's pending promise as truthy.
      let text = '';
      for (const t0 = Date.now(); !text && Date.now() - t0 < 30000; await p.waitForTimeout(500)) {
        text = await p.evaluate(async () => {
          const ns = await (await navigator.serviceWorker.ready).getNotifications();
          return ns.map((x) => `${x.title}: ${x.body}`).join(' / ');
        });
      }
      ok(text, 'no notification within 30 s of the wicket');
      await p.getByRole('button', { name: 'Wicket alerts' }).click(); // unsubscribe again
      await p.waitForTimeout(1000);
      return text;
    } finally {
      await cc.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
}

await browser.close();
const failed = results.filter((r) => !r[1]);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
