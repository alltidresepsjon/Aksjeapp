import { createRequire } from 'node:module'; import { readFileSync } from 'node:fs';
const require = createRequire(import.meta.url); const { chromium } = require('playwright');
const save = readFileSync(process.env.SAVE ?? 'docs/testlagring/ui8.json', 'utf8');
const W = +(process.argv[2] ?? 844), H = +(process.argv[3] ?? 390);
const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await ctx.addInitScript(([s]) => { if (!sessionStorage.getItem('x')) { sessionStorage.setItem('x','1'); localStorage.clear(); localStorage.setItem('bg-tutorial-done','1'); localStorage.setItem('bg-city-v2', s); } }, [save]);
const p = await ctx.newPage(); p.on('pageerror', (e) => console.log('ERR', e.message));
const boot = async () => { await p.waitForSelector('[data-go="continue"]',{timeout:90000}); await p.tap('[data-go="continue"]'); await p.waitForSelector('#view canvas'); await p.waitForTimeout(2500); };
await p.goto('http://localhost:8787'); await boot();
const G = (f, a) => p.evaluate(f, a);
const res = {}; const ok = (k, v) => { res[k] = v ? 'PASS' : 'FAIL'; };
// 10: a bar runs dry: one alert; again only after it was stocked and ran dry again
await G(() => { const g = window.bg.game; g.togglePause(); const w = window.bg.world; const b = w.s.buildings.find((x) => x.type === 'club' || BT(x)); function BT(x) { return x.type === 'grocer' && !x.owner; } });
const dry = await G(async () => {
  const g = window.bg.game, w = window.bg.world, P = g.sess.fam;
  const b = w.s.buildings.find((x) => !x.owner && x.type !== 'hq' && x.type !== 'precinct' && x.type !== 'cityhall' && x.type !== 'courthouse');
  b.owner = P; b.racket = 'speakeasy'; b.stock = 3; b.shut = 0;
  const count = () => g.messages.filter((m) => /run out of liquor/.test(m.text)).reduce((a, m) => a + m.n, 0);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  g.alertT = 0; g.refresh(); await wait(50);
  const c0 = count();
  b.stock = 0; g.alertT = 0; g.refresh(); await wait(50); g.alertT = 0; g.refresh(); g.alertT = 0; g.refresh();
  const c1 = count();
  b.stock = 4; g.alertT = 0; g.refresh(); b.stock = 0; g.alertT = 0; g.refresh();
  const c2 = count();
  return { c0, c1, c2, paused: g.sess.paused, tick: g.sess.view().tick };
});
console.log('dry', dry);
ok('10 one alert per empty stock, again after refill', dry.c0 === 0 && dry.c1 === 1 && dry.c2 === 2);
await p.waitForTimeout(1500);
ok('10 alert during manual pause keeps the clock still', dry.paused && (await G(() => window.bg.game.sess.view().tick)) === dry.tick);
// under attack told once
const atk = await G(async () => {
  const g = window.bg.game; const n0 = g.messages.length;
  for (let i = 0; i < 3; i++) g.onEvent({ k: 'toast', id: 9000 + i, fam: g.sess.fam, text: 'Morning Loaf is under attack!', urgent: true }, true);
  return g.messages.filter((m) => /under attack/.test(m.text)).length;
});
ok('10 under attack told once while the fight lasts', atk === 1);
// auto-pause on critical (off by default)
const ap = await G(async () => {
  const g = window.bg.game; const def = { ...g.alertPause };
  g.togglePause(); // play
  g.toast('Test: Lou was arrested.', true, undefined, true); const p1 = g.sess.paused;
  g.alertPause.critical = true; g.toast('Test: Jo was shot.', true, undefined, true); const p2 = g.sess.paused;
  g.alertPause.critical = false;
  return { def, p1, p2 };
});
console.log('ap', ap);
ok('10 auto-pause off by default, works when on', !ap.def.critical && !ap.p1 && ap.p2);
// archive with filters
await G(() => window.bg.game.toggleLog(true)); await p.waitForTimeout(300);
await p.screenshot({ path: `/home/user/Aksjeapp/screenshots/m03/m4-alerts-${W}.png` });
await G(() => document.querySelector('[data-adv-f="critical"]').click()); await p.waitForTimeout(200);
const crit = await G(() => [...document.querySelectorAll('#adv-log .adv-msg')].every((x) => x.classList.contains('urgent')));
ok('10 archive filters by kind', crit);
await G(() => window.bg.game.toggleLog(false));
// 11: five tabs with real data; find a business and come back to the same filter and scroll
const tabs = [];
for (const t of ['crew', 'biz', 'garage', 'books', 'paper']) {
  await G((t) => { window.bg.game.openOverview(t); }, t); await p.waitForTimeout(300);
  const txt = await G(() => document.querySelector('.ov-body').textContent.length);
  tabs.push([t, txt]);
  await p.screenshot({ path: `/home/user/Aksjeapp/screenshots/m03/m4-ov-${t}-${W}.png` });
  await G(() => window.bg.game.closeOverlay());
}
console.log('tabs', tabs);
ok('11 five tabs show data', tabs.every(([, n]) => n > 60));
await G(() => { const g = window.bg.game; g.openOverview('biz'); g.bizFilter = 'all'; g.overview(g.sess.view()); }); await p.waitForTimeout(300);
await G(() => { const ob = document.querySelector('.ov-body'); ob.scrollTop = 400; ob.dispatchEvent(new Event('scroll')); }); await p.waitForTimeout(200);
const s0 = await G(() => document.querySelector('.ov-body').scrollTop);
const row = await G(() => { const r = [...document.querySelectorAll('.ov-body [data-a="findb"]')].find((x) => x.getBoundingClientRect().top > 60); r.click(); return +r.dataset.id; });
await p.waitForTimeout(400);
const found = await G(() => [window.bg.game.selBuilding, !!document.querySelector('.ovw')]);
await p.tap('#h-over'); await p.waitForTimeout(500);
const back = await G(() => [window.bg.game.ov, window.bg.game.bizFilter, document.querySelector('.ov-body').scrollTop]);
console.log('11', s0, row, found, back);
ok('11 find a business, then back to same tab, filter and scroll', found[0] === row && !found[1] && back[0] === 'biz' && back[1] === 'all' && Math.abs(back[2] - s0) < 4);
console.log(JSON.stringify(res, null, 1)); await b.close();
