// Frame times while the camera rides a fixed route over the city with every car driving (844×390, DPR 1).
// Usage: node scripts/drive-tests/fps.mjs <url> [seconds] [zoom]
import { createRequire } from 'node:module'; import { readFileSync } from 'node:fs';
const require = createRequire(import.meta.url); const { chromium } = require('playwright');
const [url = 'http://localhost:8791', secs = '10', zoom = '1'] = process.argv.slice(2);
const save = readFileSync('docs/testlagring/ui8.json', 'utf8');
const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 844, height: 390 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
await ctx.addInitScript(([s]) => { if (!sessionStorage.getItem('x')) { sessionStorage.setItem('x', '1'); localStorage.clear(); localStorage.setItem('bg-tutorial-done', '1'); localStorage.setItem('bg-city-v2', s); } }, [save]);
const p = await ctx.newPage();
await p.goto(url); await p.waitForSelector('[data-go="continue"]', { timeout: 90000 }); await p.tap('[data-go="continue"]'); await p.waitForSelector('#view canvas'); await p.waitForTimeout(2500);
const res = await p.evaluate(async ([secs, zoom]) => {
  const g = window.bg.game, w = window.bg.world, P = g.sess.fam;
  if (g.sess.paused) g.sess.togglePause();
  // every car of ours drives off to a building a few blocks away
  const cars = w.s.vehicles.filter((v) => v.fam === P && !v.dead);
  const bs = w.s.buildings.filter((x) => x.district === 0);
  cars.forEach((v, i) => { const t = bs[(i * 7) % bs.length]; if (!v.seats.length) { const u = w.s.units.find((x) => x.fam === P && x.loc === 'street'); if (u) w.board(u, v); } w.command(P, { c: 'drive', v: v.id, x: t.door.x, y: t.door.y }); });
  const home = w.byTag('foundry.hq')[0].door;
  const r = g.renderer; r.zoom = zoom;
  const times = []; let last = performance.now(); const t0 = last;
  await new Promise((done) => { const f = (now) => { times.push(now - last); last = now; const k = (now - t0) / 1000; r.centerOnTile(home.x + Math.sin(k * 0.4) * 10, home.y + Math.cos(k * 0.3) * 8); if (now - t0 < secs * 1000) requestAnimationFrame(f); else done(); }; requestAnimationFrame(f); });
  times.shift(); times.sort((a, z) => a - z);
  const q = (x) => times[Math.min(times.length - 1, Math.floor(times.length * x))];
  return { frames: times.length, fps: +(times.length / secs).toFixed(1), median: +q(0.5).toFixed(1), p95: +q(0.95).toFixed(1), cars: w.s.vehicles.filter((v) => !v.dead).length, civCars: r.ambient.walkers.filter((x) => x.car).length };
}, [+secs, +zoom]);
console.log(JSON.stringify(res));
await b.close();
