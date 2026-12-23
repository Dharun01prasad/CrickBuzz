// Renders the app icon SVG to the PNG sizes a PWA manifest needs.
import { chromium } from 'playwright';
const svg = (pad) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#0A0D0B"/><circle cx="32" cy="32" r="${22 - pad}" fill="#C8F43C"/><path d="M${18 + pad} ${23 + pad / 2}c${8 - pad / 2} 5 ${20 - pad} 5 ${28 - pad * 2} 0M${18 + pad} ${41 - pad / 2}c${8 - pad / 2}-5 ${20 - pad}-5 ${28 - pad * 2} 0" stroke="#0A0D0B" stroke-width="3.4" fill="none" stroke-linecap="round" stroke-dasharray="1 5"/></svg>`;
const b = await chromium.launch();
const p = await b.newPage();
for (const [size, pad, name] of [[192, 0, 'icon-192.png'], [512, 0, 'icon-512.png'], [512, 6, 'icon-maskable-512.png']]) {
  await p.setViewportSize({ width: size, height: size });
  await p.setContent(`<style>html,body{margin:0;background:#0A0D0B}</style><img src="data:image/svg+xml;base64,${Buffer.from(svg(pad)).toString('base64')}" width="${size}" height="${size}">`);
  await p.screenshot({ path: `web/public/${name}` });
}
await b.close();
console.log('icons written');
