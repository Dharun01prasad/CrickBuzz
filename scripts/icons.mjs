// Renders the app icon SVG to the PNG sizes a PWA manifest needs.
import { chromium } from 'playwright';
const svg = (pad) => { const k = (22 - pad) / 22, x = (v) => 32 + (v - 32) * k; return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#F3EFE6"/><g transform="rotate(-35 32 32)"><circle cx="32" cy="32" r="${22 - pad}" fill="#B8281D"/><path d="M${x(28.6)} ${x(11.5)}C${x(27)} ${x(18.3)} ${x(27)} ${x(45.7)} ${x(28.6)} ${x(52.5)}M${x(35.4)} ${x(11.5)}C${x(37)} ${x(18.3)} ${x(37)} ${x(45.7)} ${x(35.4)} ${x(52.5)}" stroke="#FBF9F4" stroke-width="2.4" fill="none" stroke-linecap="round" stroke-dasharray="0.1 4"/></g></svg>`; };
const b = await chromium.launch();
const p = await b.newPage();
for (const [size, pad, name] of [[192, 0, 'icon-192.png'], [512, 0, 'icon-512.png'], [512, 6, 'icon-maskable-512.png']]) {
  await p.setViewportSize({ width: size, height: size });
  await p.setContent(`<style>html,body{margin:0;background:#F3EFE6}</style><img src="data:image/svg+xml;base64,${Buffer.from(svg(pad)).toString('base64')}" width="${size}" height="${size}">`);
  await p.screenshot({ path: `web/public/${name}` });
}
await b.close();
console.log('icons written');
