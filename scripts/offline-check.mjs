// PWA check: load once, go offline, reload, and confirm the cached scorecard still renders.
// Usage: node scripts/offline-check.mjs [baseUrl] [screenshot.png]   (exits 1 if the offline scorecard does not render)
import { chromium } from 'playwright';
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
const page = await ctx.newPage();
page.on('pageerror', (e) => console.log('pageerror', e.message));
await page.goto(process.argv[2] ?? 'http://localhost:8080', { waitUntil: 'networkidle' });
await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
await page.waitForTimeout(3000);
console.log('sw controlled:', await page.evaluate(() => !!navigator.serviceWorker.controller));
await page.reload({ waitUntil: 'networkidle' });
await page.waitForTimeout(2000);
const controlled = await page.evaluate(() => !!navigator.serviceWorker.controller);
console.log('controlled after reload:', controlled);
await ctx.setOffline(true);
await page.reload({ waitUntil: 'domcontentloaded' }).catch((e) => console.log('reload err', e.message));
await page.waitForTimeout(3000);
const text = await page.locator('body').innerText();
console.log('offline body sample:', text.replace(/\s+/g, ' ').slice(0, 300));
await page.getByRole('button', { name: 'Scorecard', exact: true }).first().click().catch((e) => console.log('tab', e.message.split('\n')[0]));
await page.waitForTimeout(800);
await page.screenshot({ path: process.argv[3] ?? 'offline.png' });
await browser.close();
const ok = controlled && /showing the last scorecard/i.test(text) && /\d+\/\d+/.test(text);
console.log(ok ? 'RESULT: PASS (service worker served the app; cached scorecard shown offline)' : 'RESULT: FAIL');
process.exit(ok ? 0 : 1);
