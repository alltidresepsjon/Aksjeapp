import { createRequire } from 'node:module'; import { readFileSync } from 'node:fs';
const require = createRequire(import.meta.url); const { chromium } = require('playwright');
const save = readFileSync('docs/testlagring/ui8.json', 'utf8');
const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: +(process.argv[2] ?? 844), height: +(process.argv[3] ?? 390) }, isMobile: true, hasTouch: true });
await ctx.addInitScript(([s]) => { if (!sessionStorage.getItem('x')) { sessionStorage.setItem('x','1'); localStorage.clear(); localStorage.setItem('bg-tutorial-done','1'); localStorage.setItem('bg-city-v2', s); } }, [save]);
const p = await ctx.newPage(); p.on('pageerror', (e) => console.log('ERR', e.message));
await p.goto('http://localhost:8787'); await p.waitForSelector('[data-go="continue"]',{timeout:90000});
await p.tap('[data-go="continue"]'); await p.waitForSelector('#view canvas'); await p.waitForTimeout(2500);
const cdp = await ctx.newCDPSession(p);
const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], i) => ({ x, y, id: i })) });
const hold = async (x, y, ms) => { await touch('touchStart', [[x, y]]); await p.waitForTimeout(ms); await touch('touchEnd', []); };
const drag = async (x, y, dx, dy) => { await touch('touchStart', [[x, y]]); for (let i = 1; i <= 8; i++) { await touch('touchMove', [[x + dx * i / 8, y + dy * i / 8]]); await p.waitForTimeout(16); } await touch('touchEnd', []); };
const G = (f, a) => p.evaluate(f, a);
await G(() => { const g = window.bg.game; window.__cmds = []; const s = g.sess, o = s.command.bind(s); s.command = (c) => { window.__cmds.push(c.c); return o(c); }; g.sess.togglePause?.(); });
const res = {}; const ok = (k, v) => { res[k] = v ? 'PASS' : 'FAIL'; };
const box = async (sel) => (await p.$(sel)).boundingBox();
const center = (bx) => [bx.x + bx.width / 2, bx.y + bx.height / 2];
// 03: one portrait tap + one map tap = exactly one order
await G(() => { const g = window.bg.game; g.sel.clear(); g.refresh(); });
const nico = await box('#strip .pc.hero'); await p.touchscreen.tap(...center(nico)); await p.waitForTimeout(400);
const selN = await G(() => window.bg.game.sel.size);
await p.waitForTimeout(350);
const pt = await G(() => { const r = window.bg.game.renderer; for (let y = Math.round(innerHeight * 0.45); y < innerHeight - 90; y += 8) for (let x = Math.round(innerWidth * 0.3); x < innerWidth * 0.7; x += 8) { if (document.elementFromPoint(x, y)?.tagName !== 'CANVAS') continue; const h = r.pick(x, y); if (h.k === 'tile' || h.k === undefined || h.k === 'ground') return [x, y, h.k]; } return [420, 200, 'none']; });
console.log('pt', pt); await G(([x, y]) => { window.__pe = []; const c = document.elementFromPoint(x, y); for (const t of ['pointerdown', 'pointerup', 'pointercancel', 'touchstart', 'touchend']) document.addEventListener(t, (e) => window.__pe.push(t + ':' + (e.target.className || e.target.tagName) + ':' + Math.round(performance.now())), true); return c === document.querySelector('#view canvas'); }, pt); await G(() => { const g = window.bg.game; const o = g.onTap.bind(g); window.__taps = []; const o2 = g.onSecondary?.bind(g); g.input.h.secondary = (x, y) => window.__taps.push(['secondary', x, y]); g.onTap = (x, y, sh) => { window.__taps.push([x, y, g.moreOpen, g.econOpen, g.logOpen]); return o(x, y, sh); }; }); await p.touchscreen.tap(pt[0], pt[1]); await p.waitForTimeout(400);
const c3 = await G(() => window.__cmds.filter((c) => c === 'move').length);
console.log('pe', await G(() => window.__pe.join(' '))); console.log('taps', await G(() => JSON.stringify(window.__taps))); console.log('dbg03', selN, await G(() => [window.bg.game.selBuilding, window.bg.game.mode, window.bg.game.sel.size, window.bg.game.renderer.pick?.(420,200)]), await G(() => window.__cmds), await G(() => document.querySelector('#adv-bubble')?.textContent + ' / ' + document.elementFromPoint(200,120)?.tagName + ' / ' + window.bg.game.closeFloating.toString().length)); ok('03 portrait+map = 1 move', selN >= 1 && c3 === 1);
// map drag: pan, no order
await G(() => { window.__cmds = []; });
await drag(420, 200, 120, 40); await p.waitForTimeout(300);
ok('06 drag gives no order', (await G(() => window.__cmds.length)) === 0);
// pinch: two fingers, no order
await touch('touchStart', [[380, 200], [460, 200]]); for (let i = 1; i <= 6; i++) { await touch('touchMove', [[380 - i * 8, 200], [460 + i * 8, 200]]); await p.waitForTimeout(16); }
await touch('touchMove', [[332, 200]]); await touch('touchEnd', []); await p.waitForTimeout(300);
ok('06 pinch, lift one finger: no order', (await G(() => window.__cmds.length)) === 0);
// 04: swipe the strip without changing the selection
const before = await G(() => [...window.bg.game.sel].join(','));
const st = await box('#strip'); await drag(st.x + st.width - 30, st.y + st.height / 2, -250, 0); await p.waitForTimeout(400);
const after = await G(() => [...window.bg.game.sel].join(','));
const sl = await G(() => document.querySelector('#strip').scrollLeft);
ok('04 swipe scrolls, keeps selection', before === after && sl > 0 && (await G(() => window.__cmds.length)) === 0);
// hold opens details once
await G(() => { document.querySelector('#strip').scrollLeft = 0; });
await p.waitForTimeout(200);
const lou = await box('#strip .pc:nth-child(2)');
await hold(...center(lou), 650); await p.waitForTimeout(300);
const det = await G(() => document.querySelectorAll('.pdet').length);
ok('04 hold opens details once', det === 1);
await p.screenshot({ path: 'screenshots/m03/m1-details-844.png' });
await G(() => window.bg.game.closeOverlay()); await p.waitForTimeout(200);
// double tap centres, keeps selection, no order
await G(() => { window.__cmds = []; });
const cam0 = await G(() => JSON.stringify([window.bg.game.renderer.camX, window.bg.game.renderer.camY]));
const l2 = await box('#strip .pc:nth-child(2)');
await p.waitForTimeout(800);
// two taps inside 280 ms: sent from the page, since this container draws only a few frames a second
await G(([x, y]) => { for (let i = 0; i < 2; i++) document.elementFromPoint(x, y).dispatchEvent(new MouseEvent('click', { clientX: x, clientY: y, bubbles: true })); }, center(l2)); await p.waitForTimeout(500);
const cam1 = await G(() => JSON.stringify([window.bg.game.renderer.camX, window.bg.game.renderer.camY]));
console.log('dbg04', cam0, cam1, await G(() => window.__cmds)); ok('04 double tap centres, no order', (await G(() => window.bg.game.sel.size)) >= 1 && (await G(() => window.__cmds.length)) === 0 && cam0 !== cam1);
// 05 group: select three, save, reload, recall
await G(() => { const g = window.bg.game, v = g.sess.view(); g.sel.clear(); const ids = v.units.filter((u) => u.fam === g.sess.fam && !u.hero).slice(0, 3).map((u) => u.id); ids.forEach((i) => g.sel.add(i)); g.groups = [{ name: 'Crew A', ids, names: ids.map((i) => v.units.find((u) => u.id === i).name) }]; g.opts.onSave?.(); g.refresh(); });
await G(() => window.bg.app?.saveCity?.());
await p.waitForTimeout(500);
const saved = await G(() => JSON.parse(localStorage.getItem('bg-city-v2')).ui);
ok('05 group in save', saved && saved.groups && saved.groups[0]?.ids.length === 3);
await p.reload(); await p.waitForSelector('[data-go="continue"]',{timeout:90000}); await p.tap('[data-go="continue"]'); await p.waitForSelector('#view canvas'); await p.waitForTimeout(2500);
const gl = await G(() => window.bg.game.groups.length);
const rc = await G(() => { const g = window.bg.game, w = window.bg.world; const id = g.groups[0].ids[0]; const u = w.s.units.find((x) => x.id === id); u.loc = 'jail'; g.recallGroup(0); return [g.sel.size, document.querySelector('.toast, #toast')?.textContent ?? '']; });
console.log('grp', gl, rc);
ok('05 group reload + recall skips jailed', gl === 1 && rc[0] === 2);
console.log(JSON.stringify(res, null, 1));
await b.close();
