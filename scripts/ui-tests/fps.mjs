import { createRequire } from 'node:module'; import { readFileSync } from 'node:fs';
const require = createRequire(import.meta.url); const { chromium } = require('playwright');
const save = readFileSync('docs/testlagring/ui15.json', 'utf8');
const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true });
await ctx.addInitScript(([s]) => { if (!sessionStorage.getItem('x')) { sessionStorage.setItem('x','1'); localStorage.clear(); localStorage.setItem('bg-tutorial-done','1'); localStorage.setItem('bg-city-v2', s); } }, [save]);
const p = await ctx.newPage(); await p.goto('http://localhost:8787'); await p.waitForSelector('[data-go="continue"]',{timeout:90000});
await p.tap('[data-go="continue"]'); await p.waitForSelector('#view canvas'); await p.waitForTimeout(3000);
const measure = () => p.evaluate(() => new Promise((res) => { const ts = []; let last = performance.now(); const end = last + 5000; const f = (t) => { ts.push(t - last); last = t; if (t < end) requestAnimationFrame(f); else { ts.sort((a, c) => a - c); res({ fps: +(ts.length / 5).toFixed(1), median: +ts[ts.length >> 1].toFixed(1), p95: +ts[Math.floor(ts.length * 0.95)].toFixed(1) }); } }; requestAnimationFrame(f); }));
const out = {};
for (const [name, setup] of [
  ['normal zoom, city life', () => { const g = window.bg.game; g.renderer.ambient.calm = false; const Z = g.renderer.zoomLevels(); g.renderer.zoomAt(Z.normal / g.renderer.zoom, 422, 195); }],
  ['normal zoom, calm', () => { const g = window.bg.game; g.renderer.ambient.calm = true; }],
  ['full zoom out, city life', () => { const g = window.bg.game; g.renderer.ambient.calm = false; const Z = g.renderer.zoomLevels(); g.renderer.zoomAt(Z.overview / g.renderer.zoom, 422, 195); }],
  ['full zoom out, calm', () => { const g = window.bg.game; g.renderer.ambient.calm = true; }],
]) { await p.evaluate(setup); await p.waitForTimeout(800); out[name] = await measure(); }
console.log(JSON.stringify(out, null, 1));
console.log(await p.evaluate(() => navigator.hardwareConcurrency + ' cores; ' + (document.createElement('canvas').getContext('webgl')?.getParameter(0x1F01) ?? 'no webgl')));
await b.close();
