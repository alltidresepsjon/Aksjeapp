// Acceptance 01, 02, 13 (+ the 15-person stress) at every size: node accept.mjs [sizes]
import { createRequire } from 'node:module'; import { readFileSync } from 'node:fs';
const require = createRequire(import.meta.url); const { chromium } = require('playwright');
const SAVES = process.env.SAVES ?? 'docs/testlagring';
const save8 = readFileSync(`${SAVES}/ui8.json`, 'utf8'), save15 = readFileSync(`${SAVES}/ui15.json`, 'utf8');
const sizes = (process.argv[2] ?? '568x320,667x375,844x390,932x430,1024x768,1366x768').split(',').map((s) => s.split('x').map(Number));
const OUT = 'screenshots/m03';
const b = await chromium.launch();
const all = {};
// panels that must not overlap one another, and every button outside a scroller must be on screen and reachable
const layoutCheck = (p) => p.evaluate(() => {
  const vis = (e) => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && +cs.opacity > 0.05; };
  const panels = ['#hud .hl', '#hud .hm', '#hud .hr', '#mm', '#strip', '#ctx', '#card.show', '#more.show', '#goals']
    .flatMap((s) => [...document.querySelectorAll(s)]).filter(vis).map((e) => ({ s: e.id || e.className, r: e.getBoundingClientRect() }));
  const hit = (a, c) => a.left < c.right - 1 && c.left < a.right - 1 && a.top < c.bottom - 1 && c.top < a.bottom - 1;
  const overlaps = [];
  for (let i = 0; i < panels.length; i++) for (let j = i + 1; j < panels.length; j++) {
    const A = panels[i], C = panels[j];
    // the goal line lives inside the right cluster; the card and More stand above the bottom row by design
    if ((A.s.includes('goals') && C.s.includes('hr')) || (C.s.includes('goals') && A.s.includes('hr'))) continue;
    if (hit(A.r, C.r)) overlaps.push(`${A.s} × ${C.s}`);
  }
  const off = [], blocked = [];
  for (const e of document.querySelectorAll('#view button, #hud button')) {
    if (!vis(e) || e.closest('#strip, .ov-body, ol, #adv-log, #overlay, #more, .cmore, #econ, #speed:not(.open)')) continue;
    const r = e.getBoundingClientRect();
    if (r.left < -1 || r.top < -1 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1) { off.push(e.textContent.trim().slice(0, 18) || e.dataset.a || e.dataset.sp); continue; }
    const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    if (!t || !(e === t || e.contains(t))) blocked.push((e.textContent.trim().slice(0, 18) || e.dataset.a || e.dataset.sp) + '[' + (e.parentElement?.id || e.parentElement?.className) + ']' + '→' + (t?.id || t?.className || t?.tagName));
  }
  return { overlaps, off, blocked };
});
for (const [W, H] of sizes) {
  const r = (all[`${W}x${H}`] = {});
  // 01 · menu with a saved campaign, then a new campaign
  {
    const ctx = await b.newContext({ viewport: { width: W, height: H }, isMobile: W < 1000, hasTouch: true });
    await ctx.addInitScript(([s]) => { if (!sessionStorage.getItem('x')) { sessionStorage.setItem('x', '1'); localStorage.clear(); localStorage.setItem('bg-city-v2', s); } }, [save8]);
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    await p.goto('http://localhost:8787'); await p.waitForSelector('[data-go="continue"]', { timeout: 90000 });
    const menu = await p.evaluate(() => [...document.querySelectorAll('[data-go]')].filter((e) => e.offsetParent).map((e) => { const q = e.getBoundingClientRect(); return q.top >= 0 && q.bottom <= innerHeight && q.left >= 0 && q.right <= innerWidth; }));
    r['01 menu choices on screen'] = menu.length >= 4 && menu.every(Boolean) ? 'PASS' : `FAIL ${JSON.stringify(menu)}`;
    await p.tap('[data-go="continue"]'); await p.waitForSelector('#view canvas', { timeout: 60000 }); await p.waitForTimeout(2000);
    r['01 old save opens'] = (await p.evaluate(() => window.bg.game.sess.view().families[window.bg.game.sess.fam].money)) === 12480 && !errs.length ? 'PASS' : `FAIL ${errs.join(';')}`;
    await ctx.close();
  }
  // 02 · the first lesson of a new campaign
  {
    const ctx = await b.newContext({ viewport: { width: W, height: H }, isMobile: W < 1000, hasTouch: true });
    await ctx.addInitScript(() => { if (!sessionStorage.getItem('x')) { sessionStorage.setItem('x', '1'); localStorage.clear(); } });
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    await p.goto('http://localhost:8787'); await p.waitForSelector('[data-go]', { timeout: 90000 });
    for (let i = 0; i < 8; i++) {
      if (await p.evaluate(() => !!window.bg?.game && !!document.querySelector('#view canvas'))) break;
      const btn = await p.$('[data-diff="normal"], [data-go="new"], [data-go="campaign"], [data-go="start"], [data-go="go"], [data-go="play"], button.go');
      if (!btn) break; await btn.click(); await p.waitForTimeout(1500);
    }
    await p.waitForSelector('#view canvas', { timeout: 60000 }); await p.waitForTimeout(2500);
    // briefing → start, if a briefing shows
    for (let i = 0; i < 3; i++) { const go = await p.$('#overlay [data-a="resume"], #overlay .btn.gold'); if (!go) break; await go.click(); await p.waitForTimeout(800); }
    const hero = await p.$('#strip .pc.hero'); const hb = hero && (await hero.boundingBox());
    const heroHit = hb && (await p.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest('.pc.hero'), [hb.x + hb.width / 2, hb.y + hb.height / 2]));
    if (hb) await p.touchscreen.tap(hb.x + hb.width / 2, hb.y + hb.height / 2);
    await p.waitForTimeout(600);
    const picked = await p.evaluate(() => window.bg.game.sel.size >= 1);
    // a shop near the start, its card and Extort
    await p.evaluate(() => { const g = window.bg.game, v = g.sess.view(); const hero = v.units.find((u) => u.hero); const shop = v.buildings.filter((x) => !x.owner && x.price && x.type !== 'hq').sort((a, c) => Math.hypot(a.x - hero.x, a.y - hero.y) - Math.hypot(c.x - hero.x, c.y - hero.y))[0]; g.selBuilding = shop.id; g.refresh(); });
    await p.waitForTimeout(500);
    const ex = await p.$('#card [data-v="extort"]'); const eb = ex && (await ex.boundingBox());
    const exHit = eb && (await p.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest('[data-v="extort"]'), [eb.x + eb.width / 2, eb.y + eb.height / 2]));
    const lay = await layoutCheck(p);
    await p.screenshot({ path: `${OUT}/acc02-${W}x${H}.png` });
    r['02 lesson: portrait and Extort can be tapped'] = heroHit && picked && exHit && !errs.length ? 'PASS' : `FAIL hero ${heroHit} picked ${picked} extort ${exHit} ${errs.join(';')}`;
    r['02 nothing blocks, bottom row reachable'] = !lay.overlaps.filter((o) => !o.includes('card') && !o.includes('more')).length && !lay.off.length && !lay.blocked.length ? 'PASS' : `FAIL ${JSON.stringify(lay)}`;
    await ctx.close();
  }
  // 13 · a busy screen: long name, big money, 15 people, 4 cars, a goal and a critical alert
  {
    const ctx = await b.newContext({ viewport: { width: W, height: H }, isMobile: W < 1000, hasTouch: true });
    await ctx.addInitScript(([s]) => { if (!sessionStorage.getItem('x')) { sessionStorage.setItem('x', '1'); localStorage.clear(); localStorage.setItem('bg-tutorial-done', '1'); localStorage.setItem('bg-city-v2', s); } }, [save15]);
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    await p.goto('http://localhost:8787'); await p.waitForSelector('[data-go="continue"]', { timeout: 90000 });
    await p.tap('[data-go="continue"]'); await p.waitForSelector('#view canvas'); await p.waitForTimeout(2500);
    const cam0 = await p.evaluate(() => { const g = window.bg.game, w = window.bg.world, P = g.sess.fam;
      w.s.families[P].money = 1234567; const u = w.s.units.find((x) => x.fam === P && !x.hero); u.name = 'Bartholomew Fitzgerald-Montgomery';
      g.toast('Bartholomew Fitzgerald-Montgomery was arrested outside the Five-Cent Grocer on Canal Street!', true, undefined, true);
      g.selectAll(); g.refresh(); return [g.renderer.camX, g.renderer.camY]; });
    await p.waitForTimeout(800);
    const lay = await layoutCheck(p);
    const cam1 = await p.evaluate(() => [window.bg.game.renderer.camX, window.bg.game.renderer.camY]);
    await p.screenshot({ path: `${OUT}/acc13-${W}x${H}.png` });
    r['13 busy screen: no overlap, nothing off screen'] = !lay.overlaps.length && !lay.off.length && !lay.blocked.length && !errs.length ? 'PASS' : `FAIL ${JSON.stringify(lay)} ${errs.join(';')}`;
    r['13 no unasked camera move'] = JSON.stringify(cam0) === JSON.stringify(cam1) ? 'PASS' : 'FAIL';
    // a person's card and a vehicle with the More menu open
    await p.evaluate(() => { const g = window.bg.game, v = g.sess.view(); g.sel.clear(); g.selVehicle = v.vehicles.find((x) => x.fam === g.sess.fam).id; g.moreOpen = true; g.refresh(); });
    await p.waitForTimeout(400);
    const more = await p.evaluate(() => { const m = document.querySelector('#more.show'); if (!m) return 'none'; const r = m.getBoundingClientRect(); const last = [...m.querySelectorAll('button')].pop(); last?.scrollIntoView({ block: 'nearest' }); const lr = last?.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight && lr && lr.bottom <= r.bottom + 1 ? 'ok' : `bad ${r.top},${r.bottom},${lr?.bottom}`; });
    r['13 More menu: inside the screen, last button reachable'] = more === 'ok' ? 'PASS' : `FAIL ${more}`;
    await p.screenshot({ path: `${OUT}/acc13-more-${W}x${H}.png` });
    await ctx.close();
  }
}
console.log(JSON.stringify(all, null, 1));
await b.close();
