// Renders web/public/og.png, the 1200x630 link-preview card, in the app's paper-and-ink style.
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
const font = (p) => readFileSync(new URL(`../node_modules/@fontsource-variable/${p}`, import.meta.url)).toString('base64');
const html = `<style>
@font-face{font-family:N;src:url(data:font/woff2;base64,${font('newsreader/files/newsreader-latin-opsz-normal.woff2')})}
@font-face{font-family:A;src:url(data:font/woff2;base64,${font('archivo/files/archivo-latin-wdth-normal.woff2')})}
*{margin:0;box-sizing:border-box}
body{width:1200px;height:630px;background:#f3efe6;color:#191814;font-family:A;padding:64px 72px;display:flex;flex-direction:column}
.top{display:flex;align-items:center;gap:18px;border-bottom:2px solid #191814;padding-bottom:26px}
.brand{font-family:N;font-weight:700;font-size:54px;letter-spacing:-.01em}
.live{font-weight:600;font-size:18px;letter-spacing:.08em;color:#b8281d}
h1{font-family:N;font-weight:600;font-size:72px;line-height:1.02;letter-spacing:-.02em;margin-top:44px;max-width:900px}
p{font-size:27px;color:#545047;margin-top:22px;max-width:960px;line-height:1.35}
.row{margin-top:auto;display:flex;gap:12px}
.c{width:52px;height:52px;border-radius:50%;display:flex;align-items:center;justify-content:center;font:700 22px ui-monospace,monospace;border:2px solid #bfb39c;background:#e3dccb}
</style>
<div class="top"><svg width="58" height="58" viewBox="0 0 64 64"><g transform="rotate(-35 32 32)"><circle cx="32" cy="32" r="24" fill="#b8281d"/><path d="M28.4 9.5c-1.8 7.4-1.8 37.6 0 45M35.6 9.5c1.8 7.4 1.8 37.6 0 45" stroke="#fbf9f4" stroke-width="2.6" fill="none" stroke-linecap="round" stroke-dasharray="0.1 4.4"/></g></svg>
<span class="brand">Krikbuzz</span><span class="live">LIVE</span></div>
<h1>Ball by ball, as it happens.</h1>
<p>Live scores over WebSockets, over-by-over predictions with a leaderboard, moderated fan chat, and an AI that answers only from the match data.</p>
<div class="row"><span class="c">1</span><span class="c" style="background:#1d4fbd;border-color:#1d4fbd;color:#fff">4</span><span class="c">·</span><span class="c" style="background:#1c6641;border-color:#1c6641;color:#fbf9f4">6</span><span class="c" style="background:#b8281d;border-color:#b8281d;color:#fff">W</span><span class="c">2</span></div>`;
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1200, height: 630 } });
await p.setContent(html);
await p.waitForTimeout(300);
await p.screenshot({ path: 'web/public/og.png' });
await b.close();
console.log('og.png written');
