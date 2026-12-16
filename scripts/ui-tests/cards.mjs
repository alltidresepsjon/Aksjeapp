import { createRequire } from 'node:module'; import { readFileSync } from 'node:fs';
const require = createRequire(import.meta.url); const { chromium } = require('playwright');
const save = readFileSync('docs/testlagring/ui8.json', 'utf8');
const W = +(process.argv[2] ?? 844), H = +(process.argv[3] ?? 390);
const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await ctx.addInitScript(([s]) => { if (!sessionStorage.getItem('x')) { sessionStorage.setItem('x','1'); localStorage.clear(); localStorage.setItem('bg-tutorial-done','1'); localStorage.setItem('bg-city-v2', s); } }, [save]);
const p = await ctx.newPage(); p.on('pageerror', (e) => console.log('ERR', e.message)); await p.goto('http://localhost:8787'); await p.waitForSelector('[data-go="continue"]',{timeout:90000});
await p.tap('[data-go="continue"]'); await p.waitForSelector('#view canvas'); await p.waitForTimeout(2500);
for (const [name, pick] of [['neutral', "x.type === 'grocer' && !x.owner"], ['own', "(x.type === 'bakery' || x.type === 'grocer') && !x.owner && (window.bg.world.s.buildings[x.id].owner = fam)"], ['hq', "x.hqOf === fam"]]) {
  const rows = await p.evaluate(([pk]) => { const g = window.bg.game, v = g.sess.view(), fam = g.sess.fam; const BT = true; g.sel.clear(); g.sel.add(v.units.find((u) => u.hero).id);
    const b = v.buildings.find((x) => eval(pk)); g.selBuilding = b.id; g.cardMore = false; g.renderer.centerOnTile(b.door.x, b.door.y); g.refresh();
    return [b.name, [...document.querySelectorAll('#card > .acts > button')].map((x) => x.textContent.trim().replace(/\s+/g, ' '))]; }, [pick]);
  console.log(name, JSON.stringify(rows));
  await p.waitForTimeout(400); await p.screenshot({ path: `/home/user/Aksjeapp/screenshots/m03/m2-card-${name}-${W}.png` });
}
await b.close();
