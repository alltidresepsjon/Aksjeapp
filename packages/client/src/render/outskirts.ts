// What lies beyond the playable district: the boardwalk, the beach and the ocean on the south and east,
// and the rest of the city fading into the dark on the north and west. Purely decorative.

import { Container, Graphics, Sprite, Texture } from 'pixi.js';
import { PERIOD, ROAD, BLOCK, edgeSites, type MapData } from '@bg/shared';
import { artRng, canvas, css, groundFill, shade, toScreen } from './iso';
import type { ArtPack } from './artPack';
import { SPRITE_RES } from './tex/sprites';

const SEA = 34;

/**
 * An imported prop picture as a sprite standing on its base, scaled to a height (or width) in world pixels,
 * with its night-light layer when it has one. Null when the art pack has no such prop.
 */
export function packProp(pack: ArtPack | null, name: string, size: { h?: number; w?: number }, seed = 0): { sprite: Sprite; lit: Sprite | null } | null {
  const pic = pack?.prop(name, seed);
  if (!pic) return null;
  const k = size.h ? size.h / pic.tex.height : (size.w ?? 64) / pic.tex.width;
  const sprite = new Sprite(pic.tex);
  sprite.anchor.set(0.5, 0.98);
  sprite.scale.set(k);
  let lit: Sprite | null = null;
  if (pic.lit) { lit = new Sprite(pic.lit); lit.anchor.set(0.5, 0.98); lit.scale.set(k); lit.blendMode = 'add'; }
  return { sprite, lit };
}

function quad(g: Graphics, a: [number, number], b: [number, number], c: [number, number], d: [number, number]) {
  const p = [a, b, c, d].map(([x, y]) => toScreen(x, y)).flatMap((q) => [q.x, q.y]);
  g.poly(p);
}

export interface Outskirts {
  back: Container;
  /** Lit windows of the far city and lights on the pier, faded in at night. */
  night: Graphics;
  objects: { sprite: Sprite; depth: number; lit?: Sprite }[];
  steam: { x: number; y: number }[];
  /** The smugglers' boat at the landing, shown on nights it has tied up. */
  boat: { sprite: Sprite; lit: Sprite; depth: number } | null;
}

export function buildOutskirts(map: MapData, pack: ArtPack | null = null): Outskirts {
  const T = (n: string) => pack?.texture(n) ?? null;
  const seaTex = T('water'), sandTex = T('sand'), plankTex = T('planks'), asphaltTex = T('asphalt');
  const back = new Container();
  const g = new Graphics();
  const night = new Graphics();
  const rnd = artRng(map.w * 977 + map.h);
  const { w, h } = map;
  back.addChild(g);

  // ---- ocean, beach and boardwalk (south and east) ----
  quad(g, [w, -SEA], [w + SEA, -SEA], [w + SEA, h + SEA], [w, h + SEA]); g.fill(groundFill(seaTex, 4, 0x1a3442, 0xb0b8c0));
  quad(g, [-SEA, h], [w + SEA, h], [w + SEA, h + SEA], [-SEA, h + SEA]); g.fill(groundFill(seaTex, 4, 0x1a3442, 0xb0b8c0));
  // gentle swell lines
  for (let i = 0; i < 260; i++) {
    const side = rnd() < 0.5;
    const x = side ? w + 5.5 + rnd() * (SEA - 6) : -SEA + rnd() * (w + SEA * 2);
    const y = side ? -SEA + rnd() * (h + SEA * 2) : h + 5.5 + rnd() * (SEA - 6);
    const p = toScreen(x, y);
    g.moveTo(p.x - 9, p.y).quadraticCurveTo(p.x, p.y - 3, p.x + 9, p.y);
  }
  g.stroke({ width: 1.3, color: 0x5d8ea6, alpha: 0.35 });
  // beach
  quad(g, [-SEA, h + 2.3], [w + 5, h + 2.3], [w + 5, h + 5.2], [-SEA, h + 5.2]); g.fill(groundFill(sandTex, 3, 0xc8b58a, 0xe0d8c8));
  quad(g, [w + 2.3, -SEA], [w + 5.2, -SEA], [w + 5.2, h + 5.2], [w + 2.3, h + 5.2]); g.fill(groundFill(sandTex, 3, 0xc8b58a, 0xe0d8c8));
  for (let i = 0; i < (sandTex ? 0 : 160); i++) {
    const side = rnd() < 0.5;
    const x = side ? w + 2.4 + rnd() * 2.7 : -SEA + rnd() * (w + SEA);
    const y = side ? -SEA + rnd() * (h + SEA) : h + 2.4 + rnd() * 2.7;
    const p = toScreen(x, y);
    g.ellipse(p.x, p.y, 3 + rnd() * 5, 1.5 + rnd() * 2).fill({ color: shade(0xc8b58a, 0.9 + rnd() * 0.2), alpha: 0.7 });
  }
  // surf
  quad(g, [-SEA, h + 5.1], [w + 5.1, h + 5.1], [w + 5.1, h + 5.5], [-SEA, h + 5.5]); g.fill({ color: 0xe8efe8, alpha: 0.55 });
  quad(g, [w + 5.1, -SEA], [w + 5.5, -SEA], [w + 5.5, h + 5.5], [w + 5.1, h + 5.5]); g.fill({ color: 0xe8efe8, alpha: 0.55 });
  // sea wall and boardwalk planks
  quad(g, [-SEA, h], [w + 0.4, h], [w + 0.4, h + 0.35], [-SEA, h + 0.35]); g.fill({ color: 0x6b6962 });
  quad(g, [w, -SEA], [w + 0.35, -SEA], [w + 0.35, h + 0.4], [w, h + 0.4]); g.fill({ color: 0x6b6962 });
  quad(g, [-SEA, h + 0.35], [w + 2.3, h + 0.35], [w + 2.3, h + 2.3], [-SEA, h + 2.3]); g.fill(groundFill(plankTex, 2.6, 0x8a6a46, 0xd0c8c0, true));
  quad(g, [w + 0.35, -SEA], [w + 2.3, -SEA], [w + 2.3, h + 2.3], [w + 0.35, h + 2.3]); g.fill(groundFill(plankTex, 2.6, 0x8a6a46, 0xd0c8c0));
  for (let x = -SEA; x < w + 2.3; x += 0.33) { const a = toScreen(x, h + 0.35), b = toScreen(x, h + 2.3); g.moveTo(a.x, a.y).lineTo(b.x, b.y); }
  for (let y = -SEA; y < h + 0.35; y += 0.33) { const a = toScreen(w + 0.35, y), b = toScreen(w + 2.3, y); g.moveTo(a.x, a.y).lineTo(b.x, b.y); }
  g.stroke({ width: 1, color: 0x5a4430, alpha: plankTex ? 0 : 0.55 });
  // railing on the beach side
  for (let x = -SEA; x < w + 2.3; x += 0.5) { const p = toScreen(x, h + 2.25); g.moveTo(p.x, p.y).lineTo(p.x, p.y - 7); }
  for (let y = -SEA; y < h + 2.3; y += 0.5) { const p = toScreen(w + 2.25, y); g.moveTo(p.x, p.y).lineTo(p.x, p.y - 7); }
  g.stroke({ width: 1.2, color: 0xe0d6c0, alpha: 0.85 });
  { const a = toScreen(-SEA, h + 2.25), b = toScreen(w + 2.25, h + 2.25), c = toScreen(w + 2.25, -SEA); g.moveTo(a.x, a.y - 7).lineTo(b.x, b.y - 7).lineTo(c.x, c.y - 7).stroke({ width: 1.6, color: 0xe0d6c0, alpha: 0.9 }); }

  // ---- the amusement pier with a Ferris wheel (south-east) ----
  const sites = edgeSites(map);
  const objects: Outskirts['objects'] = [];
  let boat: Outskirts['boat'] = null;
  if (sites.landing) {
    // a plain wooden jetty and, some nights, a rum-runner's motorboat
    const lx = sites.landing.x + 0.75, ly0 = h + 2.3, ly1 = h + 9;
    quad(g, [lx, ly0], [lx + 1.5, ly0], [lx + 1.5, ly1], [lx, ly1]); g.fill(groundFill(plankTex, 2.6, 0x6e5236, 0xb8a898));
    for (let y = ly0; y < ly1; y += 0.33) { const a = toScreen(lx, y), b = toScreen(lx + 1.5, y); g.moveTo(a.x, a.y).lineTo(b.x, b.y); }
    g.stroke({ width: 1, color: 0x3a2a1a, alpha: 0.5 });
    for (let y = ly0 + 0.6; y < ly1; y += 1.4) for (const x of [lx, lx + 1.5]) { const p = toScreen(x, y); g.moveTo(p.x, p.y).lineTo(p.x, p.y + 9); }
    g.stroke({ width: 2, color: 0x2e2216, alpha: 0.9 });
    const bp = toScreen(lx + 2.6, ly1 - 1.5);
    const pb = packProp(pack, 'motorboat', { w: 130 });
    if (pb) {
      pb.sprite.anchor.set(0.5, 0.75); pb.sprite.position.set(bp.x, bp.y);
      const bl = pb.lit ?? new Sprite(Texture.EMPTY); bl.anchor.set(0.5, 0.75); bl.position.set(bp.x, bp.y);
      boat = { sprite: pb.sprite, lit: bl, depth: lx + ly1 + 40 };
    } else {
      const art = motorboat();
      const bs = new Sprite(Texture.from(art.day)); bs.anchor.set(0.5, 0.75); bs.scale.set(1 / SPRITE_RES); bs.position.set(bp.x, bp.y);
      const bl = new Sprite(Texture.from(art.lit)); bl.anchor.set(0.5, 0.75); bl.scale.set(1 / SPRITE_RES); bl.position.set(bp.x, bp.y); bl.blendMode = 'add';
      boat = { sprite: bs, lit: bl, depth: lx + ly1 + 40 };
    }
  }
  const px = sites.amusement ? sites.amusement.x : Math.max(4, w - 9), py0 = h + 2.3, py1 = h + 14;
  if (sites.amusement) {
  quad(g, [px, py0], [px + 3, py0], [px + 3, py1], [px, py1]); g.fill(groundFill(plankTex, 2.6, 0x7a5c3c, 0xc8b8a8));
  for (let y = py0; y < py1; y += 0.33) { const a = toScreen(px, y), b = toScreen(px + 3, y); g.moveTo(a.x, a.y).lineTo(b.x, b.y); }
  g.stroke({ width: 1, color: 0x4a3420, alpha: 0.5 });
  for (let y = py0 + 0.5; y < py1; y += 1.5) for (const x of [px, px + 3]) { const p = toScreen(x, y); g.moveTo(p.x, p.y).lineTo(p.x, p.y + 10); }
  g.stroke({ width: 2, color: 0x3a2a1a, alpha: 0.9 });
  // imported pictures when the art pack has them, otherwise the drawings below
  const place = (name: string, size: { h?: number; w?: number }, tx: number, ty: number, depth: number, fallback: (() => { day: HTMLCanvasElement; lit: HTMLCanvasElement }) | null) => {
    const q = toScreen(tx, ty);
    const pp = packProp(pack, name, size);
    if (pp) {
      pp.sprite.position.set(q.x, q.y); pp.lit?.position.set(q.x, q.y);
      objects.push({ sprite: pp.sprite, depth, lit: pp.lit ?? undefined });
    } else if (fallback) {
      const art = fallback();
      const ds = new Sprite(Texture.from(art.day)); ds.anchor.set(0.5, 1); ds.scale.set(1 / SPRITE_RES); ds.position.set(q.x, q.y);
      const dl = new Sprite(Texture.from(art.lit)); dl.anchor.set(0.5, 1); dl.scale.set(1 / SPRITE_RES); dl.position.set(q.x, q.y); dl.blendMode = 'add';
      objects.push({ sprite: ds, depth, lit: dl });
    }
  };
  place('ferris-wheel', { h: 210 }, px + 1.5, py1 - 1.6, px + py1 + 50, ferrisWheel);
  place('carousel', { w: 100 }, px + 1.5, py0 + 7.4, px + py0 + 7.4 + 50, null);
  place('pavilion', { w: 180 }, px + 1.5, py0 + 3.5, px + py0 + 5 + 50, pavilion);
  }

  // ---- the rest of the city to the north and west, fading into the dark ----
  const city = new Graphics();
  back.addChild(city);
  const blocks: { x: number; y: number; ring: number }[] = [];
  for (let ring = 1; ring <= 3; ring++) {
    for (let bx = -ring; bx < map.bw; bx++) blocks.push({ x: bx * PERIOD + ROAD, y: -ring * PERIOD + ROAD, ring });
    for (let by = -ring + 1; by < map.bh; by++) blocks.push({ x: -ring * PERIOD + ROAD, y: by * PERIOD + ROAD, ring });
  }
  // asphalt under the far city
  quad(city, [-3 * PERIOD, -3 * PERIOD], [w, -3 * PERIOD], [w, 0], [-3 * PERIOD, 0]); city.fill(groundFill(asphaltTex, 3, 0x1e2024, 0x707070));
  quad(city, [-3 * PERIOD, 0], [0, 0], [0, h], [-3 * PERIOD, h]); city.fill(groundFill(asphaltTex, 3, 0x1e2024, 0x707070));
  blocks.sort((a, b) => a.x + a.y - (b.x + b.y));
  const boxes: { x: number; y: number; s: number; hgt: number; col: number; ring: number }[] = [];
  for (const b of blocks) {
    quad(city, [b.x - 0.35, b.y - 0.35], [b.x + BLOCK + 0.35, b.y - 0.35], [b.x + BLOCK + 0.35, b.y + BLOCK + 0.35], [b.x - 0.35, b.y + BLOCK + 0.35]);
    city.fill({ color: 0x4a4944 });
    const quadLots = rnd() < 0.8;
    const lots = quadLots ? [[0, 0], [3, 0], [0, 3], [3, 3]] : [[0, 0]];
    for (const [ox, oy] of lots) {
      const s = quadLots ? 2.7 : 5.6;
      boxes.push({ x: b.x + ox + 0.15, y: b.y + oy + 0.15, s, hgt: 30 + rnd() * (quadLots ? 70 : 140), col: shade([0x6a3a30, 0x5a4a40, 0x7a6a58, 0x4a4e56, 0x5e4038][Math.floor(rnd() * 5)], 0.75), ring: b.ring });
    }
  }
  boxes.sort((a, b) => a.x + a.y + a.s - (b.x + b.y + b.s));
  for (const bx of boxes) {
    const { x, y, s, hgt, col } = bx;
    const T = toScreen(x, y), R = toScreen(x + s, y), B = toScreen(x + s, y + s), L = toScreen(x, y + s);
    city.poly([L.x, L.y, B.x, B.y, B.x, B.y - hgt, L.x, L.y - hgt]).fill({ color: shade(col, 0.95) });
    city.poly([B.x, B.y, R.x, R.y, R.x, R.y - hgt, B.x, B.y - hgt]).fill({ color: shade(col, 0.7) });
    city.poly([T.x, T.y - hgt, R.x, R.y - hgt, B.x, B.y - hgt, L.x, L.y - hgt]).fill({ color: shade(col, 0.55) });
    // windows (dark by day, lit by night)
    const floors = Math.floor(hgt / 18);
    for (let f = 0; f < floors; f++) for (let k = 0; k < Math.round(s * 1.4); k++) {
      const u = (k + 0.5) / Math.round(s * 1.4);
      for (const face of [0, 1]) {
        const p = face === 0 ? { x: L.x + (B.x - L.x) * u, y: L.y + (B.y - L.y) * u } : { x: B.x + (R.x - B.x) * u, y: B.y + (R.y - B.y) * u };
        const wy = p.y - 8 - f * 18;
        city.rect(p.x - 2.5, wy - 6, 5, 7).fill({ color: 0x1a1e24, alpha: 0.8 });
        if (rnd() < 0.45) night.rect(p.x - 2.5, wy - 6, 5, 7).fill({ color: rnd() < 0.85 ? 0xffd27a : 0xbfe0ff, alpha: 0.9 });
      }
    }
  }
  // haze that thickens with distance
  for (let ring = 1; ring <= 3; ring++) {
    const a = 0.12 + ring * 0.14;
    const x0 = -ring * PERIOD, y0 = -ring * PERIOD;
    quad(city, [x0, y0], [w + 2, y0], [w + 2, y0 + PERIOD], [x0, y0 + PERIOD]); city.fill({ color: 0x0b0d12, alpha: a });
    quad(city, [x0, y0 + PERIOD], [x0 + PERIOD, y0 + PERIOD], [x0 + PERIOD, h + 2], [x0, h + 2]); city.fill({ color: 0x0b0d12, alpha: a });
  }
  back.addChild(night);
  night.alpha = 0;

  // manholes that steam
  const steam: { x: number; y: number }[] = [];
  for (let i = 0; i < 400 && steam.length < 7; i++) {
    const x = Math.floor(rnd() * w), y = Math.floor(rnd() * h);
    if (map.tiles[y * w + x] === 0) steam.push({ x: x + 0.5, y: y + 0.5 });
  }
  return { back, night, objects, steam, boat };
}

function motorboat() {
  const W = 150, H = 80;
  const [day, c] = canvas(W * SPRITE_RES, H * SPRITE_RES);
  const [lit, l] = canvas(W * SPRITE_RES, H * SPRITE_RES);
  c.scale(SPRITE_RES, SPRITE_RES); l.scale(SPRITE_RES, SPRITE_RES);
  // a long mahogany rum-runner seen from the south-east, bow pointing up-right
  c.fillStyle = 'rgba(200,230,240,0.35)'; c.beginPath(); c.ellipse(70, 60, 62, 12, -0.45, 0, 7); c.fill();
  c.fillStyle = '#5a2e1a'; c.beginPath(); c.moveTo(20, 66); c.lineTo(128, 18); c.lineTo(136, 24); c.lineTo(40, 74); c.closePath(); c.fill();
  c.fillStyle = '#7a4226'; c.beginPath(); c.moveTo(20, 58); c.lineTo(128, 10); c.lineTo(136, 24); c.lineTo(20, 66); c.closePath(); c.fill();
  c.fillStyle = '#e8e0cc'; c.fillRect(60, 30, 22, 10);
  for (let i = 0; i < 5; i++) { c.fillStyle = '#8a6a3a'; c.fillRect(30 + i * 9, 50 - i * 4, 8, 7); c.strokeStyle = '#3a2a1a'; c.strokeRect(30 + i * 9, 50 - i * 4, 8, 7); }
  c.fillStyle = '#1a1a1a'; c.fillRect(92, 22, 3, 14);
  l.fillStyle = 'rgba(255,210,120,0.95)'; l.beginPath(); l.arc(93.5, 20, 3, 0, 7); l.fill();
  l.fillStyle = 'rgba(255,210,120,0.25)'; l.beginPath(); l.arc(93.5, 22, 14, 0, 7); l.fill();
  return { day, lit };
}

function ferrisWheel() {
  const W = 200, H = 240, R = 82, cx = W / 2, cy = 100;
  const [day, c] = canvas(W * SPRITE_RES, H * SPRITE_RES);
  const [lit, l] = canvas(W * SPRITE_RES, H * SPRITE_RES);
  c.scale(SPRITE_RES, SPRITE_RES); l.scale(SPRITE_RES, SPRITE_RES);
  c.strokeStyle = '#d8d0c0'; c.lineWidth = 3;
  c.beginPath(); c.moveTo(cx - 50, H - 4); c.lineTo(cx, cy); c.lineTo(cx + 50, H - 4); c.stroke();
  c.beginPath(); c.arc(cx, cy, R, 0, 7); c.stroke();
  c.lineWidth = 1.4; c.beginPath(); c.arc(cx, cy, R - 10, 0, 7); c.stroke();
  for (let i = 0; i < 16; i++) { const a = (i / 16) * Math.PI * 2; c.beginPath(); c.moveTo(cx, cy); c.lineTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R); c.stroke(); }
  const cols = ['#b23a3a', '#2f5a9a', '#d8b25a', '#2f7a4a'];
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2, gx = cx + Math.cos(a) * R, gy = cy + Math.sin(a) * R;
    c.fillStyle = cols[i % 4]; c.fillRect(gx - 6, gy + 1, 12, 10); c.fillStyle = '#1a1a1a'; c.fillRect(gx - 7, gy, 14, 2);
  }
  c.fillStyle = '#e8e0cc'; c.beginPath(); c.arc(cx, cy, 6, 0, 7); c.fill();
  for (let i = 0; i < 48; i++) {
    const a = (i / 48) * Math.PI * 2;
    l.fillStyle = i % 3 === 0 ? 'rgba(255,120,120,0.95)' : 'rgba(255,230,150,0.95)';
    l.beginPath(); l.arc(cx + Math.cos(a) * R, cy + Math.sin(a) * R, 1.8, 0, 7); l.fill();
  }
  for (let i = 0; i < 16; i++) { const a = (i / 16) * Math.PI * 2; l.fillStyle = 'rgba(255,230,150,0.8)'; l.beginPath(); l.arc(cx + Math.cos(a) * R * 0.55, cy + Math.sin(a) * R * 0.55, 1.4, 0, 7); l.fill(); }
  return { day, lit };
}

function pavilion() {
  const W = 180, H = 130;
  const [day, c] = canvas(W * SPRITE_RES, H * SPRITE_RES);
  const [lit, l] = canvas(W * SPRITE_RES, H * SPRITE_RES);
  c.scale(SPRITE_RES, SPRITE_RES); l.scale(SPRITE_RES, SPRITE_RES);
  const cx = W / 2, base = H - 6;
  c.fillStyle = css(0xe8e0cc); c.fillRect(cx - 70, base - 46, 140, 46);
  c.fillStyle = css(0xd0c6b0); c.fillRect(cx + 10, base - 46, 60, 46);
  for (let i = 0; i < 7; i++) { c.fillStyle = css(0x3a4a5a); c.fillRect(cx - 64 + i * 19, base - 38, 10, 16); }
  c.fillStyle = css(0x2f5a4a);
  c.beginPath(); c.moveTo(cx - 78, base - 46); c.lineTo(cx, base - 92); c.lineTo(cx + 78, base - 46); c.closePath(); c.fill();
  c.fillStyle = css(0xb23a3a); c.beginPath(); c.moveTo(cx - 4, base - 92); c.lineTo(cx - 4, base - 118); c.lineTo(cx + 16, base - 112); c.lineTo(cx - 4, base - 106); c.fill();
  // striped awning
  for (let i = 0; i < 14; i++) { c.fillStyle = i % 2 ? '#e9e1cc' : '#b23a3a'; c.fillRect(cx - 70 + i * 10, base - 20, 10, 8); }
  for (let i = 0; i < 20; i++) { l.fillStyle = 'rgba(255,225,150,0.95)'; l.beginPath(); l.arc(cx - 76 + i * 8, base - 46 - Math.max(0, 46 - Math.abs(i * 8 - 76)) * 0.6, 1.6, 0, 7); l.fill(); }
  for (let i = 0; i < 7; i++) { l.fillStyle = 'rgba(255,215,140,0.85)'; l.fillRect(cx - 64 + i * 19, base - 38, 10, 16); }
  return { day, lit };
}
