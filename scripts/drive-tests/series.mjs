// Numbered picture series of the same drive (start, corner, queue, parking, getting out), 844×390, 1×.
// Usage: node scripts/drive-tests/series.mjs <url> <outdir> [frames]
// The game is paused and stepped 3 ticks (0.3 s game time) between pictures, so every run shows the same moments.
import { createRequire } from 'node:module'; import { readFileSync, mkdirSync } from 'node:fs';
const require = createRequire(import.meta.url); const { chromium } = require('playwright');
const [url = 'http://localhost:8790', out = 'screenshots/drive', frames = '60'] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const save = readFileSync('docs/testlagring/ui8.json', 'utf8');
const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 844, height: 390 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
await ctx.addInitScript(([s, dbg]) => { if (!sessionStorage.getItem('x')) { sessionStorage.setItem('x', '1'); localStorage.clear(); localStorage.setItem('bg-tutorial-done', '1'); localStorage.setItem('bg-city-v2', s); localStorage.setItem('bg-calm', '1'); if (dbg) localStorage.setItem('bg-debug-drive', '1'); } }, [save, process.env.DEBUG === '1']);
const p = await ctx.newPage(); p.on('pageerror', (e) => console.log('ERR', e.message));
await p.goto(url); await p.waitForSelector('[data-go="continue"]', { timeout: 90000 }); await p.tap('[data-go="continue"]'); await p.waitForSelector('#view canvas'); await p.waitForTimeout(2500);
const setup = await p.evaluate(() => {
  const g = window.bg.game, w = window.bg.world, P = g.sess.fam;
  if (!g.sess.paused) g.sess.togglePause();
  const b0 = w.byTag('foundry.hq')[0];
  // the shop: two blocks off, not on the bakery's street (needs corners)
  const start0 = w.pf.nearestWalkable({ x: b0.door.x + 3, y: b0.door.y });
  // the shop: round the first corner west of the bakery, a few doors up the side street (a corner, then parking)
  const shop = w.s.buildings.filter((b) => b.type !== 'hq' && (b.side === 'E' || b.side === 'W') && b.door.y < start0.y - 2 && b.door.y > start0.y - 7 && b.door.x < start0.x - 4)
    .sort((a, z) => (start0.x - a.door.x) - (start0.x - z.door.x) || a.id - z.id)[0];
  // our cars: a sedan for Nico, a truck in front of him (it turns off), a parked roadster at the shop
  const cars = w.s.vehicles.filter((v) => v.fam === P);
  for (const u of w.s.units) if (u.loc === 'car') w.unboard(u);
  const start = start0;
  const sedan = cars.find((v) => v.model === 'sedan') ?? cars[0];
  const truck = cars.find((v) => v.model === 'truck') ?? cars[1];
  const park = cars.find((v) => v !== sedan && v !== truck);
  const route = w.pf.findRoad(start, shop.door);
  sedan.x = start.x; sedan.y = start.y; sedan.path = []; sedan.route = null; sedan.spd = 0; delete sedan.hd; delete sedan.drv;
  const crew = w.s.units.filter((u) => u.fam === P && u.loc === 'street');
  const nico = crew.find((u) => u.hero) ?? crew[0];
  const mates = crew.filter((u) => u !== nico).slice(0, 2);
  w.board(nico, sedan); for (const m of mates) w.board(m, sedan);
  if (truck) {
    const a = route[0];
    truck.x = a.x + (route[1].x > a.x ? 2.5 : route[1].x < a.x ? -2.5 : 0); truck.y = a.y + (route[1].y > a.y ? 2.5 : route[1].y < a.y ? -2.5 : 0);
    truck.path = []; truck.route = null; truck.spd = 0; delete truck.hd; delete truck.drv;
    const drv = crew.filter((u) => u !== nico && !mates.includes(u))[0];
    if (drv) w.board(drv, truck);
    // straight on past Nico's first corner
    const c = route[1] ?? route[0], d = { x: Math.sign(c.x - a.x), y: Math.sign(c.y - a.y) };
    w.command(P, { c: 'drive', v: truck.id, x: c.x + d.x * 10, y: c.y + d.y * 10 });
  }
  if (park) { const q = shop.door; park.x = q.x + 1.6; park.y = q.y; park.path = []; park.route = null; park.spd = 0; for (const id of [...park.seats]) w.unboard(w.unit(id)); }
  window.__drv = { crew: [nico.id, ...mates.map((m) => m.id)], shop: shop.id, newOrder: !!w.driveTo };
  // new build: one order for the whole trip (drive, park, get out, extort); old build: drive, then get out on arrival
  let err = w.driveTo ? w.command(P, { c: 'act', units: window.__drv.crew, b: shop.id, act: 'extort' }) : 'old';
  if (err) { window.__drv.newOrder = false; err = w.command(P, { c: 'drive', v: sedan.id, x: shop.door.x, y: shop.door.y }); }
  const mx = (start.x + shop.door.x) / 2, my = (start.y + shop.door.y) / 2;
  g.renderer.centerOnTile(mx, my); g.renderer.setCamera(g.renderer.camX, g.renderer.camY, 1.25); g.renderer.centerOnTile(mx, my);
  g.sel.clear(); g.selVehicle = sedan.id; window.__sedan = sedan.id; window.__cam = { x: mx, y: my };
  return { sedan: sedan.id, shop: shop.name, start, door: shop.door, err };
});
console.log(JSON.stringify(setup));
await p.addStyleTag({ content: '#paused{display:none!important}' });
await p.evaluate((s) => { window.__step = s; }, +(process.env.STEP ?? 3));
const n = +frames;
const log = [];
for (let i = 0; i < n; i++) {
  await p.evaluate(([follow]) => { const r = window.bg.game.renderer; const v = window.bg.world.s.vehicles.find((x) => x.id === window.__sedan); r.zoom = follow ? 1.5 : 1.1; if (follow) r.centerOnTile(v.x, v.y); else r.centerOnTile(window.__cam.x, window.__cam.y); }, [process.env.FOLLOW === '1']);
  await p.waitForTimeout(160);
  await p.screenshot({ path: `${out}/${String(i).padStart(3, '0')}.png` });
  const st = await p.evaluate(([id]) => { const w = window.bg.world; const v = w.s.vehicles.find((x) => x.id === id); for (let k = 0; k < (window.__step ?? 3); k++) w.tick(); const D = window.__drv; if (!D.newOrder && !D.out && !v.path.length && v.seats.length && w.s.tick > 20) { D.out = 1; w.command('P', { c: 'exit', v: id }); w.command('P', { c: 'act', units: D.crew, b: D.shop, act: 'extort' }); } return { t: w.s.tick, x: +v.x.toFixed(2), y: +v.y.toFixed(2), spd: +(v.spd ?? 0).toFixed(2), face: v.face, hd: v.hd, seats: v.seats.length }; }, [setup.sedan]);
  log.push(st);
}
console.log(JSON.stringify(log));
await b.close();
