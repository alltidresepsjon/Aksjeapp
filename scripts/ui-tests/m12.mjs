import { createRequire } from 'node:module'; import { readFileSync } from 'node:fs';
const require = createRequire(import.meta.url); const { chromium } = require('playwright');
const save = readFileSync(process.env.SAVE ?? 'docs/testlagring/ui8.json', 'utf8');
const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true });
await ctx.addInitScript(([s]) => { if (!sessionStorage.getItem('x')) { sessionStorage.setItem('x','1'); localStorage.clear(); localStorage.setItem('bg-tutorial-done','1'); localStorage.setItem('bg-city-v2', s); } }, [save]);
const p = await ctx.newPage(); p.on('pageerror', (e) => console.log('ERR', e.message));
const boot = async () => { await p.waitForSelector('[data-go="continue"]',{timeout:90000}); await p.tap('[data-go="continue"]'); await p.waitForSelector('#view canvas'); await p.waitForTimeout(2500); };
await p.goto('http://localhost:8787'); await boot();
const G = (f, a) => p.evaluate(f, a);
// a bar of ours a few blocks away; the truck takes 4 crates there
const s0 = await G(() => {
  const g = window.bg.game, w = window.bg.world, P = g.sess.fam;
  const tr = w.s.vehicles.find((x) => x.fam === P && x.model === 'truck');
  const bar = w.s.buildings.filter((x) => x.owner === null && x.type !== 'hq' && x.district === tr.district || x.owner === null).sort((a, c) => Math.hypot(a.door.x - tr.x, a.door.y - tr.y) - Math.hypot(c.door.x - tr.x, c.door.y - tr.y)).find((x) => Math.hypot(x.door.x - tr.x, x.door.y - tr.y) > 12 && Math.hypot(x.door.x - tr.x, x.door.y - tr.y) < 30);
  bar.owner = P; bar.racket = 'speakeasy'; bar.stock = 0; bar.shut = 0;
  const driver = w.s.units.find((u) => u.fam === P && u.loc === 'street' && !u.hero);
  w.command(P, { c: 'board', units: [driver.id], v: tr.id });
  return { tr: tr.id, bar: bar.id, driver: driver.id, d: Math.hypot(bar.door.x - tr.x, bar.door.y - tr.y) };
});
// let him board, then load 4 crates and send the truck
for (let i = 0; i < 40; i++) { await p.waitForTimeout(500); if (await G(([id]) => window.bg.world.s.vehicles.find((x) => x.id === id).seats.length > 0, [s0.tr])) break; }
await G(([t, bar]) => { const g = window.bg.game, w = window.bg.world, P = g.sess.fam; const tr = w.s.vehicles.find((x) => x.id === t); tr.cargo = 4; window.__d0 = w.s.families[P].delivered; w.command(P, { c: 'cargo', v: t, b: bar, op: 'unload' }); g.sess.setSpeed(3); }, [s0.tr, s0.bar]);
await p.waitForTimeout(1200); await G(() => { const g = window.bg.game; if (!g.sess.paused) g.sess.togglePause(); });
const mid = await G(([t]) => { const tr = window.bg.world.s.vehicles.find((x) => x.id === t); return { cargo: tr.cargo, x: tr.x, y: tr.y, d0: window.__d0 }; }, [s0.tr]);
await G(() => window.bg.game.opts.onSave());
console.log('start', s0, 'mid', mid);
await p.reload(); await boot();
const after = await G(([t]) => { const tr = window.bg.world.s.vehicles.find((x) => x.id === t); return { x: tr.x, y: tr.y, cargo: tr.cargo, order: JSON.stringify(tr.order ?? tr.dest ?? null).slice(0, 80) }; }, [s0.tr]);
await G(() => window.bg.game.sess.setSpeed(3));
let fin = null;
for (let i = 0; i < 90; i++) { await p.waitForTimeout(1000); fin = await G(([t, bar]) => { const w = window.bg.world, P = window.bg.game.sess.fam; return { cargo: w.s.vehicles.find((x) => x.id === t).cargo, stock: w.s.buildings.find((x) => x.id === bar).stock, delivered: w.s.families[P].delivered }; }, [s0.tr, s0.bar]); if (fin.cargo === 0) break; }
await p.waitForTimeout(4000);
const fin2 = await G(([bar]) => { const w = window.bg.world, P = window.bg.game.sess.fam; return { stock: w.s.buildings.find((x) => x.id === bar).stock, delivered: w.s.families[P].delivered }; }, [s0.bar]);
console.log('after load', after, 'fin', fin, 'later', fin2);
const ok = mid.cargo === 4 && after.cargo === 4 && fin.cargo === 0 && fin2.delivered - mid.d0 === 4 && fin2.stock <= 4 && fin2.stock >= 3;
console.log('12 four crates saved in the truck, delivered once after reload:', ok ? 'PASS' : 'FAIL');
await b.close();
