// Draws the isometric city with PixiJS: ground, buildings, people, cars, lights, fog and effects.

import { Application, Container, Graphics, Rectangle, Sprite, Text, Texture } from 'pixi.js';
import {
  BTYPES, CAR_SPEC, CHAPTERS, DISTRICTS, corners, nightFactor, PathFinder, poseAt, bodyCentre, type Building, type Drop, type FamId, type GameEvent, type MapData, type Unit, type Vehicle, type ViewState,
} from '@bg/shared';
import { drawGround, isParkBlock } from './ground';
import { buildOutskirts, packProp, type Outskirts } from './outskirts';
import { PERIOD as BLOCK_PERIOD, ROAD as ROAD_W } from '@bg/shared';
import { BUILDING_RES, INSET, buildingArt, burnedArt, type BuildingArt } from './tex/buildings';
import { SPRITE_RES, carFrame, corpse, dot, flag, glow, lampPost, personFrames, tree, type PersonLook } from './tex/sprites';
import { artRng, hex, mix, mul, toScreen, toWorld, TW, TH } from './iso';
import { propArt, type PropKind } from './tex/props';
import { AIM_ORDER, type ArtPack, type BuildingPic } from './artPack';
import { Ambient } from './ambient';
import type { Session } from '../session/Session';

export type Hit =
  | { k: 'unit'; u: Unit }
  | { k: 'vehicle'; v: Vehicle }
  | { k: 'building'; b: Building }
  | { k: 'drop'; d: Drop }
  | { k: 'ground'; x: number; y: number };

interface BSprite { b: Building; art: BuildingArt; spr: Sprite; lit: Sprite; flag: Sprite; burned: Texture | null; dayTex: Texture; depth: number; poly: number[]; fade: number; custom: boolean; bb?: number[] }
interface USprite { root: Container; body: Sprite; shadow: Sprite; frames: Texture[]; key: string; seen: number; base?: number; single?: boolean; walked?: number; lx?: number; ly?: number; away?: boolean }
/** Height of a person in world pixels: a storey is about 37, so people read clearly but stay below the first floor. */
const PERSON_H = 28;
/** Height of imported street props in world pixels (a person is 28). */
const PROP_H: Partial<Record<PropKind, number>> = { hydrant: 12, mailbox: 18, trash: 14, bench: 14, newsstand: 34, clock: 52, barrels: 18, crates: 20 };
/** Width of an imported car picture in world pixels (about one and a half tiles long). */
const CAR_W = 72;
/** Walk cycle: the step frames between the standing frame, one step per STRIDE pixels walked, so feet don't slide. */
const WALK = [1, 0, 2, 0];
/**
 * A map-space heading as an angle on the screen, through the map's own projection
 * (screen = 32·(dx−dy), 16·(dx+dy)): the car pictures were drawn for these screen directions.
 */
export const screenAngle = (h: number) => Math.atan2((Math.cos(h) + Math.sin(h)) * 0.5, Math.cos(h) - Math.sin(h));
const wrapPi = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
/** The screen direction of each of the eight drawn views (0 = +x, 1 = +x+y, 2 = +y, … in map space). */
const VIEW_DIRS = Array.from({ length: 8 }, (_, i) => screenAngle((i * Math.PI) / 4));
/** How much nearer (radians on the screen) another view must be before the picture changes. */
const VIEW_HYST = 0.055;
/**
 * Which of the eight drawn car views is nearest to a heading, compared on the screen (the projection squashes
 * the diagonals, so equal map angles are not equal screen angles). The previous view is kept until another
 * is clearly nearer, so a car on the boundary never flickers. Angles wrap correctly over a full turn.
 */
export function carView(h: number, prev?: number): number {
  const q = screenAngle(h);
  let best = 0, err = Infinity;
  for (let i = 0; i < 8; i++) { const d = Math.abs(wrapPi(q - VIEW_DIRS[i])); if (d < err) { best = i; err = d; } }
  return prev !== undefined && Math.abs(wrapPi(q - VIEW_DIRS[prev])) < err + VIEW_HYST ? prev : best;
}
/** What the shown heading remembers between frames: where the body's middle was and the heading shown. */
export interface ViewTrack { vx?: number; vy?: number; vh?: number }
/**
 * The heading to show for a car: its body heading nudged towards the way its middle actually moves.
 * In a tight bend the body points ahead of the path its middle draws; with only eight pictures that reads as
 * sliding sideways, so the picture follows the observed path a little (78 % of the difference, at most ±0.43 rad).
 * Standing still (under 0.007 tiles a frame) keeps the last heading; a jump of more than a tile starts afresh;
 * a car moving backwards (more than 1.35 rad off its nose) is shown by its body heading alone.
 * Only the picture changes: the car's body and collision outline stay as the simulation has them.
 */
export function viewHeading(t: ViewTrack, x: number, y: number, h: number): number {
  if (t.vx === undefined || t.vy === undefined) { t.vx = x; t.vy = y; t.vh = h; return h; }
  const dx = x - t.vx, dy = y - t.vy, d = Math.hypot(dx, dy);
  if (d > 1) { t.vx = x; t.vy = y; t.vh = h; return h; }
  if (d < 0.007) return t.vh ?? h;
  const off = wrapPi(Math.atan2(dy, dx) - h);
  t.vx = x; t.vy = y;
  t.vh = h + (Math.abs(off) < 1.35 ? Math.max(-0.43, Math.min(0.43, off * 0.78)) : 0);
  return t.vh;
}
const STRIDE = 5;
/** Picks the walk frame from the distance walked since the sprite was made. */
function walkFrame(us: USprite, x: number, y: number, walking: boolean): number {
  if (us.lx !== undefined && us.ly !== undefined) {
    us.walked = (us.walked ?? 0) + Math.hypot(x - us.lx, (y - us.ly) * 2);
    // walking up the screen shows the back view (when the art has one)
    if (walking && Math.abs(y - us.ly) > 0.05) us.away = y < us.ly;
  }
  us.lx = x; us.ly = y;
  return walking ? WALK[Math.floor((us.walked ?? 0) / STRIDE) % WALK.length] : 0;
}
interface CarFrame { tex: Texture; ax: number; ay: number; s: number; flip: boolean; tintable: boolean; halves?: [Texture, Texture] }

/**
 * A car drawn as two halves, each sorted on its own: a car is nearly two tiles long, so one depth for the whole
 * car puts people standing by its nose or its boot on the wrong side of it.
 */
class CarBody {
  readonly L = new Sprite();
  readonly R = new Sprite();
  constructor(parent: Container) { parent.addChild(this.L, this.R); }
  /** k is the heading 0..7 (see carTex), x/y the screen point of the car's centre, d its depth (x + y). */
  show(fr: CarFrame, k: number, x: number, y: number, d: number, tint: number) {
    if (!fr.halves) {
      const f = fr.tex.frame, cut = Math.round(f.width * fr.ax);
      fr.halves = [
        new Texture({ source: fr.tex.source, frame: new Rectangle(f.x, f.y, cut, f.height) }),
        new Texture({ source: fr.tex.source, frame: new Rectangle(f.x + cut, f.y, f.width - cut, f.height) }),
      ];
    }
    const sx = (fr.flip ? -1 : 1) * fr.s;
    // the half on the right of the screen lies further along +x for cars running along x, further along -y for cars along y;
    // nose-on and side-on views have both halves at the same depth
    const right = k % 2 ? 0 : (k / 2) % 2 === 0 ? 0.5 : -0.5;
    const [lt, rt] = fr.halves;
    this.L.texture = lt; this.L.anchor.set(1, fr.ay);
    this.R.texture = rt; this.R.anchor.set(0, fr.ay);
    for (const sp of [this.L, this.R]) { sp.scale.set(sx, fr.s); sp.position.set(x, y); sp.tint = tint; }
    // flipped, the left half of the picture is drawn on the right
    this.L.zIndex = d + (fr.flip ? right : -right);
    this.R.zIndex = d + (fr.flip ? -right : right);
  }
  set visible(v: boolean) { this.L.visible = v; this.R.visible = v; }
  destroy() { this.L.destroy(); this.R.destroy(); }
}
interface VSprite { root: Container; body: CarBody; key: string; frames: CarFrame[]; head: Sprite; seen: number; color?: number; shadow?: Graphics; sFace?: number; sH?: number; k?: number; odo?: number; lx?: number; ly?: number; h?: number; vx?: number; vy?: number; vh?: number }

const CIV_COATS = [0x6a5a4a, 0x4a5a6a, 0x7a6a50, 0x5a4a5a, 0x3a4a3a, 0x8a7a6a, 0x5a5048, 0x6a4038];
/** Under a closed district's name: when the story gets there. */
const LOCK_INFO = DISTRICTS.map((d) => `Opens in chapter ${CHAPTERS.find((c) => c.id === d.chapter)?.num ?? '?'}`);
const CIV_CARS = [0x2a2a2a, 0x4a3a2a, 0x2a3a4a, 0x5a2a2a, 0x3a4a3a, 0xc9a23a, 0x2a2a3a];

/** The women among the game's own crew names (the names list in shared/data/names.ts). */
const WOMEN = /^(Mae|Rosie|Dot|Ruby|Hattie|Nell|Lena|Irene|Ida|Viola|Lottie)\b/;
const isWoman = (u: Unit) => WOMEN.test(u.name);

export class WorldRenderer {
  root = new Container();
  private groundG: Graphics;
  private ownerG = new Graphics();
  private fxGround = new Graphics();
  private fogG = new Graphics();
  private objects = new Container();
  private lights = new Container();
  private fx = new Graphics();
  private overlay = new Container();
  /**
   * Developer view of the driving (localStorage 'bg-debug-drive' = '1', or ?drive in a dev build): each car's
   * centre line, its lanes' wheel tracks, the collision outline, the brake point, the reserved kerb spot,
   * the speed and why it waits.
   */
  private driveDbg = typeof localStorage !== 'undefined' && (localStorage.getItem('bg-debug-drive') === '1' || (import.meta.env.DEV && location.search.includes('drive')));
  private driveG = new Graphics();
  private driveTxt = new Map<number, Text>();
  private bars = new Graphics();
  private texts: Text[] = [];
  private textUsed = 0;
  /** Orders waiting in the tactical pause, drawn as numbered lines (set by the game screen). */
  planMarks: { x0: number; y0: number; x1: number; y1: number; n: number }[] = [];
  private floats: { t: Text; life: number; x: number; y: number }[] = [];
  private buildings = new Map<number, BSprite>();
  private units = new Map<number, USprite>();
  private vehicles = new Map<number, VSprite>();
  private civs = new Map<number, USprite | VSprite>();
  private corpses: { s: Sprite; life: number; drop?: number }[] = [];
  /** guns lying in the street, by drop id */
  private drops = new Map<number, { s: Container; weapon: string }>();
  private tracers: { x0: number; y0: number; x1: number; y1: number; life: number; color: number }[] = [];
  private flashes: { s: Sprite; life: number; max: number }[] = [];
  private sparks: { x: number; y: number; vx: number; vy: number; life: number; max: number; color: number; size: number; grav: number; a?: number }[] = [];
  private hurtUntil = new Map<number, number>();
  private lampGlows: Sprite[] = [];
  private props: Sprite[] = [];
  private texCache = new Map<string, Texture[]>();
  private carCache = new Map<string, CarFrame[]>();
  private glowTex = Texture.from(glow('rgba(255,210,130,0.85)', 160));
  private headTex: Texture;
  private dotTex: Texture;
  private flagTex: Texture;
  private lastEv = 0;
  private explored: Uint8Array;
  private fogKey = '';
  private ownerKey = '';
  private time = 0;
  ambient: Ambient;
  zoom = 1;
  camX = 0;
  camY = 0;
  onEvent?: (e: GameEvent, visible: boolean) => void;
  selected = new Set<number>();
  selectedVehicle = -1;
  selectedBuilding = -1;
  highlight: number[] = [];

  constructor(public app: Application, public map: MapData, private sess: Session, private pack: ArtPack | null = null) {
    this.explored = new Uint8Array(map.w * map.h);
    this.groundG = drawGround(map, pack);
    this.objects.sortableChildren = true;
    this.out = buildOutskirts(map, pack);
    this.root.addChild(this.out.back, this.groundG, this.ownerG, this.fxGround, this.fogG, this.lockG, this.objects, this.lights, this.fx, this.strat, this.lockLabels, this.overlay);
    this.strat.visible = false;
    for (const o of this.out.objects) {
      o.sprite.zIndex = o.depth;
      this.objects.addChild(o.sprite);
      if (o.lit) this.lights.addChild(o.lit);
    }
    // lamps along the boardwalk
    {
      const lampTex2 = Texture.from(lampPost());
      const spots: { x: number; y: number }[] = [];
      for (let x = -6; x < map.w + 2; x += 4) spots.push({ x, y: map.h + 2.0 });
      for (let y = -6; y < map.h; y += 4) spots.push({ x: map.w + 2.0, y });
      for (const l of spots) {
        const p = toScreen(l.x, l.y);
        const s = this.lampSprite(lampTex2, p.x, p.y);
        s.zIndex = l.x + l.y;
        this.objects.addChild(s); this.props.push(s);
        const gl = new Sprite(this.glowTex); gl.anchor.set(0.5); gl.blendMode = 'add'; gl.scale.set(1.2); gl.position.set(p.x, p.y);
        this.lights.addChild(gl); this.lampGlows.push(gl);
      }
    }
    // bandstands and statues in the parks
    for (let by = 0; by < map.bh; by++) for (let bx = 0; bx < map.bw; bx++) {
      if (!isParkBlock(map, bx, by)) continue;
      const cx = bx * BLOCK_PERIOD + ROAD_W + 3, cy = by * BLOCK_PERIOD + ROAD_W + 3;
      const kind = (bx + by) % 2 ? 'statue' : 'bandstand';
      const pp = packProp(this.pack, kind, kind === 'statue' ? { h: 80 } : { w: 110 });
      let sp: Sprite;
      if (pp) sp = pp.sprite;
      else { const a = propArt(kind); sp = new Sprite(Texture.from(a.cv)); sp.anchor.set(a.ax, a.ay); sp.scale.set(1 / SPRITE_RES); }
      const q = toScreen(cx, cy); sp.position.set(q.x, q.y); sp.zIndex = cx + cy;
      this.objects.addChild(sp); this.props.push(sp);
      this.parkCenters.push({ x: cx, y: cy });
    }
    this.overlay.addChild(this.bars);
    if (this.driveDbg) this.overlay.addChild(this.driveG);

    this.headTex = Texture.from(glow('rgba(255,240,190,0.9)', 120));
    this.dotTex = Texture.from(dot(32));
    this.flagTex = Texture.from(flag());
    const lampTex = Texture.from(lampPost());
    for (const l of map.lamps) {
      const p = toScreen(l.x, l.y);
      const s = this.lampSprite(lampTex, p.x, p.y);
      s.zIndex = l.x + l.y;
      this.objects.addChild(s);
      this.props.push(s);
      const gl = new Sprite(this.glowTex);
      gl.anchor.set(0.5);
      gl.blendMode = 'add';
      gl.scale.set(1.3);
      gl.position.set(p.x, p.y);
      this.lights.addChild(gl);
      this.lampGlows.push(gl);
    }
    const treeTex = [0, 1, 2, 3].map((i) => Texture.from(tree(i * 7919 + 13)));
    map.trees.forEach((t, i) => {
      // keep paths, the ring walk and the bandstand clear
      if (this.parkCenters.some((c) => { const dx = t.x - c.x, dy = t.y - c.y, d = Math.hypot(dx, dy); return d < 1.2 || (d > 1.55 && d < 2.4) || ((Math.abs(dx) < 0.45 || Math.abs(dy) < 0.45) && d < 3.1); })) return;
      const p = toScreen(t.x, t.y);
      const pt = packProp(this.pack, 'tree', { h: 64 * (0.9 + (i % 5) * 0.07) }, i);
      const s = pt ? pt.sprite : new Sprite(treeTex[i % treeTex.length]);
      if (!pt) { s.anchor.set(0.5, 60 / 64); s.scale.set((0.9 + (i % 5) * 0.06) / SPRITE_RES); }
      s.position.set(p.x, p.y);
      s.zIndex = t.x + t.y;
      this.objects.addChild(s);
      this.props.push(s);
    });
    this.placeStreetProps();
    this.ambient = new Ambient(map, map.w * map.h > 6000 ? 40 : 26, map.w * map.h > 6000 ? 10 : 7);
    void PathFinder;
  }

  /** Street furniture and parked cars along the sidewalks (cosmetic). */
  private placeStreetProps() {
    const map = this.map;
    const rnd = artRng(map.w * 131 + map.h * 7 + map.lots.length);
    const tex = new Map<PropKind, { t: Texture; ax: number; ay: number; s?: number }>();
    const get = (k: PropKind) => {
      let v = tex.get(k);
      if (!v) {
        const pic = this.pack?.prop(k);
        if (pic) v = { t: pic.tex, ax: 0.5, ay: 0.98, s: (PROP_H[k] ?? 16) / pic.tex.height };
        else { const a = propArt(k); v = { t: Texture.from(a.cv), ax: a.ax, ay: a.ay }; }
        tex.set(k, v);
      }
      return v;
    };
    const tile = (x: number, y: number) => (x < 0 || y < 0 || x >= map.w || y >= map.h ? -1 : map.tiles[y * map.w + x]);
    const nearDoor = (x: number, y: number, r: number) => map.lots.some((l) => Math.hypot(l.door.x - x, l.door.y - y) < r);
    const lotNear = (x: number, y: number) => map.lots.find((l) => x >= l.x - 1 && x <= l.x + l.size && y >= l.y - 1 && y <= l.y + l.size);
    const kinds: PropKind[] = ['hydrant', 'mailbox', 'trash', 'bench', 'newsstand', 'clock', 'hydrant', 'trash'];
    for (let y = 0; y < map.h; y++) for (let x = 0; x < map.w; x++) {
      if (tile(x, y) !== 0) continue;
      const dirs = [[0, -1], [0, 1], [-1, 0], [1, 0]].filter(([dx, dy]) => tile(x + dx, y + dy) === 1 || tile(x + dx, y + dy) === 2);
      if (!dirs.length) continue;
      const [dx, dy] = dirs[0];
      const px = x + 0.5 + dx * 0.36, py = y + 0.5 + dy * 0.36;
      const r = rnd();
      if (r < 0.075 && !nearDoor(px, py, 1.1)) {
        const lot = lotNear(x + dx, y + dy);
        let kind = kinds[Math.floor(rnd() * kinds.length)];
        if (lot && (lot.type === 'warehouse' || lot.type === 'pier' || lot.type === 'garage')) kind = rnd() < 0.5 ? 'barrels' : 'crates';
        const a = get(kind);
        const sp = new Sprite(a.t);
        sp.anchor.set(a.ax, a.ay);
        sp.scale.set(a.s ?? 1 / SPRITE_RES);
        const q = toScreen(px, py);
        sp.position.set(q.x, q.y);
        sp.zIndex = px + py;
        this.objects.addChild(sp);
        this.props.push(sp);
      } else if (r > 0.955 && !nearDoor(px, py, 1.6)) {
        // parked car at the kerb, nose along the street
        const intersection = (x % 8 < 2) && (y % 8 < 2);
        if (intersection) continue;
        const cx = x + 0.5 + dx * 0.05, cy = y + 0.5 + dy * 0.05;
        const along = dy !== 0 ? (rnd() < 0.5 ? 0 : 2) : (rnd() < 0.5 ? 1 : 3);
        const color = CIV_CARS[Math.floor(rnd() * CIV_CARS.length)];
        const frames = this.carTex('park-' + color, color, rnd() < 0.2 ? 'roadster' : 'sedan');
        const fr = frames[along * 2];
        const body = new CarBody(this.objects);
        const q = toScreen(cx, cy);
        const park = { body, fr, k: along * 2, x: q.x, y: q.y, d: cx + cy, color };
        body.show(fr, park.k, q.x, q.y, park.d, this.carTint(fr, color, 0xffffff));
        this.parked.push(park);
      }
    }
  }
  private parked: { body: CarBody; fr: CarFrame; k: number; x: number; y: number; d: number; color: number }[] = [];
  /** A street lamp: the imported picture when there is one (its lantern glows at night), otherwise the drawing. */
  private lampSprite(fallback: Texture, x: number, y: number): Sprite {
    const pp = packProp(this.pack, 'lamp', { h: 58 });
    if (!pp) { const s = new Sprite(fallback); s.anchor.set(0.5, 57 / 60); s.scale.set(1 / SPRITE_RES); s.position.set(x, y); return s; }
    pp.sprite.position.set(x, y);
    if (pp.lit) { pp.lit.position.set(x, y); this.lights.addChild(pp.lit); this.lampLits.push(pp.lit); }
    return pp.sprite;
  }
  private lampLits: Sprite[] = [];
  private parkCenters: { x: number; y: number }[] = [];
  /** Zoomed-out strategy view: coloured plots, street names, business icons, people as dots. */
  private strat = new Container();
  private stratLots = new Graphics();
  private stratDots = new Graphics();
  private stratLabels: Text[] = [];
  private stratBuilt = false;
  private buildStrategy(view: ViewState) {
    if (this.stratBuilt || !view.buildings.length) return;
    this.stratBuilt = true;
    const map = this.map;
    this.strat.addChild(this.stratLots, this.stratDots);
    const label = (text: string, x: number, y: number, rot: number, size: number, color: number) => {
      const t = new Text({ text, style: { fontFamily: 'Libre Franklin', fontWeight: '800', fontSize: size, fill: color, stroke: { color: 0x000000, width: 3 }, letterSpacing: 1 } });
      t.anchor.set(0.5);
      const q = toScreen(x, y);
      t.position.set(q.x, q.y);
      t.rotation = rot;
      this.strat.addChild(t);
      this.stratLabels.push(t);
      return t;
    };
    const along = Math.atan2(TH / 2, TW / 2);
    // street names in the middle of each block-long stretch
    for (let by = 0; by <= map.bh; by++) for (let bx = 0; bx < map.bw; bx += 2) {
      const y = by * BLOCK_PERIOD + 1, x = bx * BLOCK_PERIOD + ROAD_W + 3;
      if (map.tiles[Math.floor(y) * map.w + Math.floor(x)] !== 0) continue;
      label(map.streetsH[by % map.streetsH.length].toUpperCase(), x, y, along, 22, 0xe8e0c8);
    }
    for (let bx = 0; bx <= map.bw; bx++) for (let by = 1; by < map.bh; by += 2) {
      const x = bx * BLOCK_PERIOD + 1, y = by * BLOCK_PERIOD + ROAD_W + 3;
      if (map.tiles[Math.floor(y) * map.w + Math.floor(x)] !== 0) continue;
      label(map.streetsV[bx % map.streetsV.length].toUpperCase(), x, y, -along, 22, 0xe8e0c8);
    }
    // an icon on every business
    for (const b of view.buildings) {
      const def = BTYPES[b.type];
      if (!def || b.type === 'tenement' || b.type === 'park' || b.type === 'water' || b.type === 'plaza') continue;
      const t = label(b.type === 'hq' ? '★' : def.icon, b.x + b.size / 2, b.y + b.size / 2, 0, b.size === 6 ? 54 : 34, 0xffffff);
      t.style.stroke = { color: 0x000000, width: 5 };
    }    this.drawStrategyLots(view);
  }
  private drawStrategyLots(view: ViewState) {
    const g = this.stratLots;
    g.clear();
    const { w, h } = this.map;
    const q = (x0: number, y0: number, x1: number, y1: number) => [toScreen(x0, y0), toScreen(x1, y0), toScreen(x1, y1), toScreen(x0, y1)].flatMap((p) => [p.x, p.y]);
    g.poly(q(0, 0, w, h)).fill({ color: 0x1c1e22, alpha: 0.92 });
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const t = this.map.tiles[y * w + x];
      if (t === 2) g.poly(q(x, y, x + 1, y + 1)).fill({ color: 0x3d5a32, alpha: 0.95 });
      else if (t === 3) g.poly(q(x, y, x + 1, y + 1)).fill({ color: 0x1d3a4a, alpha: 0.95 });
    }
    for (const b of view.buildings) {
      if (b.type === 'park' || b.type === 'water' || b.type === 'plaza') continue;
      const f = b.owner ? view.families[b.owner] : null;
      const civic = b.type === 'precinct' || b.type === 'cityhall' || b.type === 'courthouse' || b.type === 'bank' || b.type === 'church';
      const color = f ? hex(f.color) : civic ? 0x4d5a6e : b.type === 'tenement' ? 0x4a4640 : 0x6e6858;
      const m = 0.12;
      g.poly(q(b.x + m, b.y + m, b.x + b.size - m, b.y + b.size - m)).fill({ color, alpha: f ? 0.9 : 0.85 });
      g.poly(q(b.x + m, b.y + m, b.x + b.size - m, b.y + b.size - m)).stroke({ width: 3, color: f ? mix(hex(f.color), 0xffffff, 0.35) : 0x2a2a2a, alpha: 0.9 });
      if (b.burned) g.poly(q(b.x + 0.4, b.y + 0.4, b.x + b.size - 0.4, b.y + b.size - 0.4)).fill({ color: 0x111111, alpha: 0.7 });
    }
  }
  private out!: Outskirts;
  private steamT = 0;
  rain = 0;

  // ---------- camera ----------
  /** The three zoom steps, worked out from the size of the screen (so a phone and a monitor show about the same). */
  zoomLevels() {
    const sw = this.app.screen.width, sh = this.app.screen.height;
    const normal = Math.max(0.72, Math.min(1.6, Math.sqrt(sw * sh) / 560));
    return { overview: Math.max(0.28, normal * 0.42), normal, near: Math.min(2.6, normal * 1.6) };
  }
  /** Where the camera looks (tile under the centre of the screen) and how close: saved with the game. */
  cameraState() { const t = toWorld(this.camX, this.camY); return { x: +t.x.toFixed(2), y: +t.y.toFixed(2), zoom: +this.zoom.toFixed(3) }; }
  private tween: { x0: number; y0: number; z0: number; x1: number; y1: number; z1: number; t: number; dur: number; done?: () => void } | null = null;
  /** Glides the camera to a tile (a district reveal); any pan or zoom by the player stops it. */
  glideTo(x: number, y: number, zoom: number, dur: number, done?: () => void) {
    const p = toScreen(x, y);
    this.tween = { x0: this.camX, y0: this.camY, z0: this.zoom, x1: p.x, y1: p.y, z1: zoom, t: 0, dur, done };
  }
  get gliding() { return !!this.tween; }
  stopGlide(finish = false) {
    const tw = this.tween;
    if (!tw) return;
    this.tween = null;
    if (finish) this.setCamera(tw.x1, tw.y1, tw.z1);
    tw.done?.();
  }
  private stepGlide(dt: number) {
    const tw = this.tween;
    if (!tw) return;
    tw.t += dt;
    const k = Math.min(1, tw.t / tw.dur), e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
    this.setCamera(tw.x0 + (tw.x1 - tw.x0) * e, tw.y0 + (tw.y1 - tw.y0) * e, tw.z0 + (tw.z1 - tw.z0) * e);
    if (k >= 1) { this.tween = null; tw.done?.(); }
  }
  setCamera(x: number, y: number, zoom = this.zoom) {
    const { w, h } = this.map;
    const minX = -(h + 6) * (TW / 2), maxX = (w + 6) * (TW / 2), maxY = (w + h + 10) * (TH / 2);
    this.camX = Math.max(minX, Math.min(maxX, x));
    this.camY = Math.max(-260, Math.min(maxY, y));
    this.zoom = Math.max(0.2, Math.min(2.6, zoom));
    this.applyCamera();
  }
  applyCamera() {
    const sw = this.app.screen.width, sh = this.app.screen.height;
    this.root.scale.set(this.zoom);
    this.root.position.set(sw / 2 - this.camX * this.zoom, sh / 2 - this.camY * this.zoom);
  }
  /** Screen space taken by panels at the top and bottom: "centre" means the middle of the map between them. */
  insetT = 0;
  insetB = 0;
  centerOnTile(x: number, y: number) { const p = toScreen(x, y); this.setCamera(p.x, p.y + (this.insetB - this.insetT) / 2 / this.zoom); }
  panBy(dx: number, dy: number) { if (this.tween) this.stopGlide(); this.setCamera(this.camX - dx / this.zoom, this.camY - dy / this.zoom); }
  zoomAt(factor: number, sx: number, sy: number) {
    if (this.tween) this.stopGlide();
    const before = this.screenToIso(sx, sy);
    const nz = Math.max(0.2, Math.min(2.6, this.zoom * factor));
    this.zoom = nz;
    const sw = this.app.screen.width, sh = this.app.screen.height;
    this.setCamera(before.x - (sx - sw / 2) / nz, before.y - (sy - sh / 2) / nz, nz);
  }
  screenToIso(sx: number, sy: number) {
    return { x: (sx - this.root.position.x) / this.zoom, y: (sy - this.root.position.y) / this.zoom };
  }
  screenToTile(sx: number, sy: number) { const p = this.screenToIso(sx, sy); return toWorld(p.x, p.y); }
  tileToScreen(x: number, y: number) { const p = toScreen(x, y); return { x: p.x * this.zoom + this.root.position.x, y: p.y * this.zoom + this.root.position.y }; }
  /** Visible world area as four tile-space corners (for the minimap). */
  viewCorners() {
    const sw = this.app.screen.width, sh = this.app.screen.height;
    return [this.screenToTile(0, 0), this.screenToTile(sw, 0), this.screenToTile(sw, sh), this.screenToTile(0, sh)];
  }

  // ---------- textures ----------
  private personTex(key: string, look: PersonLook): Texture[] {
    let t = this.texCache.get(key);
    if (!t) { t = personFrames(look).map((c) => Texture.from(c)); this.texCache.set(key, t); }
    return t;
  }
  private lookFor(u: Unit, view: ViewState): { key: string; look: PersonLook } {
    if (u.cop) return { key: 'cop', look: { coat: 0x2a3a6a, hat: 0x1a2240, pants: 0x1e2436, skin: 0xd8b090, kind: 'cop' } };
    const f = view.families[u.fam];
    const color = f ? hex(f.color) : 0x888888;
    const coat = mix(color, 0x222222, 0.25);
    const kind = u.boss || u.hero ? 'boss' : isWoman(u) ? 'woman' : 'gangster';
    const skin = [0xe0b898, 0xc89a78, 0x9a6a4a, 0x6a4a32, 0xd8a888][u.id % 5];
    const hat = u.hero ? 0xd8d0c0 : u.boss ? 0x1a1a1a : mix(color, 0x101010, 0.6);
    return { key: `${u.fam}-${kind}-${u.id % 5}-${u.hero ? 1 : 0}`, look: { coat, hat, pants: 0x24242a, skin, kind } };
  }
  private carTex(key: string, color: number, model: string): CarFrame[] {
    const front = this.pack?.car(model, 'front') ?? (model === 'taxi' ? this.pack?.car('sedan', 'front') : null);
    const rear = this.pack?.car(model, 'rear') ?? (model === 'taxi' ? this.pack?.car('sedan', 'rear') : null);
    if (front && rear) {
      const f = (tex: Texture, flip: boolean, w = 1, ay = 0.8): CarFrame => ({ tex, ax: 0.5, ay, s: (CAR_W * w) / tex.width, flip, tintable: true });
      // eight headings, clockwise on screen from down-right: the in-between views show while a car turns
      // (in a 2:1 projection a car seen nose-on is about 0.4 as wide as at three-quarters, side-on about as wide)
      const pick = (view: 'down' | 'up' | 'side') => this.pack?.car(model, view) ?? (model === 'taxi' ? this.pack?.car('sedan', view) : null);
      const down = pick('down'), up = pick('up'), side = pick('side');
      const F = [f(front, false), f(front, true), f(rear, true), f(rear, false)];
      return [
        F[0], down ? f(down, false, 0.42, 0.62) : F[0],
        F[1], side ? f(side, true, 1, 0.86) : F[1],
        F[2], up ? f(up, false, 0.46, 0.6) : F[2],
        F[3], side ? f(side, false, 1, 0.86) : F[3],
      ];
    }
    let t = this.carCache.get(key);
    if (!t) {
      t = [0, 1, 2, 3].map((d) => { const fr = carFrame({ body: color, model: model as 'sedan' }, d); return { tex: Texture.from(fr.cv), ax: fr.ox / (fr.cv.width / SPRITE_RES), ay: fr.oy / (fr.cv.height / SPRITE_RES), s: 1 / SPRITE_RES, flip: false, tintable: false }; });
      t = [t[0], t[0], t[1], t[1], t[2], t[2], t[3], t[3]];
      this.carCache.set(key, t);
    }
    return t;
  }
  private carTint(fr: CarFrame, color: number, ambient: number) {
    return fr.tintable ? mul(mix(color, 0xffffff, 0.25), ambient) : ambient;
  }
  /** Imported character art for a unit, if the art pack has some. */
  private packPerson(u: Unit, view: ViewState): Texture[] | null {
    if (!this.pack || this.pack.empty) return null;
    const keys = this.personKeys(u, view);
    const f = this.pack.person(keys, u.id);
    if (f && !this.fallenWho.has(u.id)) this.fallenWho.set(u.id, this.pack.personName(keys, u.id) ?? '');
    return f;
  }
  private personKeys(u: Unit, view: ViewState): string[] {
    const fam = u.cop ? 'police' : (view.families[u.fam]?.short ?? '').toLowerCase();
    const keys: string[] = [];
    if (u.hero && view.mode === 'campaign') keys.push('nico');
    if (u.boss && u.tag) keys.push(u.tag);
    if (u.boss) keys.push(fam + '-boss');
    // the player's family can be renamed on the start screen: it still wears the Corrado figures.
    // The women of the crew wear the Corrado woman's figure, the men one of the two men's.
    const ours = !u.cop && (u.fam === 'P' || (u.fam === this.sess.fam && view.mode === 'campaign') || fam === 'corrado');
    if (ours && !u.hero && !u.boss) keys.push(isWoman(u) ? 'corrado-3' : `corrado-${1 + (u.id % 2)}`);
    keys.push(fam);
    if (ours) keys.push('corrado');
    return keys;
  }
  private personName(u: Unit, view: ViewState): string | null {
    return this.pack && !this.pack.empty ? this.pack.personName(this.personKeys(u, view), u.id) : null;
  }
  /** which figure each person was drawn with, so the body on the ground is the same person */
  private fallenWho = new Map<number, string>();

  // ---------- buildings ----------
  private ensureBuildings(view: ViewState) {
    if (this.buildings.size || !view.buildings.length) return;
    for (const b of view.buildings) {
      if (b.type === 'park' || b.type === 'water' || b.type === 'plaza') continue;
      if (b.type === 'amusement' || b.type === 'landing') { this.addSeafront(b); continue; }
      const custom = this.pack?.building(b.type, BTYPES[b.type].look, b.size, b.seed) ?? null;
      if (custom) { this.addCustomBuilding(b, custom); continue; }
      const art = buildingArt(b);
      const dayTex = Texture.from(art.day);
      const spr = new Sprite(dayTex);
      spr.anchor.set(art.ox / art.w, art.oy / art.h);
      spr.scale.set(1 / BUILDING_RES);
      const p = toScreen(b.x + INSET, b.y + INSET);
      spr.position.set(p.x, p.y);
      const depth = b.x + b.y + b.size;
      spr.zIndex = depth;
      const lit = new Sprite(Texture.from(art.lit));
      lit.anchor.copyFrom(spr.anchor);
      lit.scale.copyFrom(spr.scale);
      lit.position.copyFrom(spr.position);
      lit.zIndex = depth + 0.001;
      lit.blendMode = 'add';
      const fl = new Sprite(this.flagTex);
      fl.anchor.set(0.05, 1);
      fl.scale.set(1 / SPRITE_RES);
      fl.position.set(p.x + art.flag.x, p.y + art.flag.y);
      fl.zIndex = depth + 0.002;
      this.objects.addChild(spr, lit, fl);
      const s = b.size - INSET * 2;
      const T = toScreen(b.x + INSET, b.y + INSET), R = toScreen(b.x + INSET + s, b.y + INSET), B = toScreen(b.x + INSET + s, b.y + INSET + s), L = toScreen(b.x + INSET, b.y + INSET + s);
      const Hh = art.height + (b.type === 'church' ? 60 : 12);
      this.buildings.set(b.id, { b, art, spr, lit, flag: fl, burned: null, dayTex, depth, fade: 1, custom: false, poly: [T.x, T.y - Hh, R.x, R.y - Hh, R.x, R.y, B.x, B.y, L.x, L.y, L.x, L.y - Hh] });
    }
  }

  /** The pier and the landing are drawn by the outskirts; here they get a clickable area and a flag. */
  private addSeafront(b: Building) {
    const pier = b.type === 'amusement';
    const x0 = b.x, x1 = b.x + b.size, y0 = b.y - 2.4, y1 = pier ? b.y + 11.6 : b.y + 6.6;
    const T = toScreen(x0, y0), R = toScreen(x1, y0), B = toScreen(x1, y1), L = toScreen(x0, y1);
    const top = pier ? 190 : 40;
    const spr = new Sprite(Texture.EMPTY);
    const fl = new Sprite(this.flagTex);
    fl.anchor.set(0.05, 1);
    fl.scale.set(1 / SPRITE_RES);
    const fp = toScreen(b.x + 1.5, b.y + 3.5);
    fl.position.set(fp.x + 6, fp.y - (pier ? 92 : 20));
    const depth = x1 + y1 + 60;
    fl.zIndex = depth;
    this.objects.addChild(fl);
    const art: BuildingArt = { day: null as unknown as HTMLCanvasElement, lit: null as unknown as HTMLCanvasElement, ox: 0, oy: 0, w: 0, h: 0, flag: { x: 0, y: 0 }, height: pier ? 90 : 20 };
    const poly = [T.x, T.y - top, R.x, R.y - top, R.x, R.y, B.x, B.y, L.x, L.y, L.x, L.y - top];
    this.buildings.set(b.id, { b, art, spr, lit: new Sprite(Texture.EMPTY), flag: fl, burned: null, dayTex: Texture.EMPTY, depth: -1000, fade: 1, custom: true, poly });
    if (!pier && this.out.boat) {
      this.out.boat.sprite.zIndex = this.out.boat.depth;
      this.objects.addChild(this.out.boat.sprite);
      this.lights.addChild(this.out.boat.lit);
    }
  }

  /** A building drawn from an imported picture: the footprint's lower corner sits on the bottom of the image. */
  private addCustomBuilding(b: Building, pic: BuildingPic) {
    const tex = pic.tex;
    const s = b.size - INSET * 2;
    const B = toScreen(b.x + INSET + s, b.y + INSET + s);
    const scale = (s * 64) / pic.fw;
    const h = tex.height * scale;
    const spr = new Sprite(tex);
    spr.anchor.set(pic.ax, 1);
    spr.scale.set(scale);
    spr.position.set(B.x, B.y + 2);
    const depth = b.x + b.y + b.size;
    spr.zIndex = depth;
    const lit = new Sprite(pic.lit ?? Texture.EMPTY);
    lit.anchor.copyFrom(spr.anchor);
    lit.scale.copyFrom(spr.scale);
    lit.position.copyFrom(spr.position);
    lit.blendMode = 'add';
    lit.zIndex = depth + 0.001;
    lit.alpha = 0;
    if (pic.lit) this.objects.addChild(lit);
    const fl = new Sprite(this.flagTex);
    fl.anchor.set(0.05, 1);
    fl.scale.set(1 / SPRITE_RES);
    fl.position.set(B.x + s * 14, B.y - h * 0.9);
    fl.zIndex = depth + 0.002;
    this.objects.addChild(spr, fl);
    const art: BuildingArt = { day: null as unknown as HTMLCanvasElement, lit: null as unknown as HTMLCanvasElement, ox: 0, oy: 0, w: s * 64, h, flag: { x: 0, y: 0 }, height: Math.max(20, h - s * 32) };
    const left = B.x - tex.width * scale * pic.ax, right = left + tex.width * scale;
    const sideY = B.y - (B.x - left) / 2; // where the picture's left/right edges meet the ground diamond
    const poly = [left, B.y - h, right, B.y - h, right, B.y - (right - B.x) / 2, B.x, B.y + 2, left, sideY];
    this.buildings.set(b.id, { b, art, spr, lit, flag: fl, burned: null, dayTex: tex, depth, fade: 1, custom: true, poly });
  }

  private drawOwners(view: ViewState) {
    const key = view.buildings.map((b) => (b.owner ?? '-') + (b.burned ? 'x' : '') + (this.selectedBuilding === b.id ? 's' : '') + (this.highlight.includes(b.id) ? 'h' : '')).join('');
    if (key === this.ownerKey) return;
    this.ownerKey = key;
    if (this.stratBuilt) this.drawStrategyLots(view);
    const g = this.ownerG;
    g.clear();
    for (const b of view.buildings) {
      const f = b.owner ? view.families[b.owner] : null;
      const c = b.type === 'precinct' ? 0x4d8cff : f ? hex(f.color) : 0;
      const m = 0.05;
      const pts = [toScreen(b.x + m, b.y + m), toScreen(b.x + b.size - m, b.y + m), toScreen(b.x + b.size - m, b.y + b.size - m), toScreen(b.x + m, b.y + b.size - m)].flatMap((p) => [p.x, p.y]);
      if (c) { g.poly(pts).fill({ color: c, alpha: 0.16 }); g.poly(pts).stroke({ width: 3, color: c, alpha: 0.95 }); }
      if (this.selectedBuilding === b.id || this.highlight.includes(b.id)) g.poly(pts).stroke({ width: 3, color: 0xffffff, alpha: 0.9 });
      // door marker
      const d = toScreen(b.door.x, b.door.y);
      g.ellipse(d.x, d.y, 7, 3.5).fill({ color: c || 0xd8d0c0, alpha: c ? 0.8 : 0.35 });
    }
  }

  // ---------- per frame ----------
  sync(dt: number) {
    const view = this.sess.view();
    this.time += dt;
    this.stepGlide(dt);
    this.ensureBuildings(view);
    this.drawLocks(view.open ?? -1);
    this.cull(dt);
    const nf = nightFactor(view.hour);
    const dusk = view.hour > 16 && view.hour < 21 ? 1 - Math.abs(view.hour - 19) / 2.5 : 0;
    const visEarly = this.sess.vis();
    const seenFn = (x: number, y: number) => !visEarly || visEarly[Math.floor(y) * this.map.w + Math.floor(x)] === 1;
    // warm amber by day, deep blue at night, a little greyer when it rains
    let ambient = mix(0xfff1dc, 0x55669f, nf * 0.85);
    if (dusk > 0 && nf < 0.8) ambient = mix(ambient, 0xffa860, Math.max(0, dusk) * 0.4);
    if (this.rain > 0) ambient = mix(ambient, 0x8c96a4, 0.28 * this.rain);
    this.groundG.tint = ambient;
    for (const c of this.out.back.children) if (c !== this.out.night) (c as Graphics).tint = ambient;
    this.out.night.alpha = nf;
    for (const o of this.out.objects) { o.sprite.tint = ambient; if (o.lit) { o.lit.alpha = nf; o.lit.visible = nf > 0.05; } }
    if (this.out.boat) {
      const landing = view.buildings.find((x) => x.type === 'landing');
      const here = !!landing && landing.stock > 0;
      this.out.boat.sprite.visible = here; this.out.boat.lit.visible = here;
      this.out.boat.sprite.tint = ambient; this.out.boat.lit.alpha = Math.max(0.4, nf);
      this.out.boat.sprite.rotation = Math.sin(this.time * 1.3) * 0.02;
    }
    this.steamT -= dt;
    if (this.steamT <= 0) {
      this.steamT = 0.25;
      for (const st of this.out.steam) {
        if (!seenFn(st.x, st.y)) continue;
        const q = toScreen(st.x, st.y);
        this.sparks.push({ x: q.x + (Math.random() - 0.5) * 6, y: q.y - 2, vx: (Math.random() - 0.5) * 6, vy: -12 - Math.random() * 6, life: 2.4, max: 2.4, color: 0xc8c8c4, size: 3 + Math.random() * 2.5, grav: -2, a: 0.32 });
      }
    }
    this.ownerG.alpha = 0.6 + nf * 0.4;
    const vis = this.sess.vis();
    if (vis) for (let i = 0; i < vis.length; i++) if (vis[i]) this.explored[i] = 1;
    const seen = (x: number, y: number) => {
      if (!vis) return true;
      const tx = Math.floor(x), ty = Math.floor(y);
      return tx >= 0 && ty >= 0 && tx < this.map.w && ty < this.map.h && vis[ty * this.map.w + tx] === 1;
    };
    this.buildStrategy(view);
    this.drawOwners(view);
    this.drawFog(vis);
    this.scaleLockLabels();
    // below about half zoom the city turns into a map
    const sa = Math.max(0, Math.min(1, (0.5 - this.zoom) / 0.14));
    this.strat.visible = sa > 0.01;
    this.strat.alpha = sa;
    this.objects.alpha = 1 - sa * 0.85;
    this.lights.alpha = 1 - sa;
    if (this.strat.visible) {
      for (const t of this.stratLabels) t.scale.set(Math.min(2.4, 0.45 / Math.max(0.2, this.zoom)));
      const d = this.stratDots;
      d.clear();
      for (const u of view.units) {
        if (u.loc !== 'street' && u.loc !== 'car') continue;
        if (u.fam !== this.sess.fam && !seen(u.x, u.y)) continue;
        const p = toScreen(u.x, u.y);
        const c = u.cop ? 0x7aa8ff : hex(view.families[u.fam]?.color ?? '#ffffff');
        d.circle(p.x, p.y, u.hero || u.boss ? 11 : 7).fill({ color: c }).stroke({ width: 2.5, color: u.hero || u.boss ? 0xffd36b : 0x000000 });
      }
      for (const v of view.vehicles) {
        if (v.dead || (v.fam !== this.sess.fam && !seen(v.x, v.y))) continue;
        const p = toScreen(v.x, v.y);
        d.rect(p.x - 10, p.y - 6, 20, 12).fill({ color: hex(view.families[v.fam]?.color ?? '#cccccc') }).stroke({ width: 2, color: 0x000000 });
      }
    }

    // anyone we can see (our people, enemies, police) hidden behind a building makes it see-through
    const behind: { x: number; y: number; d: number }[] = [];
    for (const u of view.units) {
      if (u.loc !== 'street' || (u.fam !== this.sess.fam && !seen(u.x, u.y))) continue;
      const p = this.sess.lerpPos(u.id, u.x, u.y);
      const sp = toScreen(p.x, p.y);
      behind.push({ x: sp.x, y: sp.y - 20, d: p.x + p.y });
    }
    for (const v of view.vehicles) {
      if (v.dead || (v.fam !== this.sess.fam && !seen(v.x, v.y))) continue;
      const sp = toScreen(v.x, v.y);
      behind.push({ x: sp.x, y: sp.y - 10, d: v.x + v.y });
    }

    // buildings
    for (const bs of this.buildings.values()) {
      const b = view.buildings[bs.b.id] ?? bs.b;
      bs.b = b;
      // off screen: nothing to work out this frame
      if (!bs.bb) { const xs = bs.poly.filter((_, i) => i % 2 === 0), ys = bs.poly.filter((_, i) => i % 2 === 1); bs.bb = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]; }
      if (!this.inView(bs.bb)) continue;
      // any part of the figure (feet, body, head) behind the picture counts
      const hides = behind.some((q) => q.d < bs.depth - 0.2 && [[0, 14], [0, -6], [-8, -6], [8, -6], [0, -26]].some(([dx, dy]) => inPoly(q.x + dx, q.y + dy, bs.poly)));
      const target = hides ? 0.22 : 1;
      bs.fade += (target - bs.fade) * Math.min(1, dt * 8);
      bs.spr.alpha = bs.fade;
      bs.flag.alpha = bs.fade;
      if (b.burned && !bs.burned && !bs.custom) bs.burned = Texture.from(burnedArt(bs.art));
      bs.spr.texture = b.burned && bs.burned ? bs.burned : bs.dayTex;
      const fogDim = (vis && !seen(b.door.x, b.door.y) ? (this.explored[Math.floor(b.door.y) * this.map.w + Math.floor(b.door.x)] ? 0.62 : 0.45) : 1) * (this.lockedAt(b.door.x, b.door.y) ? 0.42 : 1);
      bs.spr.tint = mul(ambient, mix(0x000000, 0xffffff, fogDim * (bs.custom && b.burned ? 0.35 : 1)));
      bs.lit.alpha = b.burned ? 0 : nf * (b.racket ? 1 : 0.85) * (b.type === 'warehouse' ? 0.6 : 1);
      bs.lit.alpha *= bs.fade;
      bs.lit.visible = bs.lit.alpha > 0.02;
      const f = b.owner ? view.families[b.owner] : null;
      bs.flag.visible = !!f;
      if (f) { bs.flag.tint = mul(hex(f.color), ambient); bs.flag.skew.x = Math.sin(this.time * 3 + b.id) * 0.06; }
    }
    const dimmed = mul(ambient, 0x6a6a6a);
    for (const s of this.props) s.tint = this.lockedSprites.has(s) ? dimmed : ambient;
    for (const c of this.parked) c.body.show(c.fr, c.k, c.x, c.y, c.d, this.carTint(c.fr, c.color, ambient));
    for (const g of this.lampGlows) { g.alpha = nf * 0.75; g.visible = nf > 0.05 && !this.lockedSprites.has(g); }
    for (const g of this.lampLits) { g.alpha = nf; g.visible = nf > 0.05; }

    // events
    for (const e of view.events) {
      if (e.id <= this.lastEv) continue;
      this.lastEv = Math.max(this.lastEv, e.id);
      let visible = true;
      if (e.k === 'shot') {
        visible = seen(e.x, e.y) || seen(e.tx, e.ty);
        if (visible) this.addShot(e.x, e.y, e.tx, e.ty, e.hit, e.w, e.t);
        this.ambient.scare(e.x, e.y);
      } else if (e.k === 'death') {
        visible = seen(e.x, e.y);
        if (visible && e.u !== undefined) this.addCorpse(e.x, e.y, view.families[e.fam]?.color, this.fallenPic(e.u, e.fam, view), e.drop);
      } else if (e.k === 'cash' && e.fam === this.sess.fam && Math.abs(e.amount) >= 10) {
        this.float(e.x, e.y, (e.amount >= 0 ? '+$' : '−$') + Math.abs(e.amount), e.amount >= 0 ? 0x8fe3b8 : 0xff7a6a);
      } else if (e.k === 'capture') {
        const b = view.buildings[e.b];
        if (b && (e.fam === this.sess.fam || e.prev === this.sess.fam)) this.float(b.door.x, b.door.y, e.fam === this.sess.fam ? 'Ours!' : 'Lost!', hex(view.families[e.fam]?.color ?? '#ffffff'));
      } else if (e.k === 'levelup' && e.fam === this.sess.fam) {
        const u = view.units.find((x) => x.id === e.unit);
        if (u) this.float(u.x, u.y, 'LEVEL UP', 0xd8b25a);
      } else if (e.k === 'arrest') {
        visible = seen(e.x, e.y);
        if (visible) this.float(e.x, e.y, 'ARRESTED', 0x7aa8ff);
      }
      this.onEvent?.(e, visible);
    }

    // units
    const now = this.time;
    for (const u of view.units) {
      const show = (u.loc === 'street') && (u.fam === this.sess.fam || seen(u.x, u.y));
      let us = this.units.get(u.id);
      if (!show) { if (us) us.root.visible = false; continue; }
      const custom = this.packPerson(u, view);
      const { key: baseKey, look } = this.lookFor(u, view);
      const key = custom ? 'pk:' + custom[0].uid : baseKey;
      if (!us || us.key !== key) {
        if (us) us.root.destroy({ children: true });
        const frames = custom ? (custom.length >= 4 ? custom : [custom[0], custom[0], custom[0], custom[0]]) : this.personTex(key, look);
        const root = new Container();
        const shadow = new Sprite(this.dotTex);
        shadow.anchor.set(0.5); shadow.tint = 0; shadow.alpha = 0.45; shadow.scale.set(0.5, 0.22);
        const body = new Sprite(frames[0]);
        body.anchor.set(0.5, custom ? 0.97 : 37 / 40);
        const base = custom ? PERSON_H / custom[0].height : 0.76 / SPRITE_RES;
        body.scale.set(base);
        root.addChild(shadow, body);
        this.objects.addChild(root);
        us = { root, body, shadow, frames, key, seen: now, base, single: !!custom && custom.length < 4 };
        this.units.set(u.id, us);
      }
      us.seen = now;
      us.root.visible = true;
      const p = this.sess.lerpPos(u.id, u.x, u.y);
      const jx = ((u.id * 37) % 7 - 3) * 0.035, jy = ((u.id * 53) % 7 - 3) * 0.035;
      const sp = toScreen(p.x + jx, p.y + jy);
      us.root.position.set(sp.x, sp.y);
      us.root.zIndex = p.x + p.y + 0.0005;
      const aiming = u.target >= 0 && view.time - u.lastShot < 1.2;
      const walking = u.moving || u.path.length > 0;
      const step = walkFrame(us, sp.x, sp.y, walking);
      if (aiming) {
        const t = view.units.find((o) => o.id === u.target);
        if (t) us.away = t.x + t.y < u.x + u.y;
      }
      const back = us.away && us.frames.length >= 8 ? 4 : 0;
      // with aim sheets the person holds the gun he really carries (and walks with empty hands)
      const gun = AIM_ORDER.indexOf(u.weapon as (typeof AIM_ORDER)[number]);
      us.body.texture = aiming && gun >= 0 && us.frames.length >= 18
        ? us.frames[8 + (back ? 5 : 0) + gun]
        : us.frames[(aiming ? 3 : step) + back];
      const big = (u.hero || u.boss ? 1.12 : 1) * (us.base ?? 1 / SPRITE_RES);
      // front views face bottom-right, back views top-left
      us.body.scale.set((u.face >= 0 ? 1 : -1) * (back ? -1 : 1) * big, big);
      if (us.single) {
        // one still picture: bob while walking, lean when shooting
        us.body.y = walking ? -Math.abs(Math.sin(now * 10 + u.id)) * 2.5 : 0;
        us.body.rotation = aiming ? 0.06 * (u.face >= 0 ? 1 : -1) : walking ? Math.sin(now * 10 + u.id) * 0.04 : 0;
      }
      const hurt = (this.hurtUntil.get(u.id) ?? 0) > now;
      us.body.tint = hurt ? 0xff5a4a : mix(ambient, 0xffffff, 0.35);
    }
    for (const [id, us] of this.units) if (us.seen !== now) { if (now - us.seen > 2) { us.root.destroy({ children: true }); this.units.delete(id); } else us.root.visible = false; }

    // vehicles
    for (const v of view.vehicles) {
      const show = !v.dead && (v.fam === this.sess.fam || seen(v.x, v.y));
      let vs = this.vehicles.get(v.id);
      if (!show) { if (vs) { vs.root.visible = false; vs.body.visible = false; } continue; }
      const f = view.families[v.fam];
      const color = f ? mix(hex(f.color), 0x1a1a1a, 0.45) : 0x2a2a2a;
      const key = `${v.model}-${v.fam}`;
      if (!vs || vs.key !== key) {
        if (vs) { vs.root.destroy({ children: true }); vs.body.destroy(); }
        const frames = this.carTex(key, color, v.model);
        const root = new Container();
        const head = new Sprite(this.headTex);
        head.anchor.set(0.1, 0.5); head.blendMode = 'add'; head.scale.set(0.9, 0.9);
        const body = new CarBody(this.objects);
        const shadow = new Graphics();
        root.addChild(shadow, head);
        this.objects.addChild(root);
        vs = { root, body, key, frames, head, seen: now, color, shadow };
        this.vehicles.set(v.id, vs);
      }
      vs.seen = now;
      vs.root.visible = true;
      vs.body.visible = true;
      const hd0 = v.hd ?? (v.face < 0 ? 0 : v.face) * Math.PI / 2;
      const p = this.sess.lerpCar(v.id, v.x, v.y, hd0);
      const sp = toScreen(p.x, p.y);
      vs.root.position.set(sp.x, sp.y);
      // shadow and headlights lie on the road, under anyone standing next to the car
      vs.root.zIndex = p.x + p.y - 1;
      // the picture is the nearest of the eight drawn views, on the screen, to the heading shown
      // (the body heading, nudged towards the path its middle draws in a bend)
      const vh = viewHeading(vs, p.x, p.y, p.h);
      const k = carView(vh, vs.k);
      vs.k = k;
      const fr = vs.frames[k] ?? vs.frames[0];
      // a footprint shadow on the road along the body's actual heading (redrawn only when it turns)
      const hq = Math.round(vh * 40) / 40;
      if (vs.shadow && vs.sH !== hq) {
        vs.sH = hq;
        const ca = Math.cos(hq), sa = Math.sin(hq);
        const c = (a: number, b: number) => toScreen(ca * a * 0.95 - sa * b * 0.42, sa * a * 0.95 + ca * b * 0.42);
        const pts = [c(1, 1), c(1, -1), c(-1, -1), c(-1, 1)];
        vs.shadow.clear().poly(pts.flatMap((q) => [q.x, q.y + 2])).fill({ color: 0x000000, alpha: 0.32 });
      }
      // no bounce: the wheels stay where the car stands on the road
      vs.body.show(fr, k, sp.x, sp.y, p.x + p.y + 0.001, this.carTint(fr, vs.color ?? color, ambient));
      vs.head.alpha = nf * 0.6;
      vs.head.visible = nf > 0.1;
      const dirv = toScreen(Math.cos(vh), Math.sin(vh));
      vs.head.rotation = Math.atan2(dirv.y, dirv.x);
      // exhaust puffs while driving
      if (v.path.length && Math.random() < dt * 14) {
        const back = [-Math.cos(vh), -Math.sin(vh)];
        const q = toScreen(p.x + back[0] * 0.75, p.y + back[1] * 0.75);
        this.sparks.push({ x: q.x, y: q.y - 6, vx: (Math.random() - 0.5) * 10, vy: -12 - Math.random() * 10, life: 0.9, max: 0.9, color: 0x9a9a98, size: 2.5 + Math.random() * 2.5, grav: -6 });
      }
    }
    for (const [id, vs] of this.vehicles) if (vs.seen !== now) { vs.root.destroy({ children: true }); vs.body.destroy(); this.vehicles.delete(id); }

    if (this.driveDbg) this.drawDriveDebug(view);
    this.syncAmbient(dt, view, ambient, seen);
    this.drawFx(dt, view, nf);
    this.drawBars(view, seen);
    this.updateFloats(dt);
    this.syncDrops(view, ambient, seen);
    const lying = new Set(view.drops.map((d) => d.id));
    for (const c of this.corpses) {
      // a body stays as long as its gun lies beside it
      c.life -= dt;
      if (c.drop !== undefined && lying.has(c.drop)) c.life = Math.max(c.life, 3);
      c.s.alpha = Math.min(1, c.life / 3); c.s.tint = ambient;
    }
    this.corpses = this.corpses.filter((c) => { if (c.life <= 0) { c.s.destroy(); return false; } return true; });
  }

  /** Guns dropped by the dead: a painted gun with a faint gold ring so it reads as something to pick up. */
  private syncDrops(view: ViewState, ambient: number, seen: (x: number, y: number) => boolean) {
    const now = new Set<number>();
    for (const d of view.drops) {
      if (!seen(d.x, d.y)) continue;
      now.add(d.id);
      let ds = this.drops.get(d.id);
      if (ds && ds.weapon !== d.weapon) { ds.s.destroy({ children: true }); this.drops.delete(d.id); ds = undefined; }
      if (!ds) {
        const c = new Container();
        const ring = new Graphics().ellipse(0, 0, 11, 5.5).stroke({ width: 1.2, color: 0xd8b25a, alpha: 0.85 });
        ring.label = 'ring';
        c.addChild(ring);
        const long = d.weapon === 'shotgun' || d.weapon === 'rifle' || d.weapon === 'tommy';
        // no painted shotgun (the image service refused it): the rifle looks close enough at this size
        const pic = (this.pack?.prop('gun-' + d.weapon) ?? (d.weapon === 'shotgun' ? this.pack?.prop('gun-rifle') : null))?.tex ?? null;
        if (pic) {
          const s = new Sprite(pic);
          s.anchor.set(0.5, 0.6);
          // the pictures are side views: tilt and flatten them so the gun lies along the street
          const k = (long ? PERSON_H * 0.75 : PERSON_H * 0.42) / pic.width;
          const flip = d.id % 2 ? -1 : 1;
          s.scale.set(k * flip, k * 0.6);
          s.rotation = -0.42 * flip;
          s.label = 'gun';
          c.addChild(s);
        } else {
          const g = new Graphics().roundRect(long ? -9 : -5, -1.5, long ? 18 : 10, 3, 1).fill(0x2a2622).stroke({ width: 0.8, color: 0x8a7a5a });
          g.label = 'gun';
          c.addChild(g);
        }
        const p = toScreen(d.x, d.y);
        c.position.set(p.x, p.y);
        c.zIndex = d.x + d.y - 0.005;
        this.objects.addChild(c);
        ds = { s: c, weapon: d.weapon };
        this.drops.set(d.id, ds);
      }
      const ring = ds.s.getChildByLabel('ring');
      if (ring) ring.alpha = 0.45 + 0.4 * Math.sin(this.time * 4);
      const gun = ds.s.getChildByLabel('gun') as Sprite | null;
      if (gun && 'tint' in gun) gun.tint = ambient;
    }
    for (const [id, ds] of this.drops) if (!now.has(id)) { ds.s.destroy({ children: true }); this.drops.delete(id); }
  }

  private syncAmbient(dt: number, view: ViewState, ambient: number, seen: (x: number, y: number) => boolean) {
    // city traffic yields to every gang car (moving: false means it never claims right of way)
    const gangCars = view.vehicles.filter((v) => !v.dead).map((v) => ({ id: v.id, x: v.x, y: v.y, face: v.face, moving: false, h: v.hd }));
    this.ambient.setFocus(toWorld(this.camX, this.camY), view.open ?? -1);
    this.ambient.update(dt, view.hour, gangCars);
    for (const w of this.ambient.walkers) {
      let s = this.civs.get(w.id);
      if (!s) {
        if (w.car) {
          const color = CIV_CARS[w.look % CIV_CARS.length];
          const frames = this.carTex('civ-' + color + (w.look === 5 ? 't' : ''), color, w.look === 5 ? 'taxi' : 'sedan');
          const root = new Container();
          const head = new Sprite(this.headTex); head.anchor.set(0.1, 0.5); head.blendMode = 'add';
          const body = new CarBody(this.objects);
          root.addChild(head);
          this.objects.addChild(root);
          s = { root, body, key: 'c', frames, head, seen: 0, color } as VSprite;
        } else {
          const coat = CIV_COATS[w.look];
          const look: PersonLook = { coat, hat: mix(coat, 0x111111, 0.5), pants: 0x2a2a30, skin: [0xe0b898, 0xc89a78, 0x9a6a4a, 0x6a4a32][w.look % 4], kind: w.look % 3 === 0 ? 'woman' : 'civ' };
          const custom = this.pack?.person(['civilian'], w.look) ?? null;
          const frames = custom ? (custom.length >= 4 ? custom : [custom[0], custom[0], custom[0], custom[0]]) : this.personTex('civ' + w.look, look);
          const root = new Container();
          const shadow = new Sprite(this.dotTex); shadow.anchor.set(0.5); shadow.tint = 0; shadow.alpha = 0.4; shadow.scale.set(0.45, 0.2);
          const body = new Sprite(frames[0]); body.anchor.set(0.5, custom ? 0.97 : 37 / 40);
          const base = custom ? (PERSON_H - 1) / custom[0].height : 0.74 / SPRITE_RES;
          body.scale.set(base);
          root.addChild(shadow, body);
          this.objects.addChild(root);
          s = { root, body, shadow, frames, key: 'p', seen: 0, base, single: !!custom && custom.length < 4 } as USprite;
        }
        this.civs.set(w.id, s);
      }
      const sp = toScreen(w.x, w.y);
      s.root.position.set(sp.x, sp.y);
      s.root.zIndex = w.x + w.y;
      // fewer details far out: no passers-by at the widest zoom; a calm city shows a third of them
      s.root.visible = this.ambient.active(w) && seen(w.x, w.y) && (w.car || this.zoom > this.zoomLevels().overview * 1.15);
      if (!s.root.visible) { if (w.car) (s as VSprite).body.visible = false; continue; }
      if (w.car) {
        const vs = s as VSprite;
        const wh = viewHeading(vs, w.x, w.y, w.h ?? w.dir * Math.PI / 2);
        const k = carView(wh, vs.k);
        vs.k = k;
        const fr = vs.frames[k] ?? vs.frames[0];
        vs.body.show(fr, k, sp.x, sp.y, w.x + w.y, this.carTint(fr, vs.color ?? 0x2a2a2a, ambient));
        vs.body.visible = s.root.visible;
        const nf = nightFactor(view.hour);
        vs.head.alpha = nf * 0.5; vs.head.visible = nf > 0.1;
        const dirv = toScreen(Math.cos(wh), Math.sin(wh));
        vs.head.rotation = Math.atan2(dirv.y, dirv.x);
      } else {
        const us = s as USprite;
        const step = walkFrame(us, sp.x, sp.y, w.moving);
        const back = us.away && us.frames.length >= 8 ? 4 : 0;
        us.body.texture = us.frames[step + back];
        const base = us.base ?? 1 / SPRITE_RES;
        us.body.scale.set((w.face >= 0 ? 1 : -1) * (back ? -1 : 1) * base, base);
        if (us.single) us.body.y = w.moving ? -Math.abs(Math.sin(this.time * 10 + w.id)) * 2 : 0;
        us.body.tint = mix(ambient, 0x000000, 0.08);
      }
    }
  }

  private drawDriveDebug(view: ViewState) {
    const g = this.driveG.clear();
    const tracks = (this.sess as unknown as { world?: { tracks: Map<number, import('@bg/shared').Track> } }).world?.tracks;
    const line = (pts: { x: number; y: number }[], color: number, w = 1, a = 0.9) => {
      if (pts.length < 2) return;
      const q = pts.map((p) => toScreen(p.x, p.y));
      g.moveTo(q[0].x, q[0].y); for (const p of q.slice(1)) g.lineTo(p.x, p.y);
      g.stroke({ color, width: w, alpha: a });
    };
    const seenIds = new Set<number>();
    for (const v of view.vehicles) {
      if (v.dead) continue;
      seenIds.add(v.id);
      const sp = CAR_SPEC[v.model] ?? CAR_SPEC.sedan;
      const tr = tracks?.get(v.id);
      if (tr && v.path.length) {
        // centre line (rear axle) and the two wheel tracks of the body centre's sides
        const n = Math.max(2, Math.ceil(tr.len / 0.2));
        const mid: { x: number; y: number }[] = [], l: typeof mid = [], rr: typeof mid = [];
        for (let i = 0; i <= n; i++) {
          const p = poseAt(tr, (tr.len * i) / n);
          mid.push(p);
          const nx = -Math.sin(p.h) * sp.wid / 2, ny = Math.cos(p.h) * sp.wid / 2;
          l.push({ x: p.x + nx, y: p.y + ny }); rr.push({ x: p.x - nx, y: p.y - ny });
        }
        line(mid, 0x48d8ff, 1.5);
        line(l, 0xffffff, 1, 0.4); line(rr, 0xffffff, 1, 0.4);
        // brake point
        const bp = v.drv?.bp;
        if (bp !== undefined) { const p = bodyCentre(poseAt(tr, bp), sp); const q = toScreen(p.x, p.y); g.circle(q.x, q.y, 3).fill({ color: 0xff4040 }); }
      }
      // collision outline
      const c = corners(v, v.hd ?? 0, sp);
      line([...c, c[0]], 0xffd040, 1.2);
      // reserved kerb spot
      if (v.park && v.path.length) { const k = corners(v.park, v.park.h, sp); line([...k, k[0]], 0x60ff80, 1, 0.8); }
      let t = this.driveTxt.get(v.id);
      if (!t) { t = new Text({ text: '', style: { fontSize: 10, fill: 0xffffff, stroke: { color: 0x000000, width: 3 } } }); t.anchor.set(0.5, 1); this.overlay.addChild(t); this.driveTxt.set(v.id, t); }
      const q = toScreen(v.x, v.y);
      t.position.set(q.x, q.y - 30);
      t.text = `${(v.spd ?? 0).toFixed(1)}${v.drv?.why ? ' · ' + v.drv.why : ''}`;
    }
    for (const [id, t] of this.driveTxt) if (!seenIds.has(id)) { t.destroy(); this.driveTxt.delete(id); }
  }

  private addShot(x0: number, y0: number, x1: number, y1: number, hit: boolean, w: string, target?: number) {
    const a = toScreen(x0, y0), b = toScreen(x1, y1);
    const ox = hit ? 0 : (Math.random() - 0.5) * 26, oy = hit ? 0 : (Math.random() - 0.5) * 14;
    const sx = a.x + (b.x > a.x ? 9 : -9), sy = a.y - 24;
    const tx = b.x + ox, ty = b.y - 20 + oy;
    const pellets = w === 'shotgun' ? 4 : 1;
    for (let i = 0; i < pellets; i++) {
      const spread = pellets > 1 ? (Math.random() - 0.5) * 16 : 0;
      this.tracers.push({ x0: sx, y0: sy, x1: tx + spread, y1: ty + spread * 0.5, life: 0.16, color: w === 'tommy' ? 0xffd070 : w === 'rifle' ? 0xffffff : 0xfff0b0 });
    }
    const fl = new Sprite(this.dotTex);
    fl.anchor.set(0.5); fl.blendMode = 'add'; fl.tint = 0xffc050;
    fl.scale.set(w === 'shotgun' || w === 'rifle' ? 1.6 : w === 'tommy' ? 1.1 : 1.2);
    fl.position.set(sx, sy);
    this.lights.addChild(fl);
    this.flashes.push({ s: fl, life: 0.1, max: 0.1 });
    if (hit) {
      // blood and a red flash on whoever was hit
      for (let i = 0; i < 7; i++) this.sparks.push({ x: tx, y: ty, vx: (Math.random() - 0.5) * 90 + (b.x - a.x > 0 ? 40 : -40), vy: -Math.random() * 70, life: 0.45, max: 0.45, color: i % 3 ? 0xb01818 : 0xff4030, size: 1.6 + Math.random() * 1.8, grav: 260 });
      if (target !== undefined) this.hurtUntil.set(target, this.time + 0.14);
    } else {
      // dust where the bullet hit the street
      const gx = b.x + ox * 1.4, gy = b.y + Math.abs(oy) * 0.4;
      for (let i = 0; i < 4; i++) this.sparks.push({ x: gx, y: gy, vx: (Math.random() - 0.5) * 40, vy: -20 - Math.random() * 30, life: 0.35, max: 0.35, color: 0xb8ad98, size: 2 + Math.random() * 2, grav: 120 });
    }
  }
  /** Painted picture of the person who just died, lying on the ground (null without the art pack). */
  private fallenPic(id: number, fam: string, view: ViewState): Texture | null {
    if (!this.pack || this.pack.empty) return null;
    const u = view.units.find((x) => x.id === id);
    // the same person who was standing there: each figure has its own picture lying down,
    // the family's picture is the fallback (it shows that family's first figure)
    const who = this.fallenWho.get(id) || (u ? this.personName(u, view) : null);
    if (who) for (const k of [who, who.replace(/-\d+$/, '')]) { const p = this.pack.prop('fallen-' + k); if (p) return p.tex; }
    const keys = [u?.cop ? 'police' : (view.families[fam]?.short ?? '').toLowerCase()];
    // the player's family may have been renamed: it still wears the Corrado look
    if (fam === this.sess.fam || fam === 'P') keys.push('corrado');
    keys.push('civilian');
    for (const k of keys) { const p = this.pack.prop('fallen-' + k); if (p) return p.tex; }
    return null;
  }
  private addCorpse(x: number, y: number, color?: string, pic?: Texture | null, drop?: number) {
    let s: Sprite;
    if (pic) {
      s = new Sprite(pic);
      s.anchor.set(0.5, 0.62);
      // head to feet about as long as a standing person is tall (the picture adds spread arms and the hat)
      s.scale.set(PERSON_H * 1.12 / pic.width);
      if ((x * 7 + y * 13) % 2 > 1) s.scale.x *= -1;
    } else {
      const key = 'corpse-' + (color ?? 'x');
      let t = this.texCache.get(key);
      if (!t) { t = [Texture.from(corpse(color ? mix(hex(color), 0x222222, 0.25) : 0x555555))]; this.texCache.set(key, t); }
      s = new Sprite(t[0]);
      s.anchor.set(0.5, 0.6);
      s.scale.set(1 / SPRITE_RES);
    }
    const p = toScreen(x, y);
    s.position.set(p.x, p.y);
    s.zIndex = x + y - 0.01;
    this.objects.addChild(s);
    this.corpses.push({ s, life: 25, drop });
  }

  float(x: number, y: number, text: string, color: number) {
    const t = new Text({ text, style: { fontFamily: 'Libre Franklin', fontWeight: '800', fontSize: 15, fill: color, stroke: { color: 0x000000, width: 4 } } });
    t.anchor.set(0.5);
    const p = toScreen(x, y);
    this.overlay.addChild(t);
    this.floats.push({ t, life: 1.8, x: p.x, y: p.y - 40 });
  }
  private updateFloats(dt: number) {
    for (const f of this.floats) {
      f.life -= dt;
      f.t.position.set(f.x, f.y - (1.8 - f.life) * 22);
      f.t.alpha = Math.min(1, f.life);
      f.t.scale.set(1 / Math.max(0.6, this.zoom));
    }
    this.floats = this.floats.filter((f) => { if (f.life <= 0) { f.t.destroy(); return false; } return true; });
  }

  /** The part of the world on screen (in world pixels), with a margin. */
  private viewRect(m = 120) {
    const sw = this.app.screen.width / this.zoom / 2, sh = this.app.screen.height / this.zoom / 2;
    return [this.camX - sw - m, this.camY - sh - m, this.camX + sw + m, this.camY + sh + m];
  }
  private inView(bb: number[]) {
    const v = this.viewRect();
    return bb[2] > v[0] && bb[0] < v[2] && bb[3] > v[1] && bb[1] < v[3];
  }
  private cullT = 0;
  /** Things far off screen are skipped by the GPU (renderable), whatever else decides whether they are visible. */
  private cull(dt: number) {
    this.cullT -= dt;
    if (this.cullT > 0 && !this.tween) return;
    this.cullT = 0.15;
    const [x0, y0, x1, y1] = this.viewRect(260);
    for (const layer of [this.objects, this.lights]) for (const c of layer.children) {
      const p = c.position;
      // tall things stand above their anchor: allow for that below the screen
      c.renderable = p.x > x0 && p.x < x1 && p.y > y0 && p.y < y1 + 360;
    }
  }
  /** Districts the story has not reached yet: darkened, with their name and when they open. */
  private lockG = new Graphics();
  private lockLabels = new Container();
  private lockKey = -2;
  /** Props and lamp glows standing in a closed district (drawn dark). */
  private lockedSprites = new Set<Container>();
  /** Is this point in a district that is not open yet? */
  lockedAt(x: number, y: number) {
    const k = this.lockKey, m = this.map;
    if (k === -1 || k === -2 || !m.dmask?.length) return false;
    const tx = Math.floor(x), ty = Math.floor(y);
    if (tx < 0 || ty < 0 || tx >= m.w || ty >= m.h) return false;
    return (m.dmask[ty * m.w + tx] & k) === 0;
  }
  private drawLocks(open: number) {
    if (open === this.lockKey) return;
    this.lockKey = open;
    this.lockedSprites.clear();
    for (const sp of [...this.props, ...this.lampGlows]) { const t = toWorld(sp.position.x, sp.position.y); if (this.lockedAt(t.x, t.y)) this.lockedSprites.add(sp); }
    const g = this.lockG, map = this.map;
    g.clear();
    for (const t of this.lockLabels.removeChildren()) t.destroy();
    if (open === -1 || !map.dmask?.length || !map.districts?.length) return;
    const { w, h } = map;
    const locked = (x: number, y: number) => (map.dmask[y * w + x] & open) === 0;
    for (let y = 0; y < h; y++) {
      let x = 0;
      while (x < w) {
        if (!locked(x, y)) { x++; continue; }
        let x2 = x + 1;
        while (x2 < w && locked(x2, y)) x2++;
        const a = toScreen(x, y), b = toScreen(x2, y), c = toScreen(x2, y + 1), d = toScreen(x, y + 1);
        g.poly([a.x, a.y, b.x, b.y, c.x, c.y, d.x, d.y]).fill({ color: 0x06080c, alpha: 0.66 });
        x = x2;
      }
    }
    // a brass edge along the border of the open city
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (locked(x, y)) continue;
      const edge = (nx: number, ny: number) => nx >= 0 && ny >= 0 && nx < w && ny < h && locked(nx, ny);
      if (edge(x + 1, y)) { const a = toScreen(x + 1, y), b = toScreen(x + 1, y + 1); g.moveTo(a.x, a.y).lineTo(b.x, b.y); }
      if (edge(x, y + 1)) { const a = toScreen(x, y + 1), b = toScreen(x + 1, y + 1); g.moveTo(a.x, a.y).lineTo(b.x, b.y); }
      if (edge(x - 1, y)) { const a = toScreen(x, y), b = toScreen(x, y + 1); g.moveTo(a.x, a.y).lineTo(b.x, b.y); }
      if (edge(x, y - 1)) { const a = toScreen(x, y), b = toScreen(x + 1, y); g.moveTo(a.x, a.y).lineTo(b.x, b.y); }
    }
    g.stroke({ width: 4, color: 0xc9a45c, alpha: 0.75 });
    // a label in the middle of each closed district
    const n = map.districts.length;
    const sum = Array.from({ length: n }, () => ({ x: 0, y: 0, k: 0 }));
    for (let by = 0; by < map.bh; by++) for (let bx = 0; bx < map.bw; bx++) {
      const d = map.blockDistrict[by * map.bw + bx];
      if (d < 0 || d >= n) continue;
      sum[d].x += bx * BLOCK_PERIOD + ROAD_W + 3; sum[d].y += by * BLOCK_PERIOD + ROAD_W + 3; sum[d].k++;
    }
    sum.forEach((c, d) => {
      if (!c.k || (open >> d) & 1) return;
      const info = LOCK_INFO[d];
      const t = new Text({ text: `🔒 ${map.districts[d].toUpperCase()}\n${info ?? ''}`, style: { fontFamily: 'Libre Franklin', fontWeight: '800', fontSize: 30, fill: 0xe9dcc0, align: 'center', stroke: { color: 0x000000, width: 5 }, letterSpacing: 2 } });
      t.anchor.set(0.5);
      const q = toScreen(c.x / c.k, c.y / c.k);
      t.position.set(q.x, q.y);
      t.alpha = 0.92;
      this.lockLabels.addChild(t);
    });
  }
  /** Keeps the district labels readable at any zoom. */
  private scaleLockLabels() { for (const t of this.lockLabels.children) t.scale.set(Math.max(0.8, Math.min(3.2, 0.9 / this.zoom))); }

  private drawFog(vis: Uint8Array | null) {
    if (!vis) { if (this.fogKey) { this.fogG.clear(); this.fogKey = ''; } return; }
    // cheap change detection
    let h = 0;
    for (let i = 0; i < vis.length; i += 3) h = (h * 31 + vis[i] + this.explored[i] * 2) | 0;
    const key = String(h);
    if (key === this.fogKey) return;
    this.fogKey = key;
    const g = this.fogG;
    g.clear();
    const { w, h: H } = this.map;
    for (let y = 0; y < H; y++) {
      let x = 0;
      while (x < w) {
        const i = y * w + x;
        if (vis[i]) { x++; continue; }
        const ex = this.explored[i];
        let x2 = x + 1;
        while (x2 < w && !vis[y * w + x2] && this.explored[y * w + x2] === ex) x2++;
        const a = toScreen(x, y), b = toScreen(x2, y), c = toScreen(x2, y + 1), d = toScreen(x, y + 1);
        g.poly([a.x, a.y, b.x, b.y, c.x, c.y, d.x, d.y]).fill({ color: 0x05060a, alpha: ex ? 0.38 : 0.62 });
        x = x2;
      }
    }
  }

  private drawFx(dt: number, view: ViewState, nf: number) {
    const g = this.fx;
    g.clear();
    for (const t of this.tracers) {
      t.life -= dt;
      const a = Math.max(0, t.life / 0.16);
      // the bright head travels from gun to target, leaving a fading trail
      const k = Math.min(1, (0.16 - t.life) / 0.05);
      const hx = t.x0 + (t.x1 - t.x0) * k, hy = t.y0 + (t.y1 - t.y0) * k;
      g.moveTo(t.x0, t.y0).lineTo(hx, hy).stroke({ width: 5, color: t.color, alpha: a * 0.18 });
      g.moveTo(t.x0, t.y0).lineTo(hx, hy).stroke({ width: 1.8, color: t.color, alpha: a * 0.95 });
    }
    this.tracers = this.tracers.filter((t) => t.life > 0);
    for (const sp of this.sparks) {
      sp.life -= dt;
      sp.vy += sp.grav * dt;
      sp.x += sp.vx * dt; sp.y += sp.vy * dt;
      g.circle(sp.x, sp.y, sp.size * (sp.a !== undefined ? 1 + (1 - sp.life / sp.max) : 1)).fill({ color: sp.color, alpha: Math.max(0, sp.life / sp.max) * (sp.a ?? 1) });
    }
    this.sparks = this.sparks.filter((sp) => sp.life > 0);
    for (const f of this.flashes) { f.life -= dt; f.s.alpha = Math.max(0, f.life / f.max); }
    this.flashes = this.flashes.filter((f) => { if (f.life <= 0) { f.s.destroy(); return false; } return true; });
    // fires
    for (const b of view.buildings) {
      if (b.fire <= 0 && !b.burned) continue;
      const bs = this.buildings.get(b.id);
      if (!bs) continue;
      const c = toScreen(b.x + b.size / 2, b.y + b.size / 2);
      const top = c.y - bs.art.height;
      if (b.fire > 0) {
        for (let i = 0; i < 14; i++) {
          const ph = (this.time * 2 + i * 0.37) % 1;
          const x = c.x + Math.sin(i * 12.9 + this.time * 3) * b.size * 16;
          const y = top - ph * 40;
          g.circle(x, y, (1 - ph) * 9 + 2).fill({ color: ph < 0.5 ? 0xffb040 : 0xff5a20, alpha: (1 - ph) * 0.85 });
        }
      }
      for (let i = 0; i < 5; i++) {
        const ph = (this.time * 0.4 + i * 0.2) % 1;
        g.circle(c.x + Math.sin(i * 7 + this.time) * 10, top - 20 - ph * 70, 6 + ph * 14).fill({ color: 0x222222, alpha: (1 - ph) * (b.fire > 0 ? 0.5 : 0.18) });
      }
    }
    // cop lights
    for (const u of view.units) {
      if (!u.cop || u.loc !== 'street') continue;
      const us = this.units.get(u.id);
      if (!us || !us.root.visible) continue;
      const on = Math.floor(this.time * 6 + u.id) % 2;
      g.circle(us.root.x, us.root.y - PERSON_H - 2, 2.2).fill({ color: on ? 0xff3030 : 0x3080ff });
    }
    void nf;
  }

  private text(i: number): Text {
    if (!this.texts[i]) {
      const t = new Text({ text: '', style: { fontFamily: 'Libre Franklin', fontWeight: '700', fontSize: 11, fill: 0xffffff, stroke: { color: 0x000000, width: 3 } } });
      t.anchor.set(0.5, 0);
      this.overlay.addChild(t);
      this.texts[i] = t;
    }
    return this.texts[i];
  }
  private drawBars(view: ViewState, seen: (x: number, y: number) => boolean) {
    const g = this.bars;
    g.clear();
    const fg = this.fxGround;
    fg.clear();
    this.textUsed = 0;
    const inv = 1 / Math.max(0.7, this.zoom);
    const ours = new Set<number>();
    for (const u of view.units) if (u.fam === this.sess.fam) ours.add(u.id);
    // name tags: the hero and bosses first, and never on top of each other
    const tags: { x: number; y: number; w: number }[] = [];
    const order = [...view.units].sort((a, c) => Number(c.hero || c.boss) - Number(a.hero || a.boss));
    const tagFor = new Map<number, number>();
    for (const u of order) {
      if (u.loc !== 'street' || !(u.hero || u.boss || this.selected.has(u.id)) || this.zoom <= 0.55) continue;
      if (u.fam !== this.sess.fam && !seen(u.x, u.y)) continue;
      const us = this.units.get(u.id);
      if (!us) continue;
      const x = us.root.x, y = us.root.y + 4;
      const near = tags.find((t) => Math.abs(t.x - x) < t.w && Math.abs(t.y - y) < 13 * inv);
      if (near) { near.w = Math.max(near.w, 40 * inv); tagFor.set(u.id, -1); continue; }
      const name = u.hero || u.boss ? u.name : u.name.split(' ')[0];
      tags.push({ x, y, w: name.length * 6.5 * inv });
      tagFor.set(u.id, tags.length - 1);
    }
    for (const u of view.units) {
      if (u.loc !== 'street') continue;
      if (u.fam !== this.sess.fam && !seen(u.x, u.y)) continue;
      const us = this.units.get(u.id);
      if (!us) continue;
      const x = us.root.x, y = us.root.y;
      const sel = this.selected.has(u.id);
      if (sel) {
        fg.ellipse(x, y, 10, 5).stroke({ width: 2, color: 0xffffff, alpha: 0.9 });
        if (u.path.length && u.fam === this.sess.fam) {
          let a = { x, y };
          for (const p of u.path) { const b = toScreen(p.x, p.y); fg.moveTo(a.x, a.y).lineTo(b.x, b.y); a = b; }
          fg.stroke({ width: 1.5, color: 0xffffff, alpha: 0.35 });
        }
      } else if (u.fam !== this.sess.fam && !u.cop) {
        const f = view.families[u.fam];
        fg.ellipse(x, y, 8, 4).stroke({ width: 1.5, color: f ? hex(f.color) : 0xffffff, alpha: 0.7 });
      } else if (u.fam === this.sess.fam) {
        fg.ellipse(x, y, 8, 4).stroke({ width: 1.5, color: hex(view.families[u.fam]?.color ?? '#3fbf8a'), alpha: 0.7 });
      }
      const fighting = view.time - u.lastShot < 1.5 || view.time - u.lastHurt < 1.5;
      if (fighting) {
        const pulse = 0.5 + 0.5 * Math.sin(this.time * 12);
        fg.ellipse(x, y, 12 + pulse * 2, 6 + pulse).stroke({ width: 2.2, color: 0xff3a2a, alpha: 0.55 + pulse * 0.35 });
      }
      const showBar = u.hp < u.maxHp - 0.5 || sel || fighting;
      if (showBar) {
        const w = 34 * inv, h = 5 * inv, by = y - (PERSON_H + 8) * (u.hero || u.boss ? 1.1 : 1);
        g.rect(x - w / 2, by, w, h).fill({ color: 0x000000, alpha: 0.65 });
        const r = Math.max(0, u.hp / u.maxHp);
        const barColor = u.fam === this.sess.fam ? (r > 0.4 ? 0x7be08f : 0xff6b5a) : u.cop ? 0x7aa8ff : (r > 0.4 ? 0xe8c060 : 0xff6b5a);
        g.rect(x - w / 2, by, w * r, h).fill({ color: barColor });
        g.rect(x - w / 2, by, w, h).stroke({ width: 1, color: 0x000000, alpha: 0.8 });
        if (u.fam === this.sess.fam && u.heat > 0) {
          g.rect(x - w / 2, by + h + 1, w, h * 0.7).fill({ color: 0x000000, alpha: 0.6 });
          g.rect(x - w / 2, by + h + 1, (w * u.heat) / 100, h * 0.7).fill({ color: u.heat >= 50 ? 0xff5a5a : 0xd8b25a });
        }
      }
      if (u.task && u.fam === this.sess.fam && u.task.total > 0 && u.task.k !== 'cards') {
        const w = 30 * inv, by = y - PERSON_H - 14;
        g.rect(x - w / 2, by, w, 4 * inv).fill({ color: 0x000000, alpha: 0.65 });
        g.rect(x - w / 2, by, (w * Math.min(1, u.task.t / u.task.total)), 4 * inv).fill({ color: 0xd8b25a });
      }
      if (u.fam === this.sess.fam && u.heat >= 50) {
        g.circle(x + 9, y - PERSON_H + 2, 4 * inv).fill({ color: 0xff3a3a });
      }
      // an enemy aiming at one of ours gets a red marker overhead
      if (u.fam !== this.sess.fam && ours.has(u.target) && view.time - u.lastShot < 3) {
        const pulse = 0.5 + 0.5 * Math.sin(this.time * 10);
        const ty = y - (PERSON_H + 20) * (u.boss ? 1.1 : 1) - pulse * 3 * inv;
        g.poly([x - 7 * inv, ty - 8 * inv, x + 7 * inv, ty - 8 * inv, x, ty]).fill({ color: 0xff3a2a }).stroke({ width: 1.5, color: 0x000000 });
      }
      if (tagFor.has(u.id) && tagFor.get(u.id)! >= 0) {
        const t = this.text(this.textUsed++);
        t.visible = true;
        const others = [...tagFor.entries()].filter(([id, i]) => i === -1 && this.units.get(id) && Math.abs(this.units.get(id)!.root.x - x) < 40 * inv && Math.abs(this.units.get(id)!.root.y - y) < 16 * inv).length;
        t.text = (u.hero || u.boss ? u.name : u.name.split(' ')[0]) + (others ? ` +${others}` : '');
        t.position.set(x, y + 4);
        t.scale.set(inv);
        t.style.fill = u.boss && u.fam !== this.sess.fam ? 0xffd36b : 0xffffff;
      }
    }
    // capture progress on buildings
    for (const b of view.buildings) {
      const entries = Object.entries(b.prog);
      if (!entries.length) continue;
      const [fid, v] = entries.sort((a, c) => c[1] - a[1])[0];
      if (v < 1) continue;
      const bs = this.buildings.get(b.id);
      if (!bs) continue;
      const c = toScreen(b.x + b.size / 2, b.y + b.size / 2);
      const top = c.y - bs.art.height - 18;
      const w = 50 * inv;
      g.rect(c.x - w / 2, top, w, 6 * inv).fill({ color: 0x000000, alpha: 0.7 });
      g.rect(c.x - w / 2, top, (w * Math.min(100, v)) / 100, 6 * inv).fill({ color: hex(view.families[fid as FamId]?.color ?? '#ffffff') });
    }
    // selected vehicle
    if (this.selectedVehicle >= 0) {
      const vs = this.vehicles.get(this.selectedVehicle);
      if (vs) fg.ellipse(vs.root.x, vs.root.y, 22, 11).stroke({ width: 2, color: 0xffffff, alpha: 0.9 });
    }
    // the tactical plan: a dashed gold line from who to where, and the order's number at the end
    for (const m of this.planMarks) {
      const a = toScreen(m.x0, m.y0), b = toScreen(m.x1, m.y1);
      const len = Math.hypot(b.x - a.x, b.y - a.y), dash = 7 * inv;
      for (let d = 0; d < len; d += dash * 2) {
        const t0 = d / len, t1 = Math.min(1, (d + dash) / len);
        g.moveTo(a.x + (b.x - a.x) * t0, a.y + (b.y - a.y) * t0).lineTo(a.x + (b.x - a.x) * t1, a.y + (b.y - a.y) * t1);
      }
      g.stroke({ width: 2 * inv, color: 0xd8b25a, alpha: 0.9 });
      g.circle(b.x, b.y, 8 * inv).fill({ color: 0x14241f, alpha: 0.9 }).stroke({ width: 1.5 * inv, color: 0xd8b25a });
      const t = this.text(this.textUsed++);
      t.visible = true; t.text = String(m.n); t.position.set(b.x, b.y - 7 * inv); t.scale.set(inv); t.style.fill = 0xffd36b;
    }
    for (let i = this.textUsed; i < this.texts.length; i++) this.texts[i].visible = false;
  }

  // ---------- picking ----------
  pick(sx: number, sy: number): Hit {
    const view = this.sess.view();
    const p = this.screenToIso(sx, sy);
    let best: Hit | null = null, bestD = 1e9;
    const R = Math.max(14, 16 / this.zoom);
    for (const u of view.units) {
      const us = this.units.get(u.id);
      if (!us || !us.root.visible) continue;
      const dx = p.x - us.root.x, dy = p.y - (us.root.y - PERSON_H * 0.45);
      const d = Math.hypot(dx, dy * 0.7);
      if (d < R + 6 && d < bestD) { bestD = d; best = { k: 'unit', u }; }
    }
    if (best) return best;
    for (const v of view.vehicles) {
      const vs = this.vehicles.get(v.id);
      if (!vs || !vs.root.visible) continue;
      const d = Math.hypot(p.x - vs.root.x, (p.y - vs.root.y + 6) * 1.4);
      if (d < 26 && d < bestD) { bestD = d; best = { k: 'vehicle', v }; }
    }
    if (best) return best;
    for (const d of view.drops) {
      const ds = this.drops.get(d.id);
      if (!ds) continue;
      const dd = Math.hypot(p.x - ds.s.x, (p.y - ds.s.y) * 1.6);
      if (dd < 16 && dd < bestD) { bestD = dd; best = { k: 'drop', d }; }
    }
    if (best) return best;
    let bb: BSprite | null = null;
    for (const bs of this.buildings.values()) {
      if (inPoly(p.x, p.y, bs.poly) && (!bb || bs.depth > bb.depth)) bb = bs;
    }
    if (bb) return { k: 'building', b: view.buildings[bb.b.id] ?? bb.b };
    const t = toWorld(p.x, p.y);
    return { k: 'ground', x: t.x, y: t.y };
  }

  destroy() {
    this.root.destroy({ children: true });
    for (const t of this.texCache.values()) for (const x of t) x.destroy(true);
    for (const t of this.carCache.values()) for (const x of t) x.tex.destroy(true);
    // imported pictures belong to the shared art pack and must outlive this renderer
    for (const b of this.buildings.values()) { if (b.custom) continue; b.dayTex.destroy(true); b.lit.texture.destroy(true); b.burned?.destroy(true); }
  }
}

function inPoly(x: number, y: number, pts: number[]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 2; i < pts.length; j = i, i += 2) {
    const xi = pts[i], yi = pts[i + 1], xj = pts[j], yj = pts[j + 1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export { BTYPES };
