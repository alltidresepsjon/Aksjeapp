// node shots.mjs <prefix> [sizes]   — the same save, the same camera, before and after
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const prefix = process.argv[2] ?? 'before';
const OUT = '/home/user/Aksjeapp/screenshots/m03';
const sizes = (process.argv[3] ?? '844x390,568x320').split(',').map((s) => s.split('x').map(Number));
const save = readFileSync('docs/testlagring/ui8.json', 'utf8');
const browser = await chromium.launch();
const report = {};
// share of the window where a tap reaches the map canvas
const free = (p) => p.evaluate(() => {
  let n = 0, f = 0;
  for (let y = 2; y < innerHeight; y += 6) for (let x = 2; x < innerWidth; x += 6) { n++; const e = document.elementFromPoint(x, y); if (e && e.tagName === 'CANVAS') f++; }
  return Math.round((1000 * f) / n) / 10;
});
for (const [W, H] of sizes) {
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await ctx.addInitScript(([s]) => { if (!sessionStorage.getItem('x')) { sessionStorage.setItem('x', '1'); localStorage.clear(); localStorage.setItem('bg-tutorial-done', '1'); localStorage.setItem('bg-city-v2', s); } }, [save]);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => console.log('ERR', e.message));
  await p.goto('http://localhost:8787'); await p.waitForSelector('[data-go="continue"]', { timeout: 90000 });
  await p.screenshot({ path: `${OUT}/${prefix}-${W}x${H}-menu.png` });
  await p.tap('[data-go="continue"]'); await p.waitForSelector('#view canvas'); await p.waitForTimeout(2500);
  const G = (f) => p.evaluate(f);
  const shot = async (name) => { await p.waitForTimeout(500); await p.screenshot({ path: `${OUT}/${prefix}-${W}x${H}-${name}.png` }); };
  const r = (report[`${W}x${H}`] = {});
  await G(() => { const g = window.bg.game; g.sel.clear(); g.selBuilding = -1; g.selVehicle = -1; g.refresh(); });
  r.freeNone = await free(p); await shot('play');
  await G(() => { const g = window.bg.game, w = window.bg.world; g.sel.add(w.s.units.find((u) => u.hero).id); g.refresh(); });
  r.freeOne = await free(p); await shot('one');
  await G(() => { const g = window.bg.game; g.selectAll(); });
  await shot('multi');
  await G(() => { const g = window.bg.game, w = window.bg.world; g.sel.clear(); g.selVehicle = w.s.vehicles.find((v) => v.fam === 'P' && v.model === 'truck').id; g.refresh(); });
  await shot('car');
  await G(() => { const g = window.bg.game, w = window.bg.world; g.selVehicle = -1; g.sel.add(w.s.units.find((u) => u.hero).id); const b = w.s.buildings.find((x) => /Five-Cent/.test(x.name)) ?? w.s.buildings.find((x) => x.type === 'grocer' && !x.owner); g.selBuilding = b.id; const t = window.bg.game.renderer; t.centerOnTile(b.door.x, b.door.y); g.refresh(); });
  await shot('shop');
  // close-ups of buttons in their usual states
  const crop = async (sel, name) => { const e = await p.$(sel); if (e && (await e.boundingBox())) await e.screenshot({ path: `${OUT}/${prefix}-btn-${W}-${name}.png` }); };
  await crop('#card .btn.gold', 'card-gold'); await crop('#card .btn.red', 'card-red'); await crop('#card .acts .btn:not(.gold):not(.red)', 'card-plain');
  await crop('#strip .pc.sel', 'pc-sel'); await crop('#strip .pc:not(.sel)', 'pc');
  await crop('#speed', 'speed'); await crop('#h-menu', 'menu'); await crop('#h-over', 'overview');
  await G(() => { const g = window.bg.game; g.selBuilding = -1; g.refresh(); });
  await crop('#ctx', 'ctx-one');
  await G(() => { const g = window.bg.game; g.sel.clear(); g.refresh(); });
  await crop('#ctx', 'ctx-none'); await crop('#mm .mmbtns', 'mm');
  await G(() => window.bg.game.openCityMap()); await shot('map');
  await G(() => window.bg.game.closeOverlay());
  await G(() => window.bg.game.togglePause()); await shot('pause');
  await G(() => window.bg.game.togglePause());
  await G(() => window.bg.game.openOverview('crew')); await shot('overview');
  await ctx.close();
}
// the first lesson: a new game
for (const [W, H] of sizes) {
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await ctx.addInitScript(() => { if (!sessionStorage.getItem('x')) { sessionStorage.setItem('x', '1'); localStorage.clear(); } });
  const p = await ctx.newPage();
  await p.goto('http://localhost:8787'); await p.waitForSelector('[data-go]', { timeout: 90000 });
  for (let i = 0; i < 10; i++) {
    if (await p.$('#view canvas')) break;
    const b = await p.$('[data-diff="normal"], [data-go="new"], [data-go="go"], [data-go="play"], [data-go="start"], button.go');
    if (!b) break; await b.click(); await p.waitForTimeout(1200);
  }
  await p.waitForTimeout(3000);
  await p.screenshot({ path: `${OUT}/${prefix}-${W}x${H}-lesson.png` });
  await ctx.close();
}
console.log(JSON.stringify(report));
await browser.close();
