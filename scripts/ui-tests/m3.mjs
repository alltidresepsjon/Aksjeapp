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
const pos = () => G(() => window.bg.game.sess.view().units.filter((u) => u.fam === window.bg.game.sess.fam).map((u) => `${u.x.toFixed(2)},${u.y.toFixed(2)}`).join('|'));
await G(() => { const g = window.bg.game; g.sel.add(g.sess.view().units.find((u) => u.hero).id); g.togglePause(); g.mmOpen = true; g.refresh(); g.minimap.update(0, true); });
await p.waitForTimeout(400); const p0 = await pos(); const cam0 = await G(() => [window.bg.game.renderer.camX, window.bg.game.renderer.camY]);
// 09 minimap single tap = camera only
const mm = await (await p.$('#mmhost canvas')).boundingBox();
await p.touchscreen.tap(mm.x + mm.width * 0.3, mm.y + mm.height * 0.5); await p.waitForTimeout(500);
const cam1 = await G(() => [window.bg.game.renderer.camX, window.bg.game.renderer.camY]);
ok('09 minimap tap moves camera, keeps selection', JSON.stringify(cam0) !== JSON.stringify(cam1) && (await G(() => window.bg.game.sel.size)) === 1 && !(await G(() => !!document.querySelector('.citymap'))));
await G(() => { const c = document.querySelector('#mmhost canvas'); window.__ev = []; for (const t of ['pointerdown','pointerup','pointermove','pointercancel']) c.addEventListener(t, (e) => window.__ev.push(t + ':' + e.buttons)); });
await G(() => { const m = window.bg.game.minimap; const f = m.o.onDouble; m.o.onDouble = (x, y) => { window.__ev.push('DOUBLE'); f(x, y); window.__ev.push('cm:' + !!document.querySelector('.citymap')); }; });
console.log('el', await G(([x, y]) => { const e = document.elementFromPoint(x, y); return e.tagName + '.' + e.className + ' ' + (e.parentElement?.id); }, [mm.x + mm.width * 0.7, mm.y + mm.height * 0.5]), mm);
const cdp = await ctx.newCDPSession(p); const X = mm.x + mm.width * 0.7, Y = mm.y + mm.height * 0.5;
// the container renders at ~10 frames a second, so two real taps cannot land within 280 ms: send them from the page
await G(([x, y]) => { const c = document.querySelector('#mmhost canvas'); for (let i = 0; i < 2; i++) { const o = { clientX: x, clientY: y, pointerId: 7, pointerType: 'touch', isPrimary: true, bubbles: true }; c.dispatchEvent(new PointerEvent('pointerdown', { ...o, buttons: 1 })); c.dispatchEvent(new PointerEvent('pointerup', { ...o, buttons: 0 })); c.dispatchEvent(new MouseEvent('click', { clientX: x, clientY: y, bubbles: true })); } }, [X, Y]);
await p.waitForTimeout(600);
const big = await G(() => [!!document.querySelector('.citymap'), document.querySelector('.cm-pick')?.textContent ?? '']);
console.log('dbg', await G(() => [typeof window.bg.game.minimap.o.onDouble, window.bg.game.minimap.lastUp, performance.now()]));
await p.screenshot({ path: '/tmp/claude-0/sim/big.png' });
console.log('big', big, await G(() => window.__ev.join(' ')));
ok('09 minimap double tap opens city map with what is there', big[0] && big[1].includes('Show on map'));
// six layers
const shots = [];
for (const l of ['territory', 'economy', 'supply', 'crew', 'heat', 'missions']) {
  await p.tap(`.cm-layers [data-v="${l}"]`); await p.waitForTimeout(350);
  const st = await G(() => [window.bg.game.bigMap.layer, document.querySelector('.cm-legend').textContent.length, document.querySelectorAll('.cm-layers button.on').length]);
  shots.push(st[0] === l && st[1] > 20 && st[2] === 1);
  await p.screenshot({ path: `/home/user/Aksjeapp/screenshots/m03/m3-layer-${l}-${W}.png` });
}
ok('09 all six layers with legend', shots.every(Boolean));
// tap a building on the big map, show it
const r = await G(() => { const g = window.bg.game, v = g.sess.view(); const hq = v.buildings.find((x) => x.hqOf === g.sess.fam); g.mapPick(hq.x + 1, hq.y + 1); return [hq.id, document.querySelector('.cm-pick b')?.textContent]; });
await p.tap('[data-a="mapShow"]'); await p.waitForTimeout(500);
const after = await G(() => [window.bg.game.selBuilding, !!document.querySelector('.citymap')]);
ok('11 map summary → Show on map selects the place', after[0] === r[0] && !after[1]);
const p1 = await pos();
ok('09 nobody moved', p0 === p1);
// zoom labels
await G(() => window.bg.game.zoomStep(-1)); await p.waitForTimeout(200);
const zl = await G(() => document.querySelector('#zl').textContent);
ok('06 zoom step names the level', ['Empire', 'Tactical', 'Street'].includes(zl));
// layer remembered
await G(() => window.bg.game.opts.onSave()); await p.reload(); await boot();
ok('09 layer remembered per campaign', (await G(() => window.bg.game.mapLayer)) === 'missions');
console.log(JSON.stringify(res, null, 1)); await b.close();
