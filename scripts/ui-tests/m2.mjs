import { createRequire } from 'node:module'; import { readFileSync } from 'node:fs';
const require = createRequire(import.meta.url); const { chromium } = require('playwright');
const save = readFileSync('docs/testlagring/ui8.json', 'utf8');
const W = +(process.argv[2] ?? 844), H = +(process.argv[3] ?? 390);
const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await ctx.addInitScript(([s]) => { if (!sessionStorage.getItem('x')) { sessionStorage.setItem('x','1'); localStorage.clear(); localStorage.setItem('bg-tutorial-done','1'); localStorage.setItem('bg-city-v2', s); } }, [save]);
const p = await ctx.newPage(); p.on('pageerror', (e) => console.log('ERR', e.message));
const boot = async () => { await p.waitForSelector('[data-go="continue"]',{timeout:90000}); await p.tap('[data-go="continue"]'); await p.waitForSelector('#view canvas'); await p.waitForTimeout(2500); };
await p.goto('http://localhost:8787'); await boot();
const G = (f, a) => p.evaluate(f, a);
const res = {}; const ok = (k, v) => { res[k] = v ? 'PASS' : 'FAIL'; };
await G(() => window.bg.game.setSpeed(2));
await p.waitForTimeout(500);
await p.tap('#speed [data-sp="0"]').catch(async () => { await G(() => window.bg.game.togglePause()); });
await p.waitForTimeout(300);
const st0 = await G(() => { const v = window.bg.game.sess.view(); return { tick: v.tick, money: v.families[window.bg.game.sess.fam].money, planning: window.bg.game.planning() }; });
// two moves, a route and a purchase, through the normal UI paths
await G(() => {
  const g = window.bg.game, v = g.sess.view(), fam = g.sess.fam;
  const men = v.units.filter((u) => u.fam === fam && u.loc === 'street');
  const tr = v.vehicles.find((x) => x.fam === fam && x.model === 'truck');
  const shop = v.buildings.find((x) => x.type === 'grocer' && !x.owner && x.price);
  g.cmd({ c: 'move', units: [men[0].id], x: men[0].x + 5, y: men[0].y });
  g.cmd({ c: 'move', units: [men[1].id], x: men[1].x, y: men[1].y + 5 });
  g.cmd({ c: 'move', units: [men[0].id], x: men[0].x + 6, y: men[0].y + 1 }); // replaces the first
  const still = v.buildings.find((x) => x.owner === fam && x.racket === 'still') ?? v.buildings.find((x) => x.type === 'pier');
  const bar = v.buildings.find((x) => x.owner === fam && x.racket === 'speakeasy');
  if (tr && still && bar) g.cmd({ c: 'route', v: tr.id, from: still.id, to: bar.id }); else g.cmd({ c: 'drive', v: tr.id, x: tr.x + 6, y: tr.y });
  g.cmd({ c: 'act', units: [men[2].id], b: shop.id, act: 'buy' });
  g.refresh();
});
await p.waitForTimeout(400);
const pl = await G(() => window.bg.game.plan.map((x) => x.label + ' ' + x.cost));
console.log('plan', pl);
await p.screenshot({ path: `/home/user/Aksjeapp/screenshots/m03/m2-plan-${W}.png` });
ok('07 plan has 4 (newer move replaced older)', pl.length === 4);
await p.waitForTimeout(30000);
const st1 = await G(() => { const v = window.bg.game.sess.view(); return { tick: v.tick, money: v.families[window.bg.game.sess.fam].money }; });
ok('07 30 s: clock and cash frozen', st1.tick === st0.tick && st1.money === st0.money);
// undo, save, reload
await p.tap('#plan [data-pa="undo"]'); await p.waitForTimeout(200);
ok('07 undo removes last', (await G(() => window.bg.game.plan.length)) === 3);
await G(() => window.bg.game.opts.onSave());
await p.reload(); await boot();
const after = await G(() => ({ n: window.bg.game.plan.length, paused: window.bg.game.sess.paused, planning: window.bg.game.planning() }));
console.log('reload', after);
ok('07 plan survives reload, still paused', after.n === 3 && after.paused && after.planning);
// 08: two purchases too dear together
const r8 = await G(() => {
  const g = window.bg.game, v = g.sess.view(), fam = g.sess.fam;
  v.families[fam].money; const w = window.bg.world; w.s.families[fam].money = 700;
  const men = v.units.filter((u) => u.fam === fam && u.loc === 'street');
  const shops = v.buildings.filter((x) => !x.owner && x.price >= 300 && x.price <= 600 && !x.burned).slice(0, 2);
  const n0 = g.plan.length;
  const e1 = g.cmd({ c: 'act', units: [men[3].id], b: shops[0].id, act: 'buy' });
  const e2 = g.cmd({ c: 'act', units: [men[4].id], b: shops[1].id, act: 'buy' });
  return { prices: shops.map((s) => s.price), e1, e2, added: g.plan.length - n0 };
});
console.log('08', r8);
ok('08 second purchase over budget rejected', r8.e1 === null && typeof r8.e2 === 'string' && r8.added === 1);
// play: sent once, back to 2x
await G(() => { window.__cmds = []; const s = window.bg.game.sess, o = s.command.bind(s); s.command = (c) => { window.__cmds.push(c.c); return o(c); }; });
await p.tap('#paused [data-sp="resume"]'); await p.waitForTimeout(600);
const fin = await G(() => ({ sent: window.__cmds.length, paused: window.bg.game.sess.paused, speed: window.bg.game.sess.speed, plan: window.bg.game.plan.length }));
console.log('play', fin);
ok('07 play sends each once, back to 2x', fin.sent === 4 && !fin.paused && fin.speed === 2 && fin.plan === 0);
console.log(JSON.stringify(res, null, 1)); await b.close();
