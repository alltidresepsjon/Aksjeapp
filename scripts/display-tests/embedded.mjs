// The game inside a viewer that does not allow full screen (like the Claude app's artifact view).
// Usage: node scripts/display-tests/embedded.mjs <game url> <outdir>
// Serves a small page with the game in an iframe (no allow="fullscreen"), taps Full screen and checks the note.
import { createRequire } from 'node:module'; import { createServer } from 'node:http'; import { mkdirSync } from 'node:fs';
const require = createRequire(import.meta.url); const { chromium } = require('playwright');
const [url = 'http://localhost:8791/', out = 'screenshots/display'] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const html = `<!doctype html><body style="margin:0;background:#1f1f1f"><div style="height:80px;color:#ddd;font:20px sans-serif;padding:28px 70px;box-sizing:border-box">Viewer</div>
<iframe id="g" src="${url}" style="border:0;margin-left:70px;width:857px;height:335px" sandbox="allow-scripts allow-same-origin allow-popups allow-modals"></iframe></body>`;
const srv = createServer((_, res) => { res.setHeader('content-type', 'text/html'); res.end(html); }).listen(0);
const port = srv.address().port;
const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 1000, height: 460 }, hasTouch: true, isMobile: true });
const p = await ctx.newPage();
await p.goto(`http://localhost:${port}/`);
const f = await (await p.waitForSelector('#g')).contentFrame();
await f.waitForSelector('.title-screen [data-bd-screen]', { timeout: 90000 });
await f.tap('.title-screen [data-bd-screen]');
await p.waitForTimeout(400);
const st = await f.evaluate(() => ({ fs: !!document.fullscreenElement, dlg: document.querySelector('dialog.bd-display')?.open, text: document.querySelector('dialog.bd-display p')?.textContent, tab: !document.querySelector('[data-bd-tab]')?.hidden }));
await p.screenshot({ path: `${out}/embedded-refused.png` });
const [pop] = await Promise.all([ctx.waitForEvent('page', { timeout: 5000 }).catch(() => null), f.tap('[data-bd-tab]')]);
const pass = !st.fs && st.dlg && st.tab && /inside this viewer/.test(st.text ?? '') && !!pop;
console.log(pass ? 'PASS' : 'FAIL', 'embedded viewer: note at once, opens the game in a new tab', JSON.stringify({ ...st, newTab: pop?.url() }));
await b.close(); srv.close();
process.exit(pass ? 0 : 1);
