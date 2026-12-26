// Accessibility audit with axe-core across the main views, at mobile and desktop sizes.
// Usage: node scripts/a11y.mjs [baseUrl]   (exits 1 on serious/critical violations)
import { chromium } from 'playwright';
import AxeBuilder from '@axe-core/playwright';

const base = process.argv[2] ?? 'http://localhost:8080';
const browser = await chromium.launch();
let serious = 0;

async function audit(name, viewport, step) {
  const ctx = await browser.newContext({ viewport, colorScheme: 'dark' });
  const page = await ctx.newPage();
  await page.goto(base, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1500);
  if (step) await step(page);
  await page.waitForTimeout(500);
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice']).analyze();
  console.log(`\n## ${name}: ${r.violations.length} violation types, ${r.passes.length} passing rules`);
  for (const v of r.violations) {
    if (v.impact === 'serious' || v.impact === 'critical') serious++;
    console.log(`- [${v.impact}] ${v.id}: ${v.help} (${v.nodes.length})`);
    for (const n of v.nodes.slice(0, 3)) console.log(`    ${n.target.join(' ')} :: ${n.failureSummary?.split('\n')[1]?.trim() ?? ''}`);
  }
  await ctx.close();
}

const tab = (label) => async (p) => p.getByRole('button', { name: label, exact: true }).first().click();
await audit('desktop live', { width: 1440, height: 900 });
await audit('desktop scorecard', { width: 1440, height: 900 }, async (p) => p.getByRole('tab', { name: 'Scorecard' }).first().click().catch(() => {}));
await audit('desktop chat', { width: 1440, height: 900 }, async (p) => p.getByRole('tab', { name: 'Chat' }).first().click().catch(() => {}));
await audit('desktop ask', { width: 1440, height: 900 }, async (p) => p.getByRole('tab', { name: 'Ask' }).first().click().catch(() => {}));
await audit('mobile live', { width: 390, height: 844 });
await audit('mobile predict', { width: 390, height: 844 }, tab('Predict'));
await audit('mobile scorecard', { width: 390, height: 844 }, tab('Scorecard'));
await audit('sign-in dialog', { width: 390, height: 844 }, async (p) => p.getByRole('button', { name: 'Sign in' }).first().click());
await browser.close();
console.log(`\nserious/critical: ${serious}`);
process.exit(serious ? 1 : 0);
