// Imports hand-made / AI-made images into the game.
//
//   npm run art            (reads art-inbox/, writes packages/client/public/assets/graphics/)
//
// File names decide where an image goes (see docs/grafikk-prompter.md):
//   building-<look>-<3|6>-<n>.png      e.g. building-shop-3-1.png, building-bank-6-1.png
//   building-type-<type>-<3|6>-<n>.png e.g. building-type-bakery-3-1.png (beats the look)
//   person-<who>-<n>.png               e.g. person-corrado-1.png, person-nico.png, person-police-1.png
//                                      A wide picture with four poses side by side (stand, walk, walk, aim)
//                                      becomes an animated figure; a single figure is used as a still.
//   car-<model>-<front|rear>.png       e.g. car-sedan-front.png
//   ui-<name>.png                      e.g. ui-tommaso.png, ui-title.png, ui-briefing-c1.png, ui-panel.png
//   icon-<name>.png                    e.g. icon-extort.png (buttons)
//
// Each image gets its background removed (if it is not already transparent), is trimmed to the
// drawing, scaled to the size the game expects, and listed in manifest.json.

import { readdir, mkdir, writeFile, rm } from 'node:fs/promises';
import { join, basename, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = fileURLToPath(new URL('..', import.meta.url));
const inbox = process.env.ART_INBOX ?? join(root, 'art-inbox');
const out = process.env.ART_OUT ?? join(root, 'packages/client/public/assets/graphics');
const INSET = 0.14;

/** Target size in pixels (the game draws at half this size, so it stays sharp on high-DPI screens). */
function target(name) {
  let m;
  if ((m = /^building-(?:type-)?[a-z]+-(3|6)-/.exec(name))) return { cat: 'buildings', width: Math.round((+m[1] - INSET * 2) * 64 * 2) };
  if (name.startsWith('person-')) return { cat: 'people', height: 112 };
  if (name.startsWith('car-')) return { cat: 'cars', width: 260 };
  if (name.startsWith('portrait-')) return { cat: 'ui', width: 256, keepBg: true };
  if (name.startsWith('icon-')) return { cat: 'icons', width: 128 };
  if (name.startsWith('prop-')) return { cat: 'props', width: /ferris|pavilion|carousel|bandstand|motorboat/.test(name) ? 512 : 256 };
  if (name.startsWith('texture-')) return { cat: 'textures', width: 512, keepBg: true, seamless: true };
  if (/^ui-(title|safehouse|win|lose|lobby)$/.test(name)) return { cat: 'ui', width: 1600, keepBg: true };
  if (name.startsWith('ui-briefing-')) return { cat: 'ui', width: 1200, keepBg: true };
  if (name === 'ui-logo') return { cat: 'ui', width: 1200 };
  if (name === 'ui-panel' || name === 'ui-paper') return { cat: 'ui', width: 1024, keepBg: true };
  if (name === 'ui-button') return { cat: 'ui', width: 512, keepBg: true };
  if (name === 'ui-tommaso') return { cat: 'ui', width: 256, keepBg: true };
  if (name.startsWith('ui-')) return { cat: 'ui', width: 256 };
  return null;
}

/** Makes the background transparent by flood-filling from the border with the corner colour. */
function removeBackground(data, w, h) {
  const px = (x, y) => (y * w + x) * 4;
  const corners = [px(0, 0), px(w - 1, 0), px(0, h - 1), px(w - 1, h - 1)];
  if (corners.every((i) => data[i + 3] < 16)) return false; // already transparent
  const bg = [0, 1, 2].map((c) => corners.reduce((a, i) => a + data[i + c], 0) / 4);
  // image models sometimes paint a grey-and-white "transparency" checkerboard: any light, colourless
  // pixel reached from the border counts as background as well
  const checker = (i) => Math.min(data[i], data[i + 1], data[i + 2]) > 200 && Math.max(data[i], data[i + 1], data[i + 2]) - Math.min(data[i], data[i + 1], data[i + 2]) < 12;
  const dist = (i) => (checker(i) ? 0 : Math.hypot(data[i] - bg[0], data[i + 1] - bg[1], data[i + 2] - bg[2]));
  const seen = new Uint8Array(w * h);
  const stack = [];
  for (let x = 0; x < w; x++) { stack.push(x, 0, x, h - 1); }
  for (let y = 0; y < h; y++) { stack.push(0, y, w - 1, y); }
  while (stack.length) {
    const y = stack.pop(), x = stack.pop();
    if (x < 0 || y < 0 || x >= w || y >= h) continue;
    const k = y * w + x;
    if (seen[k]) continue;
    seen[k] = 1;
    const i = k * 4;
    const d = dist(i);
    if (d > 60) continue;
    data[i + 3] = d < 34 ? 0 : Math.min(data[i + 3], Math.round(((d - 34) / 26) * 255)); // soft edge
    stack.push(x + 1, y, x - 1, y, x, y + 1, x, y - 1);
  }
  return true;
}

/** Removes the thin coloured halo image generators leave around transparent cut-outs. */
function defringe(data, w, h) {
  const a = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : data[(y * w + x) * 4 + 3]);
  const kill = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const v = a(x, y);
    if (v === 0 || v >= 250) continue;
    if (a(x - 2, y) < 10 || a(x + 2, y) < 10 || a(x, y - 2) < 10 || a(x, y + 2) < 10) kill.push((y * w + x) * 4 + 3);
  }
  for (const i of kill) data[i] = 0;
}

/**
 * Measures the slope of the two lower edges of a building's ground diamond (0.5 is the game's 2:1 angle).
 * Image models tend to draw true isometric (about 0.58–0.65). Returns null when no clear diamond is found.
 */
export function groundSlope(data, w, h) {
  const A = (x, y) => data[(y * w + x) * 4 + 3] > 128;
  let by = h - 1;
  for (; by > 0; by--) { let c = 0; for (let x = 0; x < w; x++) if (A(x, by)) c++; if (c > 3) break; }
  const L = [], R = [];
  for (let y = by; y > by - h * 0.5 && y > 0; y--) {
    let l = -1, r = -1;
    for (let x = 0; x < w; x++) if (A(x, y)) { if (l < 0) l = x; r = x; }
    if (l >= 0) { L.push([l, y]); R.push([r, y]); }
  }
  if (L.length < 40) return null;
  const lc = L.reduce((a, b) => (b[0] < a[0] ? b : a)), rc = R.reduce((a, b) => (b[0] > a[0] ? b : a));
  const fit = (pts, cy) => {
    const span = by - cy;
    const q = pts.filter(([, y]) => y < by - span * 0.25 && y > cy + span * 0.25);
    if (q.length < 20) return null;
    let mx = 0, my = 0;
    for (const [x, y] of q) { mx += x; my += y; }
    mx /= q.length; my /= q.length;
    let a = 0, b = 0;
    for (const [x, y] of q) { a += (x - mx) * (y - my); b += (x - mx) ** 2; }
    return Math.abs(a / b);
  };
  const sl = fit(L, lc[1]), sr = fit(R, rc[1]);
  if (sl === null || sr === null) return null;
  return { left: sl, right: sr, mean: (sl + sr) / 2 };
}

/** Finds the pavement diamond at the bottom of a building picture: its lowest corner and its width. */
function footprint(data, w, h, box) {
  const A = (x, y) => data[(y * w + x) * 4 + 3];
  const bottom = box.top + box.height - 1;
  let sum = 0, cnt = 0;
  for (let x = box.left; x < box.left + box.width; x++) if (A(x, bottom) > 128) { sum += x; cnt++; }
  const bx = cnt ? sum / cnt : box.left + box.width / 2;
  let L = bx, R = bx;
  for (let d = 1; d < box.height / 2; d++) {
    const y = bottom - d;
    let l = -1, r = -1;
    for (let x = box.left; x < box.left + box.width; x++) if (A(x, y) > 128) { if (l < 0) l = x; r = x; }
    if (l < 0) break;
    const ok = (span) => span >= 2 * d - 12;
    if (ok(bx - l)) L = Math.min(L, l);
    if (ok(r - bx)) R = Math.max(R, r);
    if (!ok(bx - l) && !ok(r - bx)) break;
  }
  let width = R - L;
  // walls, gates or railings in front hide the pavement: fall back to the whole picture
  if (width < box.width * 0.75) width = box.width;
  return { bottomX: bx, width };
}

function bbox(data, w, h) {
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (data[(y * w + x) * 4 + 3] > 24) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  return x1 < 0 ? null : { left: x0, top: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
}

/** Clears pockets of plain white background trapped between legs and arms (the border flood fill can't reach them). */
/**
 * Peels the light grey halo that image models leave around a figure (soft white-ish shadow and
 * anti-aliasing against the white background): edge pixels that are pale and colourless go, a few
 * pixels deep, so the figure does not get a white outline on the dark street.
 */
function peelLight(data, w, h, passes = 3) {
  const A = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : data[(y * w + x) * 4 + 3]);
  for (let p = 0; p < passes; p++) {
    const kill = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (data[i + 3] === 0) continue;
      if (A(x - 1, y) && A(x + 1, y) && A(x, y - 1) && A(x, y + 1)) continue;
      const lo = Math.min(data[i], data[i + 1], data[i + 2]), hi = Math.max(data[i], data[i + 1], data[i + 2]);
      if (lo > 165 && hi - lo < 28) kill.push(i + 3);
    }
    if (!kill.length) break;
    for (const i of kill) data[i] = 0;
  }
}

function clearWhitePockets(data, w, h, minSize = 40, level = 246) {
  const white = (k) => { const i = k * 4; return data[i + 3] > 200 && data[i] > level && data[i + 1] > level && data[i + 2] > level; };
  const seen = new Uint8Array(w * h);
  for (let start = 0; start < w * h; start++) {
    if (seen[start] || !white(start)) continue;
    const stack = [start], comp = [];
    seen[start] = 1;
    while (stack.length) {
      const k = stack.pop(); comp.push(k);
      const x = k % w, y = (k - x) / w;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const nk = ny * w + nx;
        if (!seen[nk] && white(nk)) { seen[nk] = 1; stack.push(nk); }
      }
    }
    if (comp.length >= minSize) for (const k of comp) data[k * 4 + 3] = 0;
  }
}

/**
 * Hides the seams of a tiling texture: blends the picture with a copy shifted by half its size,
 * using the shifted copy near the edges (where the original's seams are) and the original in the middle.
 */
function makeSeamless(data, w, h) {
  const src = Buffer.from(data);
  const hw = w / 2, hh = h / 2;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    // weight of the original: 1 in the middle, 0 at the edges
    const wx = 1 - Math.abs(x - hw) / hw, wy = 1 - Math.abs(y - hh) / hh;
    const a = Math.min(1, Math.min(wx, wy) * 2.2);
    const sx = (x + Math.floor(hw)) % w, sy = (y + Math.floor(hh)) % h;
    const i = (y * w + x) * 4, j = (sy * w + sx) * 4;
    for (let c = 0; c < 4; c++) data[i + c] = Math.round(src[i + c] * a + src[j + c] * (1 - a));
  }
}

/** Keeps the figure in one pose cell and clears stray bits of the neighbouring poses (a hand, a gun barrel). */
function keepFigure(data, w, h, lo = 0, hi = w) {
  const label = new Int32Array(w * h).fill(-1);
  const comps = [];
  for (let start = 0; start < w * h; start++) {
    if (label[start] >= 0 || data[start * 4 + 3] <= 24) continue;
    const id = comps.length, stack = [start];
    let n = 0, x0 = w, x1 = 0;
    label[start] = id;
    while (stack.length) {
      const k = stack.pop(); n++;
      const x = k % w, y = (k - x) / w;
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const nk = ny * w + nx;
        if (label[nk] < 0 && data[nk * 4 + 3] > 24) { label[nk] = id; stack.push(nk); }
      }
    }
    comps.push({ n, x0, x1 });
  }
  if (comps.length < 2) return;
  const main = comps.reduce((a, c) => (c.n > a.n ? c : a));
  // pieces touching the cell's side edges, or lying well outside the main figure, belong to a neighbour
  const drop = comps.map((c) => c !== main && (c.x0 <= lo + 1 || c.x1 >= hi - 2 || c.x1 < main.x0 - 4 || c.x0 > main.x1 + 4));
  for (let k = 0; k < w * h; k++) if (label[k] >= 0 && drop[label[k]]) data[k * 4 + 3] = 0;
}

/** Splits a 4-pose sheet into equal frames that share one baseline, and writes them as a strip. */
/** Middle of the legs: the opaque pixels in the lowest quarter of the figure. */
function legsCentre(data, w, h, b) {
  let sum = 0, n = 0;
  for (let y = Math.round(b.top + b.height * 0.75); y < b.top + b.height; y++) for (let x = b.left; x < b.left + b.width; x++) if (data[(y * w + x) * 4 + 3] > 128) { sum += x; n++; }
  return n ? sum / n : b.left + b.width / 2;
}

async function importSheet(data, w, h, name, height, cols = 4) {
  const boxes = [];
  let cw;
  if (cols === 5) {
    // the poses are not evenly spaced: cut where the fewest pixels are, near each expected boundary
    cw = w;
    const colSum = new Float64Array(w);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (data[(y * w + x) * 4 + 3] > 24) colSum[x]++;
    // the legs are clearly apart (guns are held higher up): find the five groups of leg columns first
    let top = h, bot = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x += 4) if (data[(y * w + x) * 4 + 3] > 24) { if (y < top) top = y; if (y > bot) bot = y; }
    const legs = new Uint8Array(w);
    for (let y = Math.round(bot - (bot - top) * 0.22); y <= bot; y++) for (let x = 0; x < w; x++) if (data[(y * w + x) * 4 + 3] > 24) legs[x] = 1;
    // the leg columns fall into five clusters, one per figure (k-means from evenly spaced starting points;
    // a wide stance can leave a bigger gap between two feet than between two figures)
    const xs = [];
    for (let x = 0; x < w; x++) if (legs[x]) xs.push(x);
    if (xs.length < cols) return null;
    let centres = Array.from({ length: cols }, (_, i) => xs[0] + ((xs[xs.length - 1] - xs[0]) * (i + 0.5)) / cols);
    let assign = new Int32Array(xs.length);
    for (let it = 0; it < 30; it++) {
      xs.forEach((x, j) => { let b = 0; for (let i = 1; i < cols; i++) if (Math.abs(x - centres[i]) < Math.abs(x - centres[b])) b = i; assign[j] = b; });
      const sum = new Array(cols).fill(0), cnt = new Array(cols).fill(0);
      xs.forEach((x, j) => { sum[assign[j]] += x; cnt[assign[j]]++; });
      centres = centres.map((c, i) => (cnt[i] ? sum[i] / cnt[i] : c));
    }
    const groups = Array.from({ length: cols }, () => [Infinity, -Infinity]);
    xs.forEach((x, j) => { const g = groups[assign[j]]; g[0] = Math.min(g[0], x); g[1] = Math.max(g[1], x); });
    if (groups.some((g) => g[0] > g[1])) return null;
    // then cut where the fewest pixels are between one figure's legs and the next
    const cuts = [0];
    for (let i = 1; i < cols; i++) {
      let best = groups[i - 1][1] + 1;
      for (let x = best; x < groups[i][0]; x++) if (colSum[x] < colSum[best]) best = x;
      cuts.push(best);
    }
    cuts.push(w);
    // each connected piece goes to the figure whose legs it contains; a piece holding two figures' legs
    // (they touch) is split at the cut; loose pieces (a hat, a gun) go to the nearest legs
    const label = new Int32Array(w * h).fill(-1);
    const legY = Math.round(bot - (bot - top) * 0.22);
    const owner = [];
    const groupOf = (x) => groups.findIndex((g) => x >= g[0] - 6 && x <= g[1] + 6);
    for (let start = 0; start < w * h; start++) {
      if (label[start] >= 0 || data[start * 4 + 3] <= 24) continue;
      const id = owner.length, stack = [start];
      const legCount = new Array(cols).fill(0);
      let sx = 0, n = 0;
      label[start] = id;
      while (stack.length) {
        const k = stack.pop(); n++;
        const x = k % w, y = (k - x) / w;
        sx += x;
        if (y >= legY) { const g = groupOf(x); if (g >= 0) legCount[g]++; }
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const nk = ny * w + nx;
          if (label[nk] < 0 && data[nk * 4 + 3] > 24) { label[nk] = id; stack.push(nk); }
        }
      }
      const withLegs = legCount.filter((c) => c > 20).length;
      if (n < 30) owner.push(-2); // speck
      else if (withLegs === 1) owner.push(legCount.indexOf(Math.max(...legCount)));
      else if (withLegs > 1) owner.push(-1); // split by the cuts
      else {
        const cx = sx / n;
        let best = 0;
        groups.forEach((g, i) => { if (Math.abs((g[0] + g[1]) / 2 - cx) < Math.abs((groups[best][0] + groups[best][1]) / 2 - cx)) best = i; });
        owner.push(best);
      }
    }
    for (let i = 0; i < cols; i++) {
      const part = Buffer.alloc(w * h * 4);
      for (let k = 0; k < w * h; k++) {
        const l = label[k];
        if (l < 0) continue;
        const o = owner[l], x = k % w;
        if (o === i || (o === -1 && x >= cuts[i] && x < cuts[i + 1])) data.copy(part, k * 4, k * 4, k * 4 + 4);
      }
      const b = bbox(part, w, h);
      if (!b) return null;
      boxes.push({ part, b });
    }
  } else {
    cw = Math.floor(w / cols);
    for (let i = 0; i < cols; i++) {
      const part = Buffer.alloc(cw * h * 4);
      for (let y = 0; y < h; y++) data.copy(part, y * cw * 4, (y * w + i * cw) * 4, (y * w + i * cw + cw) * 4);
      keepFigure(part, cw, h);
      const b = bbox(part, cw, h);
      if (!b) return null;
      boxes.push({ part, b });
    }
  }
  const top = Math.min(...boxes.map((x) => x.b.top));
  const bottom = Math.max(...boxes.map((x) => x.b.top + x.b.height));
  // a pose centred on its legs needs room for the gun on one side and the same on the other
  for (const x of boxes) x.cx = cols === 5 ? legsCentre(x.part, cw, h, x.b) : x.b.left + x.b.width / 2;
  const fw = Math.min(cw, Math.ceil(Math.max(...boxes.map((x) => 2 * Math.max(x.cx - x.b.left, x.b.left + x.b.width - x.cx)))) + 8);
  const fh = bottom - top;
  const scale = height / fh;
  const outW = Math.round(fw * scale), outH = height;
  const frames = [];
  for (const { part, cx } of boxes) {
    // centre each pose on its own middle (a pose holding a gun out on its legs, so the body does not
    // jump when the gun appears); keep the common top/bottom so the feet line up
    const want = Math.round(cx - fw / 2);
    const left = Math.max(0, want), right = Math.min(cw, want + fw);
    // (sharp resizes before it extends, so pad first and resize in a second pass)
    const padded = await sharp(part, { raw: { width: cw, height: h, channels: 4 } })
      .extract({ left, top, width: right - left, height: fh })
      .extend({ left: left - want, right: want + fw - right, background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png().toBuffer();
    const img = await sharp(padded).resize({ width: outW, height: outH, fit: 'fill' }).png().toBuffer();
    frames.push(img);
  }
  const strip = await sharp({ create: { width: outW * cols, height: outH, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite(frames.map((input, i) => ({ input, left: i * outW, top: 0 })))
    .png({ compressionLevel: 9 }).toBuffer();
  await writeFile(join(out, 'people', `${name}.png`), strip);
  return { file: `people/${name}.png`, w: outW, h: outH, frames: cols };
}

async function main() {
  let files;
  try { files = (await readdir(inbox)).filter((f) => /\.(png|webp|jpe?g)$/i.test(f)); }
  catch { console.log(`No ${inbox} folder. Put your images there first.`); return; }
  const manifest = { version: 1, buildings: {}, people: {}, cars: {}, ui: {}, icons: {}, props: {}, textures: {} };
  for (const cat of ['buildings', 'people', 'cars', 'ui', 'icons', 'props', 'textures']) await mkdir(join(out, cat), { recursive: true });
  let ok = 0;
  for (const f of files.sort()) {
    const name = basename(f, extname(f)).toLowerCase().replace(/[^a-z0-9-]/g, '-');
    const t = target(name);
    if (!t) { console.warn(`  ? ${f}: unknown name, skipped (see docs/grafikk-prompter.md)`); continue; }
    const img = sharp(join(inbox, f)).ensureAlpha();
    let { data, info } = await img.raw().toBuffer({ resolveWithObject: true });
    const removed = t.keepBg ? false : removeBackground(data, info.width, info.height);
    if (!t.keepBg) defringe(data, info.width, info.height);
    if (t.cat === 'people' && removed) { clearWhitePockets(data, info.width, info.height); defringe(data, info.width, info.height); }
    // bodies and guns on the ground lie on dark asphalt, where any pale halo shows as a white outline
    // icons are small: white rings and fills inside them (a target's bullseye) read as holes in the page
    if (t.cat === 'icons' && removed) { clearWhitePockets(data, info.width, info.height, 12, 225); defringe(data, info.width, info.height); }
    if (/^prop-(fallen|gun)-/.test(name) && removed) { clearWhitePockets(data, info.width, info.height); peelLight(data, info.width, info.height); defringe(data, info.width, info.height); }
    if (t.cat === 'people' && info.width / info.height >= 1.3) {
      // aim sheets hold five poses: the same person aiming each of the five guns
      const cols = /-aim(-back)?$/.test(name) ? 5 : 4;
      const r = await importSheet(data, info.width, info.height, name, t.height, cols);
      if (!r) { console.warn(`  ! ${f}: could not find ${cols} poses`); continue; }
      const key = name.replace(/^person-/, '');
      manifest.people[key] = r;
      ok++;
      console.log(`  ✓ ${f} → people/${name}.png (${r.frames} poses, ${r.w}×${r.h} each${removed ? ', background removed' : ''})`);
      continue;
    }
    let note = '';
    if (t.seamless) { makeSeamless(data, info.width, info.height); note = ', made seamless'; }
    if (t.cat === 'buildings') {
      // squash true-isometric pictures to the game's 2:1 angle so the ground edges line up with the streets
      const sl = groundSlope(data, info.width, info.height);
      if (sl && sl.mean > 0.52 && sl.mean < 0.8) {
        const k = 0.5 / sl.mean;
        let src = sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } });
        // a picture that leans (one edge steeper than the other) is sheared level first
        const c = (sl.right - sl.left) / 2;
        if (Math.abs(c) > 0.02) {
          const r0 = await src.affine([[1, 0], [c, 1]], { background: { r: 0, g: 0, b: 0, alpha: 0 } }).raw().toBuffer({ resolveWithObject: true });
          src = sharp(r0.data, { raw: { width: r0.info.width, height: r0.info.height, channels: 4 } });
          info = r0.info;
        }
        const r = await src.resize({ width: info.width, height: Math.round(info.height * k), fit: 'fill' }).raw().toBuffer({ resolveWithObject: true });
        data = r.data; info = r.info;
        note = `, angle ${sl.mean.toFixed(2)} → 0.50`;
      } else if (sl) note = `, angle ${sl.mean.toFixed(2)}`;
    }
    const box = bbox(data, info.width, info.height);
    if (!box) { console.warn(`  ! ${f}: image is empty after removing the background`); continue; }
    let pipe = sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } }).extract(box);
    // buildings are scaled by their footprint (the pavement diamond), not by awnings or eaves sticking out
    let extra = {};
    if (t.cat === 'buildings') {
      const fp = footprint(data, info.width, info.height, box);
      const scale = t.width / fp.width;
      pipe = pipe.resize({ width: Math.round(box.width * scale) });
      extra = { ax: +((fp.bottomX - box.left) / box.width).toFixed(4), fw: t.width };
    } else pipe = t.width ? pipe.resize({ width: t.width }) : pipe.resize({ height: t.height });
    const file = `${name}.png`;
    const buf = await pipe.png({ compressionLevel: 9 }).toBuffer({ resolveWithObject: true });
    await writeFile(join(out, t.cat, file), buf.data);
    if (t.cat === 'buildings' || t.cat === 'props') {
      // lit windows glow at night: keep only the warm, bright pixels as an additive layer
      const raw = await sharp(buf.data).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      const d = raw.data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) {
        const r = d[i], g = d[i + 1], b = d[i + 2], a = d[i + 3];
        const warm = r > 170 && g > 110 && r - b > 70 && a > 200;
        if (warm) { const k = Math.min(1, (r + g - 260) / 200); d[i + 3] = Math.max(0, Math.round(255 * k)); if (d[i + 3] > 40) n++; }
        else d[i + 3] = 0;
      }
      if (n > 50) {
        const litFile = `${name}-lit.png`;
        await sharp(d, { raw: { width: raw.info.width, height: raw.info.height, channels: 4 } }).blur(0.6).png({ compressionLevel: 9 }).toFile(join(out, t.cat, litFile));
        extra.lit = `${t.cat}/${litFile}`;
      }
    }
    const key = name.replace(/^(building|person|car|ui|icon)-/, '');
    manifest[t.cat][key] = { file: `${t.cat}/${file}`, w: buf.info.width, h: buf.info.height, ...extra };
    ok++;
    console.log(`  ✓ ${f} → ${t.cat}/${file} (${buf.info.width}×${buf.info.height}${removed ? ', background removed' : ''}${note})`);
  }
  // person-<x>-aim(-back) sheets: <x> aiming each gun, from the front and from behind
  for (const [suffix, field] of [['-aim-back', 'aimBack'], ['-aim', 'aim']]) {
    for (const k of Object.keys(manifest.people).filter((x) => x.endsWith(suffix))) {
      const front = manifest.people[k.slice(0, -suffix.length)];
      if (front) front[field] = manifest.people[k];
      else console.warn(`  ! person-${k}: no sheet person-${k.slice(0, -suffix.length)}, skipped`);
      delete manifest.people[k];
    }
  }
  // person-<x>-back sheets belong to the front sheet <x>: the game shows them when the person walks away
  for (const k of Object.keys(manifest.people).filter((x) => x.endsWith('-back'))) {
    const front = manifest.people[k.replace(/-back$/, '')];
    if (front) front.back = manifest.people[k];
    else console.warn(`  ! person-${k}: no front sheet person-${k.replace(/-back$/, '')}, skipped`);
    delete manifest.people[k];
  }
  await writeFile(join(out, 'manifest.json'), JSON.stringify(manifest, null, 2));
  console.log(`${ok} image(s) imported. Restart or rebuild the game to see them.`);
}

if (process.argv.includes('--clear')) {
  for (const cat of ['buildings', 'people', 'cars', 'ui', 'icons', 'props', 'textures']) await rm(join(out, cat), { recursive: true, force: true });
  await rm(join(out, 'manifest.json'), { force: true });
  console.log('Removed all imported art; the game falls back to its own drawings.');
} else await main();
