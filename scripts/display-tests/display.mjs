// Full screen and visible height (04b). Usage: node scripts/display-tests/display.mjs <url> <outdir>
// Title and pause menu at short landscape sizes, the Full screen buttons, a refused request, toolbars that
// shrink the visible viewport, portrait→landscape, and tap coordinates after the viewport changed.
import { createRequire } from 'node:module'; import { readFileSync, mkdirSync } from 'node:fs';
const require = createRequire(import.meta.url); const { chromium } = require('playwright');
const [url = 'http://localhost:8791', out = 'screenshots/display'] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const save = readFileSync('docs/testlagring/ui8.json', 'utf8');
const b = await chromium.launch();
const res = [];
const ok = (name, pass, info = '') => { res.push({ name, pass, info }); console.log(pass ? 'PASS' : 'FAIL', name, info); };
const inView = (r, W, H) => r && r.width > 0 && r.left >= -0.5 && r.top >= -0.5 && r.right <= W + 0.5 && r.bottom <= H + 0.5;

async function open(W, H, opts = {}) {
  const ctx = await b.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, ...opts });
  await ctx.addInitScript(([s]) => { if (!sessionStorage.getItem('x')) { sessionStorage.setItem('x', '1'); localStorage.clear(); localStorage.setItem('bg-tutorial-done', '1'); localStorage.setItem('bg-city-v2', s); localStorage.setItem('bg-calm', '1'); } }, [save]);
  const p = await ctx.newPage(); p.on('pageerror', (e) => console.log('ERR', e.message));
  await p.goto(url); await p.waitForSelector('[data-go="continue"]', { timeout: 90000 });
  return { ctx, p };
}
const rect = (p, sel) => p.evaluate((s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }; }, sel);

for (const [W, H] of [[568, 280], [667, 300], [844, 390], [932, 430]]) {
  const { ctx, p } = await open(W, H);
  await p.waitForTimeout(400);
  await p.screenshot({ path: `${out}/title-${W}x${H}.png` });
  await (await p.$('.title-screen [data-bd-screen]')).scrollIntoViewIfNeeded();
  const fs = await rect(p, '.title-screen [data-bd-screen]');
  ok(`${W}x${H} title: Full screen button visible (scrolled to if needed)`, inView(fs, W, H), JSON.stringify(fs));
  await p.evaluate(() => document.querySelector('.title-screen').scrollTo(0, 0));
  // every title button can be reached (scrolled to if needed)
  const btns = await p.$$eval('.title-screen button', (els) => els.length);
  let reach = 0;
  for (let i = 0; i < btns; i++) { const h = (await p.$$('.title-screen button'))[i]; await h.scrollIntoViewIfNeeded(); const r = await h.boundingBox(); if (r && r.y >= 0 && r.y + r.height <= H + 0.5) reach++; }
  ok(`${W}x${H} title: every button reachable`, reach === btns, `${reach}/${btns}`);
  // into the game
  await p.tap('[data-go="continue"]'); await p.waitForSelector('#view canvas'); await p.waitForTimeout(1800);
  await p.screenshot({ path: `${out}/game-${W}x${H}.png` });
  const quick = await p.evaluate(() => { const e = document.querySelector('.bd-short'); return e ? !e.hidden : null; });
  ok(`${W}x${H} HUD quick button ${W >= 740 ? 'may show' : 'hidden'}`, W >= 740 || quick === false, `shown=${quick}`);
  // the top bar's groups do not overlap and stay on screen
  const cols = await p.$$eval('#hud > .hc', (els) => els.map((e) => { const r = e.getBoundingClientRect(); return [r.left, r.right, r.top, r.bottom]; }));
  let clash = false; for (let i = 1; i < cols.length; i++) if (cols[i][0] < cols[i - 1][1] - 0.5 && cols[i][2] < cols[i - 1][3]) clash = true;
  ok(`${W}x${H} HUD groups apart and on screen`, !clash && cols.every((c) => c[0] >= 0 && c[1] <= W + 0.5), JSON.stringify(cols.map((c) => c.map(Math.round))));
  // canvas fills the visible area
  const cv = await rect(p, '#view canvas');
  ok(`${W}x${H} canvas fills the view`, cv && Math.abs(cv.width - W) < 2 && cv.bottom <= H + 0.5, JSON.stringify(cv));
  // pause menu: Full screen present, every button reachable
  await p.tap('#h-menu'); await p.waitForTimeout(300);
  await p.screenshot({ path: `${out}/menu-${W}x${H}.png` });
  const mb = await p.$$eval('.modal button', (els) => els.map((e) => e.textContent));
  ok(`${W}x${H} menu has Full screen`, mb.includes('Full screen'), mb.join(' | '));
  const modal = await rect(p, '.modal');
  ok(`${W}x${H} menu fits or scrolls`, modal && modal.bottom <= H + 0.5 && modal.top >= -0.5, JSON.stringify(modal));
  // a refused request explains itself (headless refuses without a real screen? if it succeeds, the label must flip)
  await p.evaluate(() => { Element.prototype.requestFullscreen = function () { return Promise.reject(new Error('denied')); }; });
  await p.tap('.modal [data-bd-screen]'); await p.waitForTimeout(300);
  const dlg = await p.evaluate(() => { const d = document.querySelector('dialog.bd-display'); return d && d.open ? d.querySelector('p').textContent : null; });
  ok(`${W}x${H} refused request explains`, !!dlg, dlg ?? '');
  await p.screenshot({ path: `${out}/refused-${W}x${H}.png` });
  if (dlg) await p.click('dialog.bd-display [data-bd-ok]');
  await ctx.close();
}

// real full screen (headless Chromium grants it): label flips, Escape-like exit flips back
{
  const { ctx, p } = await open(844, 390);
  await p.tap('.title-screen [data-bd-screen]'); await p.waitForTimeout(500);
  const on = await p.evaluate(() => [!!document.fullscreenElement, document.querySelector('.title-screen [data-bd-screen]').textContent, document.querySelector('.title-screen [data-bd-screen]').getAttribute('aria-pressed')]);
  ok('full screen: request from tap enters, label flips', on[0] && on[1] === 'Exit full screen' && on[2] === 'true', JSON.stringify(on));
  await p.evaluate(() => document.exitFullscreen()); await p.waitForTimeout(400);
  const off = await p.evaluate(() => [!!document.fullscreenElement, document.querySelector('.title-screen [data-bd-screen]').textContent]);
  ok('full screen: leaving outside the button (Escape) flips label back', !off[0] && off[1] === 'Full screen', JSON.stringify(off));
  await ctx.close();
}

// browser toolbars: the visual viewport is shorter than the layout viewport → the game follows it
{
  const { ctx, p } = await open(844, 390);
  await p.tap('[data-go="continue"]'); await p.waitForSelector('#view canvas'); await p.waitForTimeout(1500);
  const before = await rect(p, '#bottom');
  await p.evaluate(() => {
    const vv = window.visualViewport;
    Object.defineProperty(vv, 'height', { configurable: true, get: () => 330 });
    Object.defineProperty(vv, 'offsetTop', { configurable: true, get: () => 0 });
    vv.dispatchEvent(new Event('resize'));
  });
  await p.waitForTimeout(500);
  const after = await rect(p, '#bottom');
  const game = await rect(p, '.game.ui2');
  const cv = await rect(p, '#view canvas');
  ok('toolbars: game shrinks to the visible height', game && Math.abs(game.height - 330) < 1, JSON.stringify(game));
  ok('toolbars: bottom row stays visible', after && after.bottom <= 330.5, `before ${before?.bottom} after ${after?.bottom}`);
  ok('toolbars: canvas follows', cv && cv.height <= 330.5, JSON.stringify(cv));
  await p.screenshot({ path: `${out}/toolbars-844x390-vv330.png` });
  // a tap on a building still hits the building under the finger (coordinates after the resize)
  const hit = await p.evaluate(() => {
    const g = window.bg.game, r = g.renderer, w = window.bg.world;
    const b = w.s.buildings.find((x) => x.owner === g.sess.fam) ?? w.s.buildings[0];
    r.centerOnTile(b.door.x, b.door.y);
    return { id: b.id, door: b.door };
  });
  await p.waitForTimeout(200);
  const c = await p.evaluate(() => { const cv = document.querySelector('#view canvas').getBoundingClientRect(); return { x: cv.left + cv.width / 2, y: cv.top + cv.height / 2 }; });
  const tile = await p.evaluate(([x, y]) => { const r = window.bg.game.renderer; const cv = document.querySelector('#view canvas').getBoundingClientRect(); const t = r.screenToTile ? r.screenToTile(x - cv.left, y - cv.top) : null; return t; }, [c.x, c.y]);
  ok('toolbars: screen centre maps to the centred tile', !tile || Math.hypot(tile.x - hit.door.x, tile.y - hit.door.y) < 1.5, JSON.stringify({ tile, door: hit.door }));
  await ctx.close();
}

// portrait → landscape: rotate notice, then the game fits the new size
{
  const { ctx, p } = await open(390, 844);
  await p.tap('[data-go="continue"]'); await p.waitForSelector('#view canvas'); await p.waitForTimeout(1500);
  const up = await p.evaluate(() => [document.querySelector('.game').classList.contains('upright'), window.bg.game.sess.paused]);
  await p.setViewportSize({ width: 844, height: 390 }); await p.waitForTimeout(800);
  const land = await p.evaluate(() => [document.querySelector('.game').classList.contains('upright'), window.bg.game.sess.paused]);
  const cv = await rect(p, '#view canvas');
  ok('portrait→landscape: upright pauses, landscape resumes, canvas fits', up[0] && up[1] && !land[0] && !land[1] && Math.abs(cv.width - 844) < 2 && Math.abs(cv.height - 390) < 2, JSON.stringify({ up, land, cv }));
  await p.screenshot({ path: `${out}/rotated-844x390.png` });
  await ctx.close();
}

// standalone (home screen app): explains it is already an app
{
  const { ctx, p } = await open(844, 390);
  await p.evaluate(() => { const mm = window.matchMedia; window.matchMedia = (q) => (q.includes('standalone') ? { matches: true, media: q, addEventListener() {}, removeEventListener() {} } : mm.call(window, q)); Element.prototype.requestFullscreen = undefined; Element.prototype.webkitRequestFullscreen = undefined; });
  await p.tap('.title-screen [data-bd-screen]'); await p.waitForTimeout(300);
  const t = await p.evaluate(() => document.querySelector('dialog.bd-display')?.querySelector('p').textContent);
  ok('home screen app: says it is already one', t === 'The game is already running as a home screen app.', t ?? '');
  await ctx.close();
}
// iPhone Safari without the API: the Add to Home Screen path
{
  const { ctx, p } = await open(844, 390, { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1' });
  await p.evaluate(() => { Element.prototype.requestFullscreen = undefined; Element.prototype.webkitRequestFullscreen = undefined; });
  await p.tap('.title-screen [data-bd-screen]'); await p.waitForTimeout(300);
  const t = await p.evaluate(() => document.querySelector('dialog.bd-display')?.querySelector('p').textContent);
  ok('iPhone: Safari → Share → Add to Home Screen', !!t && t.startsWith('Open the game in Safari.'), t ?? '');
  await p.screenshot({ path: `${out}/iphone-dialog.png` });
  await ctx.close();
}
await b.close();
console.log(`\n${res.filter((r) => r.pass).length}/${res.length} passed`);
