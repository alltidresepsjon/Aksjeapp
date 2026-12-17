// One running mission (a campaign chapter in the city, or a Turf War match): the map and the controls around it.
//
// Layout (landscape phone first, the same on a tablet or a PC):
//   top bar: money and net per day · day, clock and district · heat and name · pause and speed · menu, overview
//   top left: the chapter's goals (folds away; tap a goal to find it)      top right: Uncle Tommaso
//   bottom left: minimap (folds; opens the big city map)   bottom: portraits of the crew   bottom right: actions
//   a building tapped: a compact panel on the right, with "More" for everything else
// The overview (crew, businesses, Herald, goals) and the city map open over the map and pause a campaign.

import { store } from '../ui/storage';
import { ask, choose, promptText } from '../ui/dialog';
import { Application, Graphics, Sprite, Texture } from 'pixi.js';
import {
  BTYPES, BUYERS, CHAPTERS, CLOSE_HOUR, OPEN_HOUR, CONTRACT_CRATES, DISTRICTS, OFFICIALS, ROSIE_ON_SLIPS, WITNESSES, buildingPerDay, dailyBooks, PERIOD, RACKETS, SPEC_INFO, repLevel, VEHICLES, VEHICLE_LIST, WEAPONS, WEAPON_LIST, isNight, isOpen, nightFactor,
  type Act, type Building, type Command, type GameEvent, type Objective, type Racket, type Stance, type StatKey, type Unit, type Vehicle, type ViewState, type WeaponId,
} from '@bg/shared';
import { WorldRenderer, type Hit } from '../render/WorldRenderer';
import { MAP_LAYERS, Minimap, type MapLayer } from '../render/Minimap';
import { Input } from '../input/Input';
import { loadArtPack } from '../render/artPack';
import { audio } from '../audio/Audio';
import type { Session } from '../session/Session';
import { $, $$, clock, el, esc, money, setHtml, statIcons } from '../ui/dom';
import { packPortrait, portrait, statStars } from '../ui/portraits';

export interface GameOptions {
  title: string;
  subtitle: string;
  tip?: string;
  onEnd: (won: boolean, text: string) => void;
  onQuit: () => void;
  quitLabel: string;
  /** The player's own names for the hero and the family. */
  names?: (text: string) => string;
  /** Saves the game; returns a short confirmation. Only for the campaign. */
  onSave?: () => string;
  /** Campaign in the city: a district to show first (it just opened), a saved camera, the advance on offer. */
  city?: { reveal?: number; cam?: { x: number; y: number; zoom: number }; advance?: () => number; ui?: unknown };
}

type Mode = 'none' | 'kidnap' | 'routeFrom' | 'routeTo' | 'box' | 'patrol' | 'guard' | 'tail' | 'drive' | 'load' | 'unload';

/** A touch screen without a mouse: phones and tablets. */
const touchUi = () => matchMedia('(pointer: coarse)').matches;

const STANCES: { k: Stance; label: string; short: string; hint: string }[] = [
  { k: 'passive', label: 'Passive', short: 'Hold', hint: 'Hold fire. Sneak past, stay unnoticed.' },
  { k: 'defensive', label: 'Defend', short: 'Defend', hint: 'Shoot back at anyone who threatens us.' },
  { k: 'aggressive', label: 'Attack', short: 'Attack', hint: 'Open fire on any rival in range, and chase them.' },
];

export class Game {
  root: HTMLElement;
  app = new Application();
  renderer!: WorldRenderer;
  minimap!: Minimap;
  input!: Input;
  sel = new Set<number>();
  selVehicle = -1;
  /** A car the camera rides along with (Locate); any camera move of the player's own ends it. */
  private follow: { id: number; cx: number; cy: number } | null = null;
  selBuilding = -1;
  mode: Mode = 'none';
  routeFrom = -1;
  private uiT = 0;
  private ended = false;
  private destroyed = false;
  private lastNews = '';
  private toastsSeen = new Set<number>();
  private lastNight = false;
  private ambT = 0;
  /** The overview over the map: which tab, or none. */
  private ov: '' | 'crew' | 'biz' | 'garage' | 'books' | 'paper' | 'goals' = '';
  /** The Overview opens where it was left: tab, filters and scroll. */
  private lastOv: NonNullable<Game['ov']> = 'crew';
  private ovScroll: Record<string, number> = {};
  private ovPaused = false;
  /** The order slips (chapter 3) or the receipt (chapter 4) are open over the map. */
  private dealOpen = false;
  private mickConfirm = false;
  private bizFilter = 'mine';
  private goalsOpen = true;
  /** While a lesson runs the panel shows one goal; a tap on the heading shows them all. */
  private goalsAll = false;
  /** The lesson, carried by the building card while it is open (the separate bubble hides then). */
  private cardTip = '';
  private mmOpen = true;
  private moreOpen = false;
  private cardMore = false;
  private bigMap: Minimap | null = null;
  private revealing = false;
  private rotPaused = false;
  private stanceOpen = false;
  /** Up to three named groups of this campaign's people (stable ids and names, so a reused id is not mistaken). */
  groups: { name: string; ids: number[]; names: string[] }[] = [];
  /** Gesture timings (CSS pixels and milliseconds). */
  static readonly TAP_SLOP = 10;
  static readonly DOUBLE_MS = 280;
  static readonly HOLD_MS = 450;

  /** Background layers follow the clock, the weather and fires near the middle of the screen. */
  private ambience(v: ViewState) {
    const r = this.renderer;
    const cx = this.app.screen.width / 2, cy = this.app.screen.height / 2;
    let fire = 0;
    for (const b of v.buildings) {
      if (!(b.fire > 0)) continue;
      const p = r.tileToScreen(b.door.x, b.door.y);
      fire = Math.max(fire, 1 - Math.hypot(p.x - cx, p.y - cy) / Math.max(500, this.app.screen.width * 0.7));
    }
    const h = v.hour;
    const dusk = h >= 19 && h < 21 ? (h - 19) / 2 : h >= 5 && h < 7 ? 1 - (h - 5) / 2 : isNight(h) ? 1 : 0;
    const quiet = v.rain ? 0.5 : 1;
    audio.ambience({ day: (1 - dusk) * quiet, night: dusk * quiet * (v.rain ? 0.3 : 1), rain: v.rain ? 1 : 0, fire: Math.max(0, fire) });
  }

  constructor(private host: HTMLElement, public sess: Session, private opts: GameOptions) {
    this.root = el(`<div class="game ui2">
      <header id="hud">
        <div class="hc hl">
        <button id="h-menu" class="tb-ic" title="Menu (Esc)" aria-label="Menu">☰</button><button class="tb-ic bd-short" hidden data-bd-screen title="Full screen" aria-label="Full screen">⛶</button>
        <button class="tb-cash" id="h-econ" title="Money: tap for the books, your name and the heat"><b id="h-cash">$0</b><small id="h-inc">+$0/day</small></button>
        <div class="tb-meter" id="h-heat" title="Heat: from 50 the police hunt that person"><small>Heat</small><div class="bar heat"><i></i></div></div>
        </div>
        <div class="hc hm">
        <div class="tb-time"><b id="h-clock">08:00</b><small id="h-day">Day 1</small></div>
        <div id="speed">
          <button data-sp="0" title="Pause (Space)" aria-label="Pause">❚❚</button>
          <button data-sp="1" title="Normal speed (1)">1×</button>
          <button data-sp="2" title="Fast (2)">2×</button>
          <button data-sp="3" title="Fastest (3)">3×</button>
          <button data-sp="skip" title="Skip to dusk/dawn (N)" class="skip" aria-label="Skip">⏭</button>
        </div>
        </div>
        <div class="hc hr">
        <div id="goals"></div>
        <div id="advisor">
          <div id="adv-bubble"></div>
          <button id="adv-face" title="Messages and rumours">${ADVISOR_SVG}<span class="badge" id="adv-badge"></span></button>
          <div id="adv-log"></div>
        </div>
        <button id="h-over" class="tb-ic tb-over" title="Overview: crew, businesses, Herald, goals (Tab)"><span class="ovl">Overview</span><span class="ovi">▤</span><span class="badge" id="ov-badge"></span></button>
        </div>
        <div id="econ"></div>
      </header>
      <main><div id="view">
        <div id="paused"><b>Paused</b><span id="paused-why"></span><div id="plan"></div><button data-sp="resume" class="btn gold">▶ Play</button></div>
        <div id="adv-tut"></div>
        <div id="arrows"></div>
        <div id="modehint"></div>
        <div id="boxsel"></div>
        <div id="bottom">
        <div id="mm"><div id="mmhost"></div><div class="mmbtns"><button data-mm="city" title="City map (M)">Map</button><button data-z="in" title="Zoom in (+): Empire, Tactical, Street" aria-label="Zoom in">+</button><button data-z="out" title="Zoom out (−): Street, Tactical, Empire" aria-label="Zoom out">−</button><button data-mm="fold" class="fold" title="Fold the minimap" aria-label="Fold">◂</button></div><span id="zl" aria-live="polite"></span></div>
        <div class="stripwrap"><div id="strip"></div><button id="strip-more" class="strip-more" aria-label="More people and cars">›</button></div>
        <div id="ctx"></div>
        </div>
        <div id="more"></div>
        <div id="card"></div>
        <div id="reveal"></div>
      </div></main>
      <div id="overlay" data-a="backdrop"></div>
      <div id="rotate"><div><b>Turn your phone sideways</b><p>Port Halloran is played in landscape. The game is paused until you turn it back.</p></div></div>
    </div>`);
    host.appendChild(this.root);
  }

  async start() {
    const view = $('#view', this.root);
    await this.app.init({ resizeTo: view, background: 0x0b0d12, antialias: true, resolution: Math.min(2, devicePixelRatio || 1), autoDensity: true });
    if (this.destroyed) return;
    view.prepend(this.app.canvas);
    const pack = await loadArtPack();
    this.pack = pack;
    if (this.destroyed) return;
    this.renderer = new WorldRenderer(this.app, this.sess.map, this.sess, pack);
    const face = pack.ui('tommaso');
    if (face) $('#adv-face', this.root).insertAdjacentHTML('afterbegin', `<img src="${face}" alt="">`), $('#adv-face svg', this.root)?.remove();
    this.app.stage.addChild(this.renderer.root);
    // screen-space weather and a cinematic vignette
    this.rainG = new Graphics();
    const vc = document.createElement('canvas'); vc.width = 256; vc.height = 256;
    const vx = vc.getContext('2d')!;
    const grad = vx.createRadialGradient(128, 128, 60, 128, 128, 182);
    grad.addColorStop(0, 'rgba(0,0,0,0)'); grad.addColorStop(1, 'rgba(8,6,4,0.62)');
    vx.fillStyle = grad; vx.fillRect(0, 0, 256, 256);
    this.vignette = new Sprite(Texture.from(vc));
    this.app.stage.addChild(this.rainG, this.vignette);
    // a small screen starts with the minimap folded
    // on a phone the portraits need the room more than the minimap does; the Map button stays
    this.mmOpen = innerWidth >= 900 || (innerWidth >= 640 && innerHeight >= 600);
    this.minimap = new Minimap(this.sess.map, this.sess, this.renderer, $('#mmhost', this.root), { width: this.mmWidth(), onDouble: (x, y) => this.openCityMap({ x, y }) });
    this.renderer.onEvent = (e, vis) => this.onEvent(e, vis);
    this.input = new Input(this.app.canvas, {
      tap: (x, y, m) => this.onTap(x, y, m.shift),
      secondary: (x, y) => this.onSecondary(x, y),
      pan: (dx, dy) => this.renderer.panBy(dx, dy),
      zoom: (f, x, y) => this.renderer.zoomAt(f, x, y),
      boxMode: () => this.mode === 'box',
      box: (x0, y0, x1, y1) => this.boxSelect(x0, y0, x1, y1),
      boxPreview: (r) => {
        const b = $('#boxsel', this.root);
        if (!r) { b.style.display = 'none'; return; }
        Object.assign(b.style, { display: 'block', left: Math.min(r.x0, r.x1) + 'px', top: Math.min(r.y0, r.y1) + 'px', width: Math.abs(r.x1 - r.x0) + 'px', height: Math.abs(r.y1 - r.y0) + 'px' });
      },
    });
    this.loadUi(this.opts.city?.ui);
    // a calm city on request, or when the device asks for less motion
    const calm = store.getItem('bg-calm');
    this.renderer.ambient.calm = calm === '1' || (calm === null && matchMedia('(prefers-reduced-motion: reduce)').matches);
    this.bindUi();
    this.placeCamera();
    this.restorePlan();
    this.app.ticker.add((t) => this.frame(t.deltaMS / 1000));
    addEventListener('keydown', this.onKey);
    addEventListener('resize', this.onResize);
    audio.startMusic();
    this.onResize();
    this.refresh();
    if (this.opts.city?.reveal !== undefined) this.reveal(this.opts.city.reveal);
  }

  private mmWidth() { return innerWidth < 700 || innerHeight < 420 ? 132 : 176; }
  /** Size changes: the camera keeps its spot, the minimap fits, and a phone held upright pauses the game. */
  private onResize = () => {
    if (!this.renderer) return;
    this.renderer.applyCamera();
    const w = this.mmWidth();
    if (this.minimap && parseInt(this.minimap.cv.style.width) !== w) {
      this.minimap.destroy();
      this.minimap = new Minimap(this.sess.map, this.sess, this.renderer, $('#mmhost', this.root), { width: w, onDouble: (x, y) => this.openCityMap({ x, y }) });
    }
    const upright = touchUi() && innerHeight > innerWidth * 1.05;
    this.root.classList.toggle('upright', upright);
    if (!this.sess.isNet) {
      if (upright && !this.sess.paused) { this.sess.togglePause(); this.rotPaused = true; }
      else if (!upright && this.rotPaused) { this.rotPaused = false; if (this.sess.paused && !this.ov) this.sess.togglePause(); }
    }
  };
  private rainG!: Graphics;
  private vignette!: Sprite;
  private rainDrops: { x: number; y: number; v: number }[] = [];
  /** Rain (decided by the simulation: fewer witnesses, shorter sight). */
  private weather(dt: number, v: ViewState) {
    const sw = this.app.screen.width, sh = this.app.screen.height;
    this.vignette.width = sw; this.vignette.height = sh;
    const want = v.rain ? 1 : 0;
    this.renderer.rain += (want - this.renderer.rain) * Math.min(1, dt * 0.5);
    const g = this.rainG;
    g.clear();
    if (this.renderer.rain < 0.03) return;
    const n = Math.floor(220 * this.renderer.rain);
    while (this.rainDrops.length < n) this.rainDrops.push({ x: Math.random() * sw, y: Math.random() * sh, v: 700 + Math.random() * 400 });
    this.rainDrops.length = n;
    for (const d of this.rainDrops) {
      d.y += d.v * dt; d.x -= d.v * 0.18 * dt;
      if (d.y > sh) { d.y = -20; d.x = Math.random() * (sw + 100); }
      g.moveTo(d.x, d.y).lineTo(d.x + 3, d.y - 16);
    }
    g.stroke({ width: 1.4, color: 0xd0dce8, alpha: 0.55 * this.renderer.rain });
  }
  private cameraPlaced = false;
  /** The first camera: a saved one, else our headquarters at the normal zoom for this screen. */
  private placeCamera() {
    if (this.cameraPlaced) return;
    const v = this.sess.view();
    const cam = this.opts.city?.cam;
    const Z = this.renderer.zoomLevels();
    if (cam) {
      this.cameraPlaced = true;
      this.renderer.zoom = Math.max(Z.overview, Math.min(Z.near, cam.zoom));
      this.renderer.centerOnTile(cam.x, cam.y);
    } else {
      const hq = v.buildings.find((b) => b.hqOf === this.sess.fam) ?? v.buildings.find((b) => b.owner === this.sess.fam);
      if (!hq) return;
      this.cameraPlaced = true;
      this.renderer.zoom = Z.normal;
      this.renderer.centerOnTile(hq.door.x, hq.door.y - 0.5);
    }
    const hero = v.units.find((u) => u.fam === this.sess.fam && u.hero);
    const tutorialAhead = v.chapter === 'c1' && !store.getItem('bg-tutorial-done');
    if (hero && !tutorialAhead) this.sel.add(hero.id);
  }
  /** Where the camera is (saved with the game). */
  cameraState() { return this.renderer ? this.renderer.cameraState() : undefined; }

  /** A district has just opened: the camera flies over to show it (tap to skip), then the game waits, paused. */
  private reveal(d: number) {
    const map = this.sess.map;
    let sx = 0, sy = 0, k = 0;
    for (let by = 0; by < map.bh; by++) for (let bx = 0; bx < map.bw; bx++) if (map.blockDistrict[by * map.bw + bx] === d) { sx += bx * PERIOD + 4; sy += by * PERIOD + 4; k++; }
    if (!k) return;
    if (!this.sess.paused) this.sess.togglePause();
    this.revealing = true;
    const box = $('#reveal', this.root);
    const name = map.districts[d] ?? DISTRICTS[d]?.name ?? '';
    box.innerHTML = `<div class="rv"><small>Now open</small><b>${esc(name)}</b><span>${esc(DISTRICTS[d]?.blurb ?? '')}</span></div><button class="btn" data-rv="skip">Skip ▸</button>`;
    box.classList.add('show');
    const Z = this.renderer.zoomLevels();
    const end = () => {
      if (!this.revealing) return;
      this.revealing = false;
      box.classList.remove('show');
      box.innerHTML = '';
      this.pausedWhy = `${name} is open. Press play when you are ready.`;
      this.refresh();
    };
    box.onclick = (e) => { if ((e.target as HTMLElement).closest('[data-rv]')) this.renderer.stopGlide(true); };
    setTimeout(() => this.renderer.glideTo(sx / k, sy / k, Math.max(Z.overview * 1.3, Z.normal * 0.6), 2.6, () => setTimeout(end, 900)), 500);
  }
  private pausedWhy = '';

  private frame(dt: number) {
    if (this.destroyed) return;
    this.sess.update(dt);
    if (!this.cameraPlaced) this.placeCamera();
    const v = this.sess.view();
    // drop stale selections
    for (const id of [...this.sel]) { const u = v.units.find((x) => x.id === id); if (!u || u.fam !== this.sess.fam || (u.loc !== 'street' && u.loc !== 'inside' && u.loc !== 'car')) this.sel.delete(id); }
    if (this.selVehicle >= 0 && !v.vehicles.some((x) => x.id === this.selVehicle && !x.dead)) this.selVehicle = -1;
    this.renderer.selected = this.sel;
    this.renderer.selectedVehicle = this.selVehicle;
    this.renderer.selectedBuilding = this.selBuilding;
    // the camera rides with the followed car (smooth: the renderer's car position between ticks)
    if (this.follow) {
      const f = this.follow, r = this.renderer;
      const car = v.vehicles.find((x) => x.id === f.id && !x.dead);
      if (!car || Math.hypot(r.camX - f.cx, r.camY - f.cy) > 2) this.follow = null;
      else { const p = this.sess.lerpCar(car.id, car.x, car.y, car.hd ?? 0); r.centerOnTile(p.x, p.y); f.cx = r.camX; f.cy = r.camY; }
    }
    this.renderer.sync(dt);
    this.weather(dt, v);
    if (this.mmOpen) this.minimap.update(dt);
    this.bigMap?.update(dt);
    const night = isNight(v.hour);
    if (night !== this.lastNight) { this.lastNight = night; audio.setNight(night); }
    this.ambT -= dt;
    if (this.ambT <= 0) { this.ambT = 0.5; this.ambience(v); }
    this.uiT -= dt;
    if (this.uiT <= 0) { this.uiT = 0.2; this.refresh(); }
    if (this.opts.onSave && !v.result) {
      this.autoT += dt;
      const morning = v.day !== this.lastSaveDay && v.hour >= 6;
      if (morning || this.autoT > 120) { this.autoT = 0; this.lastSaveDay = v.day; this.opts.onSave(); }
    }
    if (v.result && !this.ended) {
      this.ended = true;
      const won = v.result.winner === this.sess.fam;
      if (won) audio.fanfare(); else audio.lose();
      audio.silenceAmbience();
      setTimeout(() => this.opts.onEnd(won, v.result!.text), 900);
    }
  }

  // ---------- events → sound + notifications ----------
  private onEvent(e: GameEvent, visible: boolean) {
    const r = this.renderer;
    const distVol = (x: number, y: number) => {
      const p = r.tileToScreen(x, y);
      const cx = this.app.screen.width / 2, cy = this.app.screen.height / 2;
      const d = Math.hypot(p.x - cx, p.y - cy) / Math.max(400, this.app.screen.width);
      return Math.max(0, 1 - d) * (0.4 + r.zoom * 0.3);
    };
    if (e.k === 'shot' && visible) audio.shot(e.w, distVol(e.x, e.y) * (e.w === 'tommy' ? 0.6 : 1));
    else if (e.k === 'siren') audio.siren(distVol(e.x, e.y) * 0.8 + 0.1);
    else if (e.k === 'cash' && e.fam === this.sess.fam && e.amount >= 20) audio.cash();
    else if (e.k === 'fire') audio.fire();
    else if (e.k === 'death' && visible) { if (e.u === undefined && e.drop === undefined) audio.wreck(distVol(e.x, e.y)); else audio.death(distVol(e.x, e.y)); }
    else if (e.k === 'capture' && (e.fam === this.sess.fam || e.prev === this.sess.fam)) audio.door(0.6);
    else if (e.k === 'toast' && e.fam === this.sess.fam && !this.toastsSeen.has(e.id)) {
      this.toastsSeen.add(e.id);
      if (/crates/.test(e.text)) audio.crate();
      // a building under attack is told once, until the fight there is over
      const atk = /^(.*) is under attack!$/.exec(e.text);
      if (atk) { if (this.alertOn.has('atk:' + atk[1])) return; this.alertOn.add('atk:' + atk[1]); }
      this.toast(e.text, e.urgent, e.x !== undefined ? { x: e.x, y: e.y! } : undefined, true);
    }
  }
  // ---------- the advisor: Uncle Tommaso tells you the news, one line at a time ----------
  private messages: { text: string; urgent: boolean; at?: { x: number; y: number }; when: string; read: boolean; cat: 'critical' | 'important' | 'info'; n: number; t: number }[] = [];
  /** Pause the game when an alert of this kind comes in (off unless the player turns it on). */
  private alertPause: Record<string, boolean> = { critical: false, important: false };
  /** Problems already told about: a new alert only once the problem has gone and come back. */
  private alertOn = new Set<string>();
  private alertsPrimed = false;
  /** Watches for a change of state (a bar runs dry, a fight at one of ours ends) once a second. */
  private watchAlerts(v: ViewState) {
    const P = this.sess.fam;
    for (const b of v.buildings) {
      if (b.owner !== P) { this.alertOn.delete('dry:' + b.id); continue; }
      const dry = b.racket === 'speakeasy' && b.stock <= 0 && b.shut <= 0;
      const k = 'dry:' + b.id;
      if (dry && !this.alertOn.has(k)) { this.alertOn.add(k); if (this.alertsPrimed) this.toast(`${b.name} has run out of liquor. Bring crates before the bar opens.`, false, b.door, true); }
      else if (!dry) this.alertOn.delete(k);
    }
    for (const key of [...this.alertOn]) {
      if (!key.startsWith('atk:')) continue;
      const b = v.buildings.find((x) => x.name === key.slice(4));
      if (!b || b.owner !== P || !Object.entries(b.prog).some(([f, n]) => f !== P && n > 0)) this.alertOn.delete(key);
    }
    this.alertsPrimed = true;
  }
  private alertT = 0;
  private logFilter: 'all' | 'critical' | 'important' = 'all';
  private bubbleTimer = 0;
  private logOpen = false;
  /** Show a message from the advisor. `log` = keep it in the message list (hints and errors are only shown briefly). */
  toast(text: string, urgent = false, at?: { x: number; y: number }, log = false) {
    const v = this.sess.view();
    if (log) {
      const cat = urgent ? 'critical' : 'important';
      // the same news again within the hour: one line with a count
      const abs = (v.day - 1) * 24 + v.hour;
      const same = this.messages.find((m) => m.text === text && abs - m.t < 1);
      if (same) { same.n++; same.read = this.logOpen; same.when = `Day ${v.day}, ${clock(v.hour)}`; same.t = abs; this.messages.splice(this.messages.indexOf(same), 1); this.messages.unshift(same); }
      else this.messages.unshift({ text, urgent, at, when: `Day ${v.day}, ${clock(v.hour)}`, read: this.logOpen, cat, n: 1, t: abs });
      if (this.messages.length > 80) this.messages.pop();
      if (this.alertPause[cat] && !this.sess.paused && !this.sess.isNet) { this.sess.togglePause(); this.userPause = true; this.pausedWhy = text; }
    }
    const bubble = $('#adv-bubble', this.root);
    bubble.className = 'show' + (urgent ? ' urgent' : '') + (at ? ' jumpable' : '');
    bubble.innerHTML = `${at ? '<span class="jump">◎</span>' : ''}${esc(text)}`;
    bubble.onclick = () => { if (at) this.renderer.centerOnTile(at.x, at.y); bubble.className = ''; };
    clearTimeout(this.bubbleTimer);
    this.bubbleTimer = window.setTimeout(() => { bubble.className = ''; }, urgent ? 6500 : 4000);
    const face = $('#adv-face', this.root);
    face.classList.remove('talk'); void face.offsetWidth; face.classList.add('talk');
    face.classList.toggle('alarm', urgent);
    if (urgent) { audio.alert(); setTimeout(() => face.classList.remove('alarm'), 6500); }
    this.renderLog();
  }
  private renderLog() {
    const unread = this.messages.filter((m) => !m.read).length;
    const badge = $('#adv-badge', this.root);
    badge.textContent = unread ? String(Math.min(99, unread)) : '';
    badge.style.display = unread ? 'inline-block' : 'none';
    const log = $('#adv-log', this.root);
    log.classList.toggle('open', this.logOpen);
    if (!this.logOpen) return;
    const who = this.sess.isNet ? 'Your consigliere' : 'Uncle Tommaso';
    const f = this.logFilter;
    const list = this.messages.map((m, i) => ({ m, i })).filter(({ m }) => f === 'all' || m.cat === f);
    const chip = (k: string, l: string) => `<button class="chip ${f === k ? 'on' : ''}" data-adv-f="${k}">${l}</button>`;
    const pz = (k: string, l: string) => `<button class="chip ${this.alertPause[k] ? 'on' : ''}" data-adv-p="${k}">${l} ${this.alertPause[k] ? 'ON' : 'OFF'}</button>`;
    log.innerHTML = `<div class="adv-head"><b>${who}</b><span class="mute"> · what I'm hearing</span><button class="x" data-adv="close" aria-label="Close">×</button></div>
      <div class="chips">${chip('all', 'All')}${chip('critical', 'Critical')}${chip('important', 'Important')}</div>
      ${list.length ? list.map(({ m, i }) => `<div class="adv-msg ${m.urgent ? 'urgent' : ''} ${m.at ? 'jumpable' : ''}" data-adv-i="${i}"><small>${esc(m.when)}${m.cat === 'critical' ? ' · critical' : ''}${m.n > 1 ? ` · ×${m.n}` : ''}</small>${m.at ? '<span class="jump">◎</span>' : ''}${esc(m.text)}</div>`).join('') : '<p class="mute">Nothing yet. Quiet streets make me nervous.</p>'}
      <div class="chips adv-pz"><span class="mute">Pause the game on:</span>${pz('critical', 'Critical')}${pz('important', 'Important')}</div>`;
  }
  private toggleLog(open = !this.logOpen) {
    this.logOpen = open;
    if (open) for (const m of this.messages) m.read = true;
    $('#adv-bubble', this.root).className = '';
    this.renderLog();
  }
  private cmd(c: Command) {
    if (c.c === 'move' || c.c === 'act' || c.c === 'attack') this.ordersGiven++;
    if (this.planning() && Game.PLANNABLE.has(c.c)) return this.addPlan(c);
    const err = this.sess.command(c);
    if (err) this.toast(err, false, undefined, false);
    else if (c.c === 'drive' || c.c === 'route') audio.engine(0.55);
    else audio.click();
    this.refresh();
    return err;
  }

  // ---------- map input ----------
  private mine(u: Unit) { return u.fam === this.sess.fam; }
  private selectedUnits(): Unit[] {
    const v = this.sess.view();
    return [...this.sel].map((id) => v.units.find((u) => u.id === id)).filter((u): u is Unit => !!u);
  }
  /** Something floating over the map closes on a tap on the map instead of giving an order. */
  private closeFloating(): boolean {
    if (this.logOpen) { this.toggleLog(false); return true; }
    if (this.econOpen) { this.econOpen = false; this.refresh(); return true; }
    if ($('#speed', this.root).classList.contains('open')) { $('#speed', this.root).classList.remove('open'); return true; }
    if (this.moreOpen) { this.moreOpen = false; this.refresh(); return true; }
    if (this.revealing) { this.renderer.stopGlide(true); return true; }
    return false;
  }
  private onTap(x: number, y: number, shift: boolean) {
    audio.unlock();
    if (this.closeFloating()) return;
    // playing on the map folds the lesson card and clears the advisor's remark
    if (this.tutStep >= 0 && !this.tutMini && performance.now() - this.tutShownAt > 3000) this.tutMini = true;
    $('#adv-bubble', this.root).className = '';
    const hit = this.renderer.pick(x, y);
    const v = this.sess.view();
    if (this.mode === 'tail') {
      if (hit.k === 'unit' && !this.mine(hit.u)) { this.cmd({ c: 'tail', units: [...this.sel], target: hit.u.id }); this.toast(`Tailing ${hit.u.name}. They hold fire and keep their distance.`); this.setMode('none'); }
      else this.toast('Tap the rival to shadow.');
      return;
    }
    if (this.mode === 'guard') {
      const t = hit.k === 'building' ? hit.b.door : hit.k === 'unit' ? hit.u : hit.k === 'vehicle' ? hit.v : hit.k === 'drop' ? hit.d : hit;
      this.setMode('none');
      void this.orderPeople((units) => ({ c: 'guard', units, x: t.x, y: t.y }));
      return;
    }
    if (this.mode === 'drive') {
      if (hit.k === 'building' && this.isLocked(hit.b)) { this.toast('That part of the city is not open yet.'); return; }
      const t = hit.k === 'building' ? hit.b.door : hit.k === 'unit' ? hit.u : hit.k === 'vehicle' ? hit.v : hit.k === 'drop' ? hit.d : hit;
      this.cmd({ c: 'drive', v: this.selVehicle, x: t.x, y: t.y });
      this.setMode('none');
      return;
    }
    if (this.mode === 'load' || this.mode === 'unload') {
      if (hit.k !== 'building') { this.toast(this.mode === 'load' ? 'Tap a distillery, a pier or a landing.' : 'Tap one of your speakeasies.'); return; }
      this.cmd({ c: 'cargo', v: this.selVehicle, b: hit.b.id, op: this.mode });
      this.setMode('none');
      return;
    }
    if (this.mode === 'patrol') {
      const t = hit.k === 'building' ? hit.b.door : hit.k === 'unit' ? hit.u : hit.k === 'vehicle' ? hit.v : hit.k === 'drop' ? hit.d : hit;
      this.patrolPts.push({ x: t.x, y: t.y });
      this.renderer.float(t.x, t.y, String(this.patrolPts.length), 0xd8b25a);
      this.setMode('patrol');
      if (this.patrolPts.length >= 6) this.startPatrol();
      return;
    }
    if (this.mode === 'kidnap') {
      if (hit.k === 'unit' && !this.mine(hit.u)) { this.cmd({ c: 'kidnap', units: [...this.sel], target: hit.u.id }); this.setMode('none'); }
      else this.toast('Tap a rival gangster to kidnap.');
      return;
    }
    if (this.mode === 'routeFrom' || this.mode === 'routeTo') {
      if (hit.k !== 'building') { this.toast('Tap a building.'); return; }
      if (this.mode === 'routeFrom') { this.routeFrom = hit.b.id; this.setMode('routeTo'); return; }
      this.cmd({ c: 'route', v: this.selVehicle, from: this.routeFrom, to: hit.b.id });
      this.setMode('none');
      return;
    }
    if (hit.k === 'unit') {
      const u = hit.u;
      if (this.mine(u)) {
        this.selVehicle = -1;
        this.selBuilding = -1;
        if (shift || this.multi) { if (this.sel.has(u.id)) this.sel.delete(u.id); else this.sel.add(u.id); }
        else if (this.sel.size === 1 && this.sel.has(u.id)) this.sel.clear();
        else { this.sel.clear(); this.sel.add(u.id); }
        this.showSelected();
      } else if (this.sel.size) {
        // several people under the finger: ask whom, rather than open fire on the wrong one
        const near = this.othersNear(x, y, u);
        if (near.length > 1) {
          void choose('Who do you mean?', near.slice(0, 4).map((n) => ({ key: String(n.id), label: `${n.name}${n.cop ? ' (police)' : ''}` }))).then((k) => {
            const t = k ? this.sess.view().units.find((n) => n.id === +k) : undefined;
            if (t) void this.orderPeople((units) => ({ c: 'attack', units, target: t.id }));
          });
          return;
        }
        void this.orderPeople((units) => ({ c: 'attack', units, target: u.id }));
        this.toast(u.cop ? 'Shooting at a cop? That will bring the whole precinct.' : `Go get ${u.name}!`);
      } else {
        const f = v.families[u.fam];
        this.toast(`${u.name} — ${u.cop ? 'Port Halloran Police' : f?.name ?? ''}${u.boss ? ` (${u.role})` : ''} · ${WEAPONS[u.weapon].name}`, false, { x: u.x, y: u.y });
      }
      this.refresh();
      return;
    }
    if (hit.k === 'drop') {
      const gun = WEAPONS[hit.d.weapon].name;
      const walkers = this.selectedUnits().filter((u) => u.loc !== 'car');
      if (walkers.length) {
        const err = this.cmd({ c: 'pickup', units: walkers.map((u) => u.id), drop: hit.d.id });
        if (!err) this.toast(`Fetching the ${gun}.`);
      } else this.toast(`A ${gun} lies in the street. Select one of your gangsters and tap it to pick it up.`, false, { x: hit.d.x, y: hit.d.y });
      return;
    }
    if (hit.k === 'vehicle') {
      const veh = hit.v;
      if (veh.fam === this.sess.fam) {
        const walkers = this.selectedUnits().filter((u) => u.loc !== 'car');
        if (walkers.length && this.selVehicle !== veh.id) { this.cmd({ c: 'board', units: walkers.map((u) => u.id), v: veh.id }); this.toast(`Getting in the ${veh.name}.`); }
        else { this.selVehicle = this.selVehicle === veh.id ? -1 : veh.id; this.sel.clear(); this.selBuilding = -1; }
      } else if (this.sel.size) {
        const occupant = veh.seats.map((id) => v.units.find((u) => u.id === id)).find(Boolean);
        if (occupant) this.cmd({ c: 'attack', units: [...this.sel], target: occupant.id });
      }
      this.refresh();
      return;
    }
    if (hit.k === 'building') {
      if (this.isLocked(hit.b)) { this.toast(`${DISTRICTS[hit.b.district!]?.name ?? 'That part of the city'} is not open yet.`); return; }
      this.selBuilding = this.selBuilding === hit.b.id ? -1 : hit.b.id;
      this.cardMore = false;
      this.refresh();
      return;
    }
    // ground: a tap with a building panel open only closes it
    if (this.selBuilding >= 0) { this.selBuilding = -1; this.refresh(); return; }
    if (this.selVehicle >= 0) { this.cmd({ c: 'drive', v: this.selVehicle, x: hit.x, y: hit.y }); return; }
    if (this.sel.size) { void this.orderPeople((units) => ({ c: 'move', units, x: hit.x, y: hit.y })); return; }
    this.refresh();
  }
  /** Rivals or police drawn within a finger's width of this tap, the one tapped first. */
  private othersNear(x: number, y: number, first: Unit): Unit[] {
    const v = this.sess.view();
    const vis = this.sess.vis();
    const seen = (u: Unit) => !vis || vis[Math.floor(u.y) * this.sess.map.w + Math.floor(u.x)] === 1;
    const out = [first];
    for (const u of v.units) {
      if (u.id === first.id || this.mine(u) || u.loc !== 'street' || !seen(u)) continue;
      const p = this.renderer.tileToScreen(u.x, u.y);
      if (Math.hypot(p.x - x, p.y - 20 - y) < 22) out.push(u);
    }
    return out;
  }
  private isLocked(b: Building) {
    const open = this.sess.view().open;
    return open !== undefined && open !== -1 && b.district !== undefined && b.district >= 0 && !((open >> b.district) & 1);
  }
  /** Right click / long press: do the obvious thing. */
  private onSecondary(x: number, y: number) {
    audio.unlock();
    if (this.closeFloating()) return;
    const hit = this.renderer.pick(x, y);
    if (hit.k === 'building' && this.sel.size && !this.isLocked(hit.b)) {
      const b = hit.b;
      const act: Act = b.owner === this.sess.fam ? 'enter' : b.type === 'precinct' || b.type === 'cityhall' || b.type === 'courthouse' ? 'bribe' : !b.owner && isOpen(this.sess.view().hour) && BTYPES[b.type].business ? 'extort' : 'takeover';
      this.cmd({ c: 'act', units: [...this.sel], b: b.id, act });
      return;
    }
    if (hit.k === 'ground') {
      if (this.selVehicle >= 0) this.cmd({ c: 'drive', v: this.selVehicle, x: hit.x, y: hit.y });
      else if (this.sel.size) this.cmd({ c: 'move', units: [...this.sel], x: hit.x, y: hit.y });
      return;
    }
    this.onTap(x, y, false);
  }
  private boxSelect(x0: number, y0: number, x1: number, y1: number) {
    const v = this.sess.view();
    const [ax, bx] = [Math.min(x0, x1), Math.max(x0, x1)], [ay, by] = [Math.min(y0, y1), Math.max(y0, y1)];
    this.sel.clear();
    for (const u of v.units) {
      if (!this.mine(u) || u.loc !== 'street') continue;
      const p = this.renderer.tileToScreen(u.x, u.y);
      if (p.x >= ax && p.x <= bx && p.y - 20 >= ay - 20 && p.y - 20 <= by) this.sel.add(u.id);
    }
    this.selVehicle = -1;
    this.setMode('none');
    this.refresh();
    this.showSelected();
  }
  private multi = false;
  private patrolPts: { x: number; y: number }[] = [];
  private lastCard = { id: -1, t: 0 };
  private holdTimer = 0;
  private holdSwallow = 0;
  private paperTab = 'news';

  /** Our people in the order of the portrait strip: the boss, lieutenants with their men, everyone else. */
  private crewOrder(v: ViewState): Unit[] {
    const crew = v.units.filter((u) => u.fam === this.sess.fam && !u.cop && !u.guard && u.loc !== 'dead' && u.loc !== 'held');
    const order: Unit[] = [];
    for (const u of crew.filter((x) => x.hero)) order.push(u);
    for (const u of crew.filter((x) => !x.hero && x.leader < 0)) order.push(u);
    const out: Unit[] = [];
    for (const u of order) { out.push(u); for (const m of crew.filter((x) => x.leader === u.id)) out.push(m); }
    for (const u of crew) if (!out.includes(u)) out.push(u);
    return out;
  }
  private port(u: Unit, v: ViewState) {
    return packPortrait(this.pack, u.hero && v.mode === 'campaign' ? 'nico' : u.tag || u.rosterId || 'x', u.name, true) ?? portrait(u, v.families[u.fam]?.color ?? '#3fbf8a');
  }
  /**
   * One status per person, the most pressing first: away (jail), in danger, badly hurt, busy or driving, guarding,
   * on the way, idle. Idle means free for an order. Text, not only colour, says which.
   */
  private pstat(u: Unit, v: ViewState): { k: string; t: string; why: string } {
    if (u.loc === 'jail') return { k: 'away', t: 'Jail', why: u.trial?.releaseDay ? `Sentenced, out on day ${u.trial.releaseDay}` : 'Arrested: bail, a lawyer or a fixer can help' };
    if ((u.target >= 0 && v.time - u.lastShot < 2) || v.time - u.lastHurt < 2) return { k: 'danger', t: 'Fight', why: 'In a fight right now' };
    if (u.hp / u.maxHp < 0.35) return { k: 'hurt', t: 'Hurt', why: `Badly hurt (${Math.round((100 * u.hp) / u.maxHp)}%): rest inside one of our buildings` };
    if (u.loc === 'car') {
      const c = v.vehicles.find((x) => x.id === u.car);
      const driver = c && c.seats[0] === u.id;
      return { k: 'busy', t: driver ? 'Drive' : 'Car', why: c ? `${driver ? 'Driving' : 'Riding in'} the ${c.name}${c.route ? ' on a supply route' : ''}` : 'In a car' };
    }
    if (u.task) return { k: 'busy', t: 'Busy', why: this.status(u, v).replace(/<[^>]+>/g, '') };
    const o = u.order;
    if (o.k === 'guard' || o.k === 'patrol') return { k: 'guard', t: o.k === 'guard' ? 'Guard' : 'Patrol', why: o.k === 'guard' ? 'Holding a spot' : 'Walking a patrol' };
    if (u.loc === 'inside') return { k: 'guard', t: 'Inside', why: `Inside ${v.buildings[u.bld]?.name ?? 'a building'}: holds it, heals up` };
    if (o.k === 'goto' || o.k === 'move' || o.k === 'board' || o.k === 'attack' || o.k === 'kidnap' || o.k === 'tail' || o.k === 'retreat') return { k: 'move', t: 'Going', why: this.status(u, v).replace(/<[^>]+>/g, '') };
    return { k: 'idle', t: 'Idle', why: 'Free for an order' };
  }
  /** The row of portraits along the bottom: tap selects, a quick second tap centres, hold opens the details, drag scrolls. */
  private strip(v: ViewState) {
    const crew = this.crewOrder(v);
    const html = crew.map((u) => {
      const hp = Math.max(0, u.hp / u.maxHp);
      const st = this.pstat(u, v);
      const hurt = v.time - u.lastHurt < 0.6;
      const men = crew.filter((x) => x.leader === u.id).length;
      return `<button class="pc ${this.sel.has(u.id) ? 'sel' : ''} ${u.leader >= 0 ? 'follower' : ''} ${st.k === 'danger' ? 'fight' : ''} ${hurt ? 'hurt' : ''} ${u.loc === 'jail' ? 'jailed' : ''} ${u.hero ? 'hero' : ''}" data-card="${u.id}" title="${esc(u.name)} · ${esc(st.why)}">
        <img src="${this.port(u, v)}" alt=""><span class="nm">${esc(u.name.split(' ')[0])}</span>
        <span class="hp"><i style="width:${hp * 100}%;background:${hp > 0.4 ? '#7be08f' : '#ff6b5a'}"></i></span>
        <span class="pst ${st.k}">${st.t}</span>${men ? `<span class="lt">👑${men}</span>` : ''}${u.sp ? '<span class="spdot"></span>' : ''}
      </button>`;
    }).join('');
    const cars = v.vehicles.filter((c) => c.fam === this.sess.fam && !c.dead).map((c) => {
      const st = c.route ? 'Route' : c.seats.length ? (c.path.length ? 'Drive' : 'Parked') : 'Empty';
      return `<button class="pc car ${this.selVehicle === c.id ? 'sel' : ''}" data-car="${c.id}" title="${esc(c.name)}${c.route ? ' · on a supply route' : ''}"><span class="carico">🚗</span><span class="nm">${esc(VEHICLES[c.model].name.split(' ')[0])}</span><span class="hp"><i style="width:${(100 * c.hp) / c.maxHp}%;background:#9ab"></i></span><span class="pst ${c.route || c.path.length ? 'busy' : 'idle'}">${st}</span></button>`;
    }).join('');
    setHtml($('#strip', this.root), html + cars);
  }
  /** After the player changed the selection: the first selected portrait scrolls into view (never on its own). */
  private showSelected() {
    requestAnimationFrame(() => {
      const st = $('#strip', this.root);
      const el2 = st.querySelector<HTMLElement>('.pc.sel');
      if (!el2) return;
      const a = el2.offsetLeft - st.scrollLeft, b = a + el2.offsetWidth;
      if (a < 0 || b > st.clientWidth) st.scrollTo({ left: Math.max(0, el2.offsetLeft - 20), behavior: 'smooth' });
    });
  }

  // ---------- a person's details: hold a portrait, or More → Details ----------
  private openDetails(id: number) {
    this.ov = '';
    this.detailsId = id;
    this.openOverlay('<div class="modal pdet"></div>');
    this.detailsPanel(this.sess.view());
  }
  private detailsId = -1;
  private place(x: number, y: number): string {
    const m = this.sess.map;
    if (!m.districts?.length) return '';
    const bx = Math.max(0, Math.min(m.bw - 1, Math.floor((x - 1) / PERIOD))), by = Math.max(0, Math.min(m.bh - 1, Math.floor((y - 1) / PERIOD)));
    return m.districts[m.blockDistrict[by * m.bw + bx]] ?? '';
  }
  private detailsPanel(v: ViewState) {
    const box = $('#overlay .pdet', this.root);
    if (!box) return;
    const u = v.units.find((x) => x.id === this.detailsId);
    const close = '<div class="row-btns"><button class="btn" data-a="close">Back to the city</button></div>';
    if (!u || u.loc === 'dead') { setHtml(box, `<p class="mute">${u ? `${esc(u.name)} is dead.` : 'That person is no longer with the family.'}</p>${close}`); return; }
    const fam = v.families[this.sess.fam];
    const st = this.pstat(u, v);
    const p = this.where(u, v);
    let where = '';
    if (u.loc === 'jail') where = 'In the city jail';
    else if (u.loc === 'inside') where = `Inside ${v.buildings[u.bld]?.name ?? ''}${this.place(p.x, p.y) ? ', ' + this.place(p.x, p.y) : ''}`;
    else if (u.loc === 'car') { const c = v.vehicles.find((x) => x.id === u.car); where = `In the ${c?.name ?? 'car'}, ${this.place(p.x, p.y)}`; }
    else where = `On the street, ${this.place(p.x, p.y)}`;
    // where to, only when the order names it
    let to = '';
    const o = u.order as { k: string; b?: number; x?: number; y?: number; act?: string };
    if (o.k === 'goto' && o.b !== undefined) to = `${v.buildings[o.b]?.name ?? ''}${o.act ? ` (${o.act})` : ''}`;
    else if ((o.k === 'move' || o.k === 'guard') && o.x !== undefined) to = `${o.k === 'guard' ? 'Guarding a spot in ' : ''}${this.place(o.x, o.y!)}`;
    if (u.loc === 'car') {
      const c = v.vehicles.find((x) => x.id === u.car);
      if (c?.route) to = `Supply route: ${v.buildings[c.route.from]?.name ?? '?'} → ${v.buildings[c.route.to]?.name ?? '?'}`;
    }
    let acts = `<button class="btn gold" data-a="sel" data-id="${u.id}">Select and show</button>`;
    if (u.loc === 'jail') {
      const fixer = v.units.some((x) => x.fam === fam.id && x.spec === 'fixer' && x.loc !== 'jail');
      const bail = Math.round(u.bail * (fixer ? 0.5 : 1));
      acts = `<button class="btn gold" data-a="bail" data-id="${u.id}" ${fam.money < bail ? 'disabled' : ''}>Bail ${money(bail)}</button>`;
      if (u.trial && !u.trial.lawyer && !u.trial.releaseDay) { const lc = 150 + u.level * 30; acts += `<button class="btn" data-a="lawyer" data-id="${u.id}" ${fam.money < lc ? 'disabled' : ''}>Hire a lawyer ${money(lc)}</button>`; }
    }
    const skill = u.sp > 0 ? `<p class="small">Skill points: ${u.sp} ${(['muscle', 'aim', 'charm', 'stealth'] as StatKey[]).map((k) => `<button class="mini" data-a="skill" data-id="${u.id}" data-stat="${k}">+${statIcons[k]}</button>`).join('')}</p>` : '';
    setHtml(box, `<div class="pd-head"><img class="rp" src="${this.port(u, v)}" alt=""><div><h2>${esc(u.name)}</h2><p class="mute">${esc(u.role)} · level ${u.level}${u.spec !== 'none' ? ' · ' + esc(SPEC_INFO[u.spec].name) : ''}</p></div></div>
      <table class="ledger pd">
        <tr><td>Now</td><td><b class="pst-t ${st.k}">${st.t}</b> ${esc(st.why)}</td></tr>
        <tr><td>Where</td><td>${esc(where)}</td></tr>
        ${to ? `<tr><td>Heading for</td><td>${esc(to)}</td></tr>` : ''}
        <tr><td>Health</td><td>${Math.round(u.hp)} / ${Math.round(u.maxHp)}</td></tr>
        <tr><td>Skills</td><td>${statStars(u.stats)}</td></tr>
        <tr><td>Gun</td><td>${WEAPONS[u.weapon].name}</td></tr>
        <tr><td>Wage</td><td>${u.wage ? money(u.wage) + ' a day' : 'Family: no wage'}</td></tr>
        <tr><td>Heat</td><td>${Math.round(u.heat)}${u.heat >= 50 ? ' · the police hunt him' : ''}</td></tr>
      </table>${skill}
      <div class="row-btns">${acts}<button class="btn" data-a="close">Back to the city</button></div>`);
  }

  // ---------- groups: up to three, saved with the campaign ----------
  private groupMembers(g: { ids: number[]; names: string[] }, v: ViewState) {
    return g.ids.map((id, i) => v.units.find((u) => u.id === id && u.name === g.names[i] && u.fam === this.sess.fam && u.loc !== 'dead')).filter((u): u is Unit => !!u);
  }
  /** "2 of 3 available · Lou is driving" */
  private groupLine(g: { ids: number[]; names: string[] }, v: ViewState): string {
    const ms = this.groupMembers(g, v);
    const free = ms.filter((u) => u.loc === 'street' || u.loc === 'inside');
    const away = ms.filter((u) => !free.includes(u)).map((u) => `${u.name.split(' ')[0]} is ${u.loc === 'jail' ? 'in jail' : u.loc === 'car' ? 'driving' : 'away'}`);
    const gone = g.ids.length - ms.length;
    return `${free.length} of ${g.ids.length} available${away.length ? ' · ' + away.join(', ') : ''}${gone ? ` · ${gone} gone` : ''}`;
  }
  private groupsMenu(v: ViewState, withSel: boolean): string {
    const rows = this.groups.map((g, i) => `<button class="mb" data-a="grpRecall" data-id="${i}">${esc(g.name)}<small>${esc(this.groupLine(g, v))}</small></button>
      <div class="mb-tools">${withSel ? `<button class="mini" data-a="grpUpdate" data-id="${i}">Replace with selected</button>` : ''}<button class="mini" data-a="grpRename" data-id="${i}">Rename</button><button class="mini red" data-a="grpDelete" data-id="${i}">Delete</button></div>`).join('');
    const save = withSel ? (this.groups.length < 3 ? '<button class="mb" data-a="grpSave">Save selected as a group…<small>Up to three groups, kept with this campaign</small></button>' : '<p class="mb-note">Three groups saved. Replace or delete one to save another.</p>') : '';
    return `<button class="mb ${this.multi ? 'on' : ''}" data-a="multi">Multi-select ${this.multi ? 'ON' : 'OFF'}<small>Each tap adds or removes one person</small></button>
      ${rows || (withSel ? '' : '<p class="mb-note">No groups yet. Select people, then More → Save selected as a group.</p>')}${save}`;
  }
  private recallGroup(i: number) {
    const v = this.sess.view();
    const g = this.groups[i];
    if (!g) return;
    const ms = this.groupMembers(g, v).filter((u) => u.loc === 'street' || u.loc === 'inside' || u.loc === 'car');
    this.sel.clear(); this.selVehicle = -1; this.selBuilding = -1;
    for (const u of ms) this.sel.add(u.id);
    this.moreOpen = false;
    this.toast(`${g.name}: ${this.groupLine(g, v)}.`);
    this.showSelected();
  }
  /** The UI state kept with the campaign save (groups now; the map layer and a paused plan later). */
  uiState(): { v: 1; groups: { name: string; ids: number[]; names: string[] }[]; layer?: string; plan?: unknown; ov?: string; bizFilter?: string; paperTab?: string; alerts?: { pause: Record<string, boolean> } } {
    return { v: 1, groups: this.groups.map((g) => ({ name: g.name, ids: [...g.ids], names: [...g.names] })), layer: this.mapLayer, plan: this.planSave(), ov: this.lastOv, bizFilter: this.bizFilter, paperTab: this.paperTab, alerts: { pause: this.alertPause } };
  }
  private loadUi(raw: unknown) {
    const u = raw as Partial<ReturnType<Game['uiState']>> | undefined;
    if (!u || u.v !== 1) return;
    if (Array.isArray(u.groups)) this.groups = u.groups.filter((g) => g && typeof g.name === 'string' && Array.isArray(g.ids) && Array.isArray(g.names)).slice(0, 3);
    if (typeof u.layer === 'string') this.mapLayer = u.layer;
    if (typeof u.ov === 'string' && ['crew', 'biz', 'garage', 'books', 'paper', 'goals'].includes(u.ov)) this.lastOv = u.ov as NonNullable<Game['ov']>;
    if (typeof u.bizFilter === 'string') this.bizFilter = u.bizFilter;
    if (typeof u.paperTab === 'string') this.paperTab = u.paperTab;
    if (u.alerts && typeof u.alerts.pause === 'object') this.alertPause = { critical: !!u.alerts.pause.critical, important: !!u.alerts.pause.important };
    this.planLoad(u.plan);
  }
  mapLayer = 'territory';

  /** Orders to people who drive a supply route: ask first, so a route is never cut by accident. */
  private async keepRoutes(ids: number[]): Promise<number[] | null> {
    const v = this.sess.view();
    const drivers = ids.map((id) => v.units.find((u) => u.id === id)).filter((u): u is Unit => !!u && u.loc === 'car' && !!v.vehicles.find((c) => c.id === u.car && c.route));
    if (!drivers.length) return ids;
    const names = drivers.map((u) => u.name.split(' ')[0]).join(' and ');
    const car = v.vehicles.find((c) => c.id === drivers[0].car)!;
    const others = ids.length - drivers.length;
    const k = await choose(`${names} ${drivers.length > 1 ? 'drive' : 'drives'} the ${car.name} on a supply route. This order would stop the deliveries.`, [
      { key: 'keep', label: others ? `Keep route (${others} go${others === 1 ? 'es' : ''})` : 'Keep route', gold: true },
      { key: 'reassign', label: 'Reassign' },
    ]);
    if (k === 'keep') return ids.filter((id) => !drivers.some((d) => d.id === id));
    if (k === 'reassign') return ids;
    return null;
  }
  /** Who of these can take an order now; the rest are named in one short line. */
  private able(ids: number[]): number[] {
    const v = this.sess.view();
    const us = ids.map((id) => v.units.find((u) => u.id === id)).filter((u): u is Unit => !!u);
    const out = us.filter((u) => u.loc === 'street' || u.loc === 'inside' || u.loc === 'car');
    const left = us.filter((u) => !out.includes(u));
    if (left.length) this.toast(`${left.map((u) => u.name.split(' ')[0]).join(', ')} ${left.length > 1 ? 'stay' : 'stays'} behind: ${left.map((u) => (u.loc === 'jail' ? 'in jail' : 'not free')).join(', ')}.`);
    return out.map((u) => u.id);
  }
  /** Every order to people goes through here: route drivers are asked about, the unavailable are named. */
  private async orderPeople(make: (ids: number[]) => Command) {
    const ids = await this.keepRoutes(this.able([...this.sel]));
    if (!ids || !ids.length) return;
    this.cmd(make(ids));
  }

  private startPatrol() {
    if (this.patrolPts.length < 2) { this.toast('Tap at least two spots for a patrol.'); return; }
    const pts = this.patrolPts;
    this.patrolPts = [];
    void this.orderPeople((units) => ({ c: 'patrol', units, pts }));
    this.setMode('none');
  }
  private setMode(m: Mode) {
    if (m !== 'patrol') this.patrolPts = m === 'none' ? [] : this.patrolPts;
    this.mode = m;
    this.moreOpen = false;
    const hint = $('#modehint', this.root);
    if (m === 'patrol' || m === 'guard' || m === 'tail') {
      const t = m === 'patrol' ? `Patrol: tap ${this.patrolPts.length ? 'the next spot' : 'the spots to walk between'} (${this.patrolPts.length}/6). ` : m === 'guard' ? 'Guard: tap the spot or building to hold. ' : 'Tail: tap the rival to shadow. ';
      hint.innerHTML = `${esc(t)}${m === 'patrol' && this.patrolPts.length >= 2 ? '<button data-mode-go>Start patrol</button>' : ''}<button data-mode-cancel>Cancel</button>`;
      hint.style.display = 'block';
      return;
    }
    const text = m === 'drive' ? 'Drive: tap the street or a building to drive there.' : m === 'load' ? 'Load: tap a distillery, a pier or a landing.' : m === 'unload' ? 'Deliver: tap one of your speakeasies.' : m === 'kidnap' ? 'Kidnap: tap the rival to grab. One of our cars must be close by.' : m === 'routeFrom' ? 'Supply route: tap where to LOAD (your distillery, or a smugglers\' pier at night).' : m === 'routeTo' ? 'Supply route: now tap the speakeasy to deliver to.' : m === 'box' ? 'Drag a box around the people you want.' : '';
    hint.innerHTML = text ? `${esc(text)} <button data-mode-cancel>Cancel</button>` : '';
    hint.style.display = text ? 'block' : 'none';
  }

  private onKey = (e: KeyboardEvent) => {
    if ((e.target as HTMLElement).tagName === 'INPUT') return;
    const ovOpen = !!$('#overlay', this.root).innerHTML;
    if (e.code === 'Space') { e.preventDefault(); this.togglePause(); }
    else if (e.key === '1' || e.key === '2' || e.key === '3') this.setSpeed(+e.key);
    else if (e.key === 'n' || e.key === 'N') this.sess.skip();
    else if (e.key === 'a' || e.key === 'A') this.selectAll();
    else if (e.key === 'h' || e.key === 'H') this.findHero();
    else if (e.key === 'm' || e.key === 'M') { if (this.bigMap) this.closeOverlay(); else this.openCityMap(); }
    else if (e.key === 'Tab') { e.preventDefault(); if (this.ov) this.closeOverlay(); else this.openOverview(this.lastOv); }
    else if (e.key === 'Escape' && ovOpen) this.closeOverlay();
    else if (e.key === 'Escape' && this.logOpen) this.toggleLog(false);
    else if (e.key === 'Escape') { if (this.mode !== 'none') this.setMode('none'); else if (this.sel.size || this.selBuilding >= 0 || this.selVehicle >= 0) { this.sel.clear(); this.selBuilding = -1; this.selVehicle = -1; } else this.menu(); this.refresh(); }
    const step = 60;
    if (e.key === 'ArrowLeft') this.renderer.panBy(step, 0);
    if (e.key === 'ArrowRight') this.renderer.panBy(-step, 0);
    if (e.key === 'ArrowUp') this.renderer.panBy(0, step);
    if (e.key === 'ArrowDown') this.renderer.panBy(0, -step);
    if (e.key === '+' || e.key === '=') this.zoomStep(1);
    if (e.key === '-') this.zoomStep(-1);
  };
  /** The +/− buttons step between the three zoom levels (pinch and the wheel zoom freely). */
  private zoomStep(dir: number) {
    const Z = this.renderer.zoomLevels();
    const steps = [Z.overview, Z.normal, Z.near];
    const z = this.renderer.zoom;
    const next = dir > 0 ? steps.find((s) => s > z * 1.04) ?? Z.near : [...steps].reverse().find((s) => s < z / 1.04) ?? Z.overview;
    this.renderer.zoomAt(next / z, this.app.screen.width / 2, this.app.screen.height / 2);
    const name = next === Z.overview ? 'Empire' : next === Z.normal ? 'Tactical' : 'Street';
    const zl = $('#zl', this.root);
    zl.textContent = name; zl.classList.add('show');
    clearTimeout(this.zlTimer); this.zlTimer = window.setTimeout(() => zl.classList.remove('show'), 1400);
  }
  private zlTimer = 0;
  private togglePause() {
    if (this.sess.paused) this.runPlan();
    this.sess.togglePause();
    this.userPause = this.sess.paused && !this.sess.isNet;
    this.pausedWhy = ''; this.refresh();
  }
  private setSpeed(n: number) { this.runPlan(); this.sess.setSpeed(n); this.userPause = false; this.pausedWhy = ''; this.refresh(); }

  // ---------- the tactical pause: orders given while the player has paused wait in a plan ----------
  /** The player pressed pause (an open panel, the district reveal or a turned phone do not count). */
  private userPause = false;
  private plan: { c: Command; label: string; cost: number }[] = [];
  private static PLANNABLE = new Set<Command['c']>(['move', 'attack', 'kidnap', 'act', 'guard', 'patrol', 'tail', 'pickup', 'drive', 'cargo', 'route', 'stopRoute', 'board', 'buyCar']);
  private planning() { return this.userPause && this.sess.paused && !this.sess.isNet; }
  private planCost(c: Command, v: ViewState): number {
    const fam = v.families[this.sess.fam];
    if (c.c === 'act') {
      const b = v.buildings.find((x) => x.id === c.b);
      if (!b) return 0;
      if (c.act === 'buy') return Math.round(b.price * (b.burned ? 1.2 : 1) * (fam.payroll.hall > 0 ? 0.7 : 1));
      if (c.act === 'donate') return 250;
      if (c.act === 'bribe') return (OFFICIALS as Record<string, { cost: number }>)[b.type]?.cost ?? 0;
    }
    if (c.c === 'buyCar') return Math.round(VEHICLES[c.model].price * (v.buildings.find((x) => x.id === c.b)?.owner === this.sess.fam ? 0.75 : 1));
    return 0;
  }
  private planLabel(c: Command, v: ViewState): string {
    const who = 'units' in c ? c.units.map((id) => v.units.find((u) => u.id === id)?.name.split(' ')[0]).filter(Boolean) : [];
    const names = who.length > 2 ? `${who[0]} +${who.length - 1}` : who.join(' & ');
    const car = 'v' in c ? v.vehicles.find((x) => x.id === c.v) : undefined;
    const carName = car ? VEHICLES[car.model].name : 'Car';
    const bn = (id: number) => v.buildings.find((x) => x.id === id)?.name ?? 'a building';
    switch (c.c) {
      case 'move': return `${names}: go to ${this.placeName(c.x, c.y, v)}`;
      case 'act': return `${names}: ${c.act === 'enter' ? 'go inside' : c.act} · ${bn(c.b)}`;
      case 'attack': return `${names}: attack ${v.units.find((u) => u.id === c.target)?.name ?? 'target'}`;
      case 'guard': return `${names}: guard ${this.placeName(c.x, c.y, v)}`;
      case 'patrol': return `${names}: patrol ${c.pts.length} points`;
      case 'drive': return `${carName}: drive to ${this.placeName(c.x, c.y, v)}`;
      case 'cargo': return `${carName}: ${c.op} at ${bn(c.b)}`;
      case 'route': return `${carName}: route ${bn(c.from)} → ${bn(c.to)}`;
      case 'stopRoute': return `${carName}: stop route`;
      case 'buyCar': return `Buy a ${VEHICLES[c.model].name}`;
      default: return `${names || carName}: ${c.c}`;
    }
  }
  private placeName(x: number, y: number, v: ViewState): string {
    let best: { n: string; d: number } | null = null;
    for (const b of v.buildings) { const d = Math.hypot(b.door.x - x, b.door.y - y); if (d < 4 && (!best || d < best.d)) best = { n: b.name, d }; }
    return best ? best.n : 'the street';
  }
  private addPlan(c: Command): string | null {
    const v = this.sess.view();
    const cost = this.planCost(c, v);
    const cash = v.families[this.sess.fam].money;
    const planned = this.plan.reduce((a, p) => a + p.cost, 0);
    if (cost > 0 && planned + cost > cash) {
      const msg = `Not enough cash for the plan: ${money(planned + cost)} planned, ${money(cash)} in hand.`;
      this.toast(msg, false, undefined, false);
      return msg;
    }
    // a newer order for the same person or car replaces the older one
    if ('units' in c) {
      const ids = new Set(c.units);
      this.plan = this.plan.flatMap((p) => {
        if (!('units' in p.c)) return [p];
        const left = p.c.units.filter((id) => !ids.has(id));
        if (left.length === p.c.units.length) return [p];
        if (!left.length) return [];
        const nc = { ...p.c, units: left } as Command;
        return [{ c: nc, label: this.planLabel(nc, v), cost: p.cost }];
      });
    } else if ('v' in c) this.plan = this.plan.filter((p) => !('v' in p.c) || p.c.v !== c.v);
    this.plan.push({ c, label: this.planLabel(c, v), cost });
    audio.click();
    this.refresh();
    return null;
  }
  /** Play: each planned order is checked and sent once, in order. */
  private runPlan() {
    if (!this.plan.length) return;
    const list = this.plan; this.plan = [];
    const fails: string[] = [];
    for (const p of list) { const err = this.sess.command(p.c); if (err) fails.push(`${p.label}: ${err}`); }
    if (fails.length) this.toast(`${list.length - fails.length} of ${list.length} orders went out. ${fails.join(' · ')}`, false, undefined, false);
    else this.toast(`${list.length} planned order${list.length > 1 ? 's' : ''} went out.`);
    this.ordersGiven += list.length;
    audio.click();
  }
  private planPanel(v: ViewState) {
    const box = $('#plan', this.root);
    if (!this.planning()) { if (box.innerHTML) box.innerHTML = ''; return; }
    const cash = v.families[this.sess.fam].money;
    const total = this.plan.reduce((a, p) => a + p.cost, 0);
    const rows = this.plan.map((p, i) => `<li><span>${i + 1}. ${esc(p.label)}${p.cost ? ` <b>${money(p.cost)}</b>` : ''}</span><button class="mini" data-pa="rm" data-i="${i}" aria-label="Remove">×</button></li>`).join('');
    setHtml(box, this.plan.length
      ? `<ol>${rows}</ol><p class="pl-sum">${this.plan.length} planned${total ? ` · ${money(total)} of ${money(cash)}` : ''}</p><div class="pl-btns"><button class="mini" data-pa="undo">Undo</button><button class="mini" data-pa="clear">Clear</button></div>`
      : `<p class="pl-sum">Give orders now: they wait here and go out together when you press play.</p>`);
    // markers and lines on the map
    const marks: { x0: number; y0: number; x1: number; y1: number; n: number }[] = [];
    this.plan.forEach((p, i) => {
      const c = p.c;
      const from = 'units' in c ? v.units.find((u) => u.id === c.units[0]) : 'v' in c ? v.vehicles.find((x) => x.id === c.v) : undefined;
      let to: { x: number; y: number } | undefined;
      if ('x' in c) to = { x: c.x, y: c.y };
      else if (c.c === 'act' || c.c === 'cargo') to = v.buildings.find((b) => b.id === c.b)?.door;
      else if (c.c === 'route') to = v.buildings.find((b) => b.id === c.to)?.door;
      else if (c.c === 'patrol') to = c.pts[0];
      else if (c.c === 'attack' || c.c === 'tail' || c.c === 'kidnap') to = v.units.find((u) => u.id === c.target);
      if (from && to) marks.push({ x0: from.x, y0: from.y, x1: to.x, y1: to.y, n: i + 1 });
    });
    this.renderer.planMarks = marks;
  }
  protected planSave(): unknown {
    if (!this.plan.length || !this.planning()) return undefined;
    const v = this.sess.view();
    return { chapter: v.chapter, tick: v.tick, speed: this.sess.speed, list: this.plan.map((p) => ({ c: p.c, label: p.label, cost: p.cost })) };
  }
  private pendingPlan: { chapter: string; tick: number; speed?: number; list: { c: Command; label: string; cost: number }[] } | null = null;
  protected planLoad(p: unknown) {
    const x = p as Game['pendingPlan'];
    this.pendingPlan = x && Array.isArray(x.list) && typeof x.tick === 'number' ? x : null;
  }
  /** A saved plan comes back only into the same moment of the same chapter; the game waits, paused. */
  private restorePlan() {
    const x = this.pendingPlan; this.pendingPlan = null;
    if (!x || this.sess.isNet) return;
    const v = this.sess.view();
    if (x.chapter !== v.chapter || x.tick !== v.tick || v.camp?.phase !== 'mission') return;
    this.plan = x.list.slice(0, 30);
    if (x.speed && x.speed !== this.sess.speed) this.sess.setSpeed(x.speed);
    if (!this.sess.paused) this.sess.togglePause();
    this.userPause = true;
    this.pausedWhy = '';
  }
  private selectAll() {
    this.sel.clear();
    for (const u of this.sess.view().units) if (this.mine(u) && (u.loc === 'street' || u.loc === 'inside')) this.sel.add(u.id);
    this.selVehicle = -1;
    this.refresh();
    this.showSelected();
  }
  private where(u: Unit, v: ViewState) {
    return u.loc === 'car' ? v.vehicles.find((x) => x.id === u.car) ?? u : u.loc === 'inside' ? v.buildings[u.bld]?.door ?? u : u;
  }
  private findHero() {
    const v = this.sess.view();
    const h = v.units.find((u) => this.mine(u) && u.hero);
    if (h) { const p = this.where(h, v); this.renderer.centerOnTile(p.x, p.y); }
  }

  // ---------- UI wiring ----------
  private bindUi() {
    const r = this.root;
    const speed = (e: Event) => {
      audio.unlock();
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-sp]');
      if (!b) return;
      const sp = b.dataset.sp!;
      const box = $('#speed', r);
      // narrow screens: the speeds hide behind the active one; a tap on it opens the others
      if (getComputedStyle(box).getPropertyValue('--fold').trim() === '1' && b.closest('#speed') && sp !== '0') {
        if (!box.classList.contains('open') && b.classList.contains('on')) { box.classList.add('open'); return; }
        box.classList.remove('open');
      }
      if (sp === 'resume') { if (this.sess.paused) this.togglePause(); return; }
      if (sp === 'skip') { this.runPlan(); this.userPause = false; this.sess.skip(); this.refresh(); }
      else if (sp === '0') this.togglePause();
      else this.setSpeed(+sp);
    };
    $('#speed', r).onclick = speed;
    $('#paused', r).onclick = (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-pa]');
      if (!b) return speed(e);
      if (b.dataset.pa === 'undo') this.plan.pop();
      else if (b.dataset.pa === 'clear') this.plan = [];
      else if (b.dataset.pa === 'rm') this.plan.splice(+b.dataset.i!, 1);
      this.refresh();
    };
    $('#h-menu', r).onclick = () => this.menu();
    $('#h-econ', r).onclick = () => { audio.unlock(); this.econOpen = !this.econOpen; this.refresh(); };
    $('#econ', r).onclick = (e) => { if ((e.target as HTMLElement).closest('[data-a="ovtab"]')) { this.econOpen = false; this.openOverview('biz'); } };
    $('#h-over', r).onclick = () => { audio.unlock(); this.openOverview(this.ov || this.lastOv); };
    $('#mm', r).onclick = (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('button');
      if (!b) return;
      audio.unlock();
      if (b.dataset.z) this.zoomStep(b.dataset.z === 'in' ? 1 : -1);
      if (b.dataset.mm === 'city') this.openCityMap();
      if (b.dataset.mm === 'fold') { this.mmOpen = !this.mmOpen; this.minimap.update(0, true); this.refresh(); }
    };
    $('#modehint', r).onclick = (e) => {
      if ((e.target as HTMLElement).closest('[data-mode-cancel]')) this.setMode('none');
      if ((e.target as HTMLElement).closest('[data-mode-go]')) this.startPatrol();
    };
    $('#strip', r).addEventListener('scroll', () => {
      const st = $('#strip', r);
      st.classList.toggle('more-r', st.scrollLeft + st.clientWidth < st.scrollWidth - 2);
      st.classList.toggle('more-l', st.scrollLeft > 2);
      this.stripArrow();
    }, { passive: true });
    $('#strip-more', r).addEventListener('click', () => { const st = $('#strip', r); st.scrollBy({ left: st.clientWidth * 0.8, behavior: 'smooth' }); });
    // hold a portrait: the details, once; a drag that starts there scrolls the row and does nothing else
    let hold: { id: number; x: number; y: number; t: number } | null = null;
    $('#strip', r).addEventListener('pointerdown', (e) => {
      const c = (e.target as HTMLElement).closest<HTMLElement>('[data-card]');
      clearTimeout(this.holdTimer);
      if (!c || !e.isPrimary) { hold = null; return; }
      hold = { id: +c.dataset.card!, x: e.clientX, y: e.clientY, t: performance.now() };
      this.holdTimer = window.setTimeout(() => { if (!hold) return; const id = hold.id; hold = null; this.holdSwallow = performance.now() + 700; navigator.vibrate?.(12); this.openDetails(id); }, Game.HOLD_MS);
    });
    const cancelHold = (e: PointerEvent) => { if (hold && (e.type !== 'pointermove' || Math.hypot(e.clientX - hold.x, e.clientY - hold.y) > Game.TAP_SLOP)) { hold = null; clearTimeout(this.holdTimer); } };
    for (const t of ['pointermove', 'pointerup', 'pointercancel', 'pointerleave'] as const) $('#strip', r).addEventListener(t, cancelHold);
    $('#strip', r).addEventListener('scroll', () => { hold = null; clearTimeout(this.holdTimer); }, { passive: true });
    $('#strip', r).addEventListener('contextmenu', (e) => e.preventDefault());
    $('#strip', r).addEventListener('click', (e) => {
      const t = e.target as HTMLElement;
      const v = this.sess.view();
      const car = t.closest<HTMLElement>('[data-car]');
      if (car) {
        const id = +car.dataset.car!;
        const c = v.vehicles.find((x) => x.id === id);
        const now = performance.now();
        if (now < this.holdSwallow) return;
        if (this.lastCard.id === -100 - id && now - this.lastCard.t < Game.DOUBLE_MS && c) { this.renderer.centerOnTile(c.x, c.y); this.lastCard = { id: -1, t: 0 }; return; }
        this.lastCard = { id: -100 - id, t: now };
        this.selVehicle = id; this.sel.clear(); this.selBuilding = -1; this.moreOpen = false;
        this.refresh();
        return;
      }
      const c = t.closest<HTMLElement>('[data-card]');
      if (!c) return;
      audio.unlock();
      const id = +c.dataset.card!;
      const u = v.units.find((x) => x.id === id);
      if (!u) return;
      const now = performance.now();
      if (now < this.holdSwallow) return;
      if (this.lastCard.id === id && now - this.lastCard.t < Game.DOUBLE_MS) {
        const p = this.where(u, v);
        this.renderer.centerOnTile(p.x, p.y);
        this.lastCard = { id: -1, t: 0 };
        return;
      } else if ((e as MouseEvent).shiftKey || this.multi) { if (this.sel.has(id)) this.sel.delete(id); else this.sel.add(id); }
      else {
        this.sel.clear(); this.sel.add(id);
        // picking a lieutenant picks his men too
        for (const x of v.units) if (x.leader === id && x.fam === this.sess.fam) this.sel.add(x.id);
      }
      this.lastCard = { id, t: now };
      this.selVehicle = -1;
      this.refresh();
    });
    $('#adv-face', r).onclick = () => { audio.unlock(); this.toggleLog(); };
    $('#adv-tut', r).onclick = (e) => {
      if ((e.target as HTMLElement).closest('[data-tut="skip"]')) { store.setItem('bg-tutorial-done', '1'); $('#adv-tut', r).className = ''; this.glow(null); return; }
      // the lesson folds away while you play; tap it to read it again
      this.tutMini = !this.tutMini;
      this.refresh();
    };
    $('#adv-log', r).onclick = (e) => {
      const t = e.target as HTMLElement;
      if (t.closest('[data-adv="close"]')) { this.toggleLog(false); return; }
      const lf = t.closest<HTMLElement>('[data-adv-f]')?.dataset.advF;
      if (lf) { this.logFilter = lf as Game['logFilter']; this.renderLog(); return; }
      const pz = t.closest<HTMLElement>('[data-adv-p]')?.dataset.advP;
      if (pz) { this.alertPause[pz] = !this.alertPause[pz]; this.opts.onSave?.(); this.renderLog(); return; }
      const i = t.closest<HTMLElement>('[data-adv-i]')?.dataset.advI;
      const m = i !== undefined ? this.messages[+i] : undefined;
      if (m?.at) { this.renderer.centerOnTile(m.at.x, m.at.y); if (innerWidth <= 900) this.toggleLog(false); }
    };
    $('#goals', r).onclick = (e) => {
      const t = e.target as HTMLElement;
      if (t.closest('[data-g="fold"]')) {
        // during a lesson: first tap shows every goal, the next folds back to one
        if (this.oneGoal() && this.goalsOpen) this.goalsAll = !this.goalsAll; else this.goalsOpen = !this.goalsOpen;
        this.refresh(); return;
      }
      const id = t.closest<HTMLElement>('[data-goal]')?.dataset.goal;
      if (id) this.findGoal(id);
    };
    $('#arrows', r).onclick = (e) => {
      const a = (e.target as HTMLElement).closest<HTMLElement>('[data-x]');
      if (a) this.renderer.centerOnTile(+a.dataset.x!, +a.dataset.y!);
    };
    const delegate = (e: Event) => this.onUiAction(e);
    for (const id of ['#ctx', '#more', '#card', '#overlay']) $(id, r).addEventListener('click', delegate);
  }

  /** How many orders the player has given: after a few the reminder line goes away. */
  private ordersGiven = 0;
  /** the lesson card is folded to one line so it does not cover the map */
  private tutMini = false;
  private tutShownAt = 0;
  private onUiAction(e: Event) {
    audio.unlock();
    const t = (e.target as HTMLElement).closest<HTMLElement>('[data-a]');
    if (!t) return;
    e.stopPropagation();
    const a = t.dataset.a!;
    const id = Number(t.dataset.id ?? -1);
    const v = this.sess.view();
    const units = [...this.sel];
    switch (a) {
      case 'sel': {
        // a row in the overview: select, close the overview and look at them
        this.sel.clear(); this.sel.add(id); this.selVehicle = -1;
        const u = v.units.find((x) => x.id === id);
        this.closeOverlay();
        if (u) { const p = this.where(u, v); this.renderer.centerOnTile(p.x, p.y); }
        break;
      }
      case 'multi': this.multi = !this.multi; this.moreOpen = false; break;
      case 'single': { const first = [...this.sel][0]; this.sel.clear(); if (first !== undefined) this.sel.add(first); this.multi = false; this.moreOpen = false; break; }
      case 'stanceMenu': this.stanceOpen = !(this.moreOpen && this.stanceOpen); this.moreOpen = this.stanceOpen; break;
      case 'details': this.moreOpen = false; this.openDetails(id); return;
      case 'grpRecall': this.recallGroup(id); break;
      case 'grpSave': case 'grpUpdate': {
        const us = this.selectedUnits();
        if (!us.length) { this.toast('Select the people for the group first.'); return; }
        const put = (name: string) => {
          const g = { name, ids: us.map((u) => u.id), names: us.map((u) => u.name) };
          if (a === 'grpUpdate' && this.groups[id]) this.groups[id] = { ...g, name: this.groups[id].name }; else if (this.groups.length < 3) this.groups.push(g);
          this.moreOpen = false; this.opts.onSave?.(); this.refresh();
        };
        if (a === 'grpUpdate') put(this.groups[id]?.name ?? 'Group');
        else void promptText('A name for this group', `Crew ${this.groups.length + 1}`).then((n) => { if (n) put(n); });
        return;
      }
      case 'grpRename': void promptText('Rename the group', this.groups[id]?.name ?? '').then((n) => { if (n && this.groups[id]) { this.groups[id].name = n; this.opts.onSave?.(); this.refresh(); } }); return;
      case 'grpDelete': { const g = this.groups[id]; if (!g) return; void ask(`Delete the group "${g.name}"? The people stay in the family.`, 'Delete').then((ok) => { if (ok) { this.groups.splice(id, 1); this.opts.onSave?.(); this.refresh(); } }); return; }
      case 'mmPin': this.mmOpen = !this.mmOpen; this.minimap.update(0, true); this.closeOverlay(); return;
      case 'locateCar': {
        // Locate shows the car and keeps it in view while it drives; dragging the map lets go
        const c = v.vehicles.find((x) => x.id === this.selVehicle);
        if (c) { this.renderer.centerOnTile(c.x, c.y); this.follow = { id: c.id, cx: this.renderer.camX, cy: this.renderer.camY }; }
        this.moreOpen = false; break;
      }
      case 'driveMode': this.setMode(this.mode === 'drive' ? 'none' : 'drive'); break;
      case 'loadMode': this.setMode(this.mode === 'load' ? 'none' : 'load'); break;
      case 'unloadMode': this.setMode(this.mode === 'unload' ? 'none' : 'unload'); break;
      case 'boardNear': {
        const c = v.vehicles.find((x) => x.id === this.selVehicle);
        const free = c ? v.units.filter((u) => this.mine(u) && u.loc === 'street' && this.pstat(u, v).k === 'idle').sort((a2, b2) => Math.hypot(a2.x - c.x, a2.y - c.y) - Math.hypot(b2.x - c.x, b2.y - c.y))[0] : undefined;
        if (!c) return;
        if (!free) { this.toast('Nobody is free on the street. Select someone and tap the car.'); return; }
        this.cmd({ c: 'board', units: [free.id], v: c.id });
        this.toast(`${free.name.split(' ')[0]} is getting in the ${c.name}.`);
        this.moreOpen = false;
        return;
      }
      case 'selcar': { this.selVehicle = id; this.sel.clear(); this.closeOverlay(); const c = v.vehicles.find((x) => x.id === id); if (c) this.renderer.centerOnTile(c.x, c.y); break; }
      case 'all': this.selectAll(); this.moreOpen = false; return;
      case 'box': this.setMode(this.mode === 'box' ? 'none' : 'box'); break;
      case 'hero': this.findHero(); this.moreOpen = false; break;
      case 'none': this.sel.clear(); this.selVehicle = -1; this.moreOpen = false; break;
      case 'more': this.moreOpen = !this.moreOpen; break;
      case 'bail': this.cmd({ c: 'bail', unit: id }); return;
      case 'fire': void ask('Let this one go? They will leave the family for good.', 'Fire').then((ok) => { if (ok) this.cmd({ c: 'fire', unit: id }); }); return;
      case 'skill': this.cmd({ c: 'skill', unit: id, stat: t.dataset.stat as StatKey }); return;
      case 'hire': this.cmd({ c: 'hire', ad: t.dataset.ad! }); return;
      case 'stance': this.cmd({ c: 'stance', units, stance: t.dataset.v as Stance }); return;
      case 'retreat': { const on = t.dataset.v === '1'; this.cmd({ c: 'retreat', units, on }); return; }
      case 'kidnap': this.setMode('kidnap'); return;
      case 'patrol': this.patrolPts = []; this.setMode('patrol'); return;
      case 'guardHere': this.setMode('guard'); return;
      case 'tail': this.setMode('tail'); return;
      case 'squad': this.moreOpen = false; this.cmd({ c: 'lieutenant', units: [...this.sel], leader: id }); return;
      case 'unsquad': this.moreOpen = false; this.cmd({ c: 'lieutenant', units: [...this.sel], leader: -1 }); return;
      case 'lawyer': this.cmd({ c: 'lawyer', unit: id }); return;
      case 'rumor': this.cmd({ c: 'rumor', fam: t.dataset.v! }); return;
      case 'advance': this.cmd({ c: 'advance' }); return;
      case 'ptab': this.paperTab = t.dataset.v!; break;
      case 'hireTab': this.paperTab = 'ads'; this.ov = 'paper'; break;
      case 'ovtab': this.ov = t.dataset.v as typeof this.ov; break;
      case 'bizf': this.bizFilter = t.dataset.v!; break;
      case 'findb': { const b = v.buildings[id]; this.closeOverlay(); if (b) { this.renderer.centerOnTile(b.door.x, b.door.y); this.selBuilding = id; this.cardMore = false; } break; }
      case 'findgoal': this.closeOverlay(); this.findGoal(t.dataset.v!); break;
      case 'deal': this.closeOverlay(); this.openDeal(); return;
      case 'dealBuyer': this.cmd({ c: 'deal', customer: t.dataset.v as 'dock' | 'heron' }); return;
      case 'dealBar': this.cmd({ c: 'deal', pickup: id }); return;
      case 'mickGo': this.mickConfirm = true; break;
      case 'mickNo': this.mickConfirm = false; break;
      case 'mickYes': this.mickConfirm = false; if (!this.cmd({ c: 'letMickGo' })) this.closeOverlay(); return;
      case 'act': {
        const b = this.selBuilding, act = t.dataset.v as Act, arg = t.dataset.arg;
        if (!units.length) { this.cmd({ c: 'act', units, b, act, arg }); return; }
        void this.orderPeople((ids) => ({ c: 'act', units: ids, b, act, arg }));
        if (act !== 'arm') { this.selBuilding = -1; break; }
        return;
      }
      case 'manager': this.cmd({ c: 'manager', b: this.selBuilding, idx: id }); return;
      case 'fireManager': this.cmd({ c: 'fireManager', b: this.selBuilding }); return;
      case 'guard': this.cmd({ c: 'hireGuard', b: this.selBuilding }); return;
      case 'racket': this.cmd({ c: 'racket', b: this.selBuilding, kind: t.dataset.v as Racket }); return;
      case 'closeRacket': this.cmd({ c: 'closeRacket', b: this.selBuilding }); return;
      case 'buyCar': this.cmd({ c: 'buyCar', b: this.selBuilding, model: t.dataset.v as Vehicle['model'] }); return;
      case 'cargo': this.cmd({ c: 'cargo', v: this.selVehicle, b: this.selBuilding, op: t.dataset.v as 'load' | 'unload' }); return;
      case 'exit': this.cmd({ c: 'exit', v: this.selVehicle }); return;
      case 'driveBy': this.cmd({ c: 'driveBy', v: this.selVehicle, on: t.dataset.v === '1' }); return;
      case 'route': this.setMode('routeFrom'); return;
      case 'stopRoute': this.cmd({ c: 'stopRoute', v: this.selVehicle }); return;
      case 'hostage': this.cmd({ c: 'hostage', unit: id, what: t.dataset.v as 'interrogate' }); return;
      case 'closeCard': this.selBuilding = -1; break;
      case 'cardMore': this.cardMore = !this.cardMore; break;
      case 'mapLayer': {
        this.mapLayer = (t.dataset.v as MapLayer) ?? 'territory';
        if (this.bigMap) {
          this.bigMap.layer = this.mapLayer as MapLayer; this.bigMap.targets = this.missionSpots(); this.bigMap.update(0, true);
          $$('#overlay .cm-layers button', this.root).forEach((x) => x.classList.toggle('on', x.dataset.v === this.mapLayer));
          const lg = $('#overlay .cm-legend', this.root); if (lg) lg.textContent = MAP_LAYERS.find((l) => l.k === this.mapLayer)?.legend ?? '';
        }
        return;
      }
      case 'mapShow': {
        const p = this.pickAt; if (!p) return;
        const v = this.sess.view();
        if (p.key[0] === 'u') { const id = +p.key.slice(1); const u = v.units.find((q) => q.id === id); if (u && u.fam === this.sess.fam) { this.sel.clear(); this.sel.add(id); this.selVehicle = -1; this.showSelected(); } }
        else if (p.key[0] === 'v') { const id = +p.key.slice(1); if (v.vehicles.find((q) => q.id === id)?.fam === this.sess.fam) { this.selVehicle = id; this.sel.clear(); } }
        else if (p.key[0] === 'b') { this.selBuilding = +p.key.slice(1); this.cardMore = false; }
        this.renderer.centerOnTile(p.x, p.y);
        this.closeOverlay();
        return;
      }
      case 'calm': {
        this.renderer.ambient.calm = !this.renderer.ambient.calm;
        store.setItem('bg-calm', this.renderer.ambient.calm ? '1' : '0');
        this.menu();
        return;
      }
      case 'locateB': { const b = this.sess.view().buildings[this.selBuilding]; if (b) this.renderer.centerOnTile(b.door.x, b.door.y); return; }
      case 'walk': { const b = v.buildings[this.selBuilding]; if (b) void this.orderPeople((ids) => ({ c: 'move', units: ids, x: b.door.x, y: b.door.y })); this.selBuilding = -1; break; }
      case 'close': this.closeOverlay(); break;
      case 'backdrop': // only a tap outside the dialog closes it
        if (t !== e.target) return; this.closeOverlay(); return;
      case 'resume': this.closeOverlay(); return;
      case 'quit': $('#overlay', this.root).innerHTML = ''; this.opts.onQuit(); return;
      case 'help': this.help(); return;
      case 'save': { const msg = this.opts.onSave?.() ?? ''; const n = document.getElementById('saveNote'); if (n) n.textContent = msg; return; }
    }
    this.refresh();
  }

  // ---------- overlays: menu, overview, city map ----------
  /** Opens something over the map; a campaign waits while it is open. */
  private openOverlay(html: string) {
    const o = $('#overlay', this.root);
    if (!o.innerHTML && !this.sess.isNet && !this.sess.paused) { this.sess.togglePause(); this.ovPaused = true; }
    o.innerHTML = html;
  }
  private closeOverlay() {
    const o = $('#overlay', this.root);
    o.innerHTML = '';
    o.className = '';
    this.ov = '';
    this.dealOpen = false; this.mickConfirm = false; this.detailsId = -1;
    this.bigMap?.destroy(); this.bigMap = null;
    if (this.ovPaused && this.sess.paused && !this.rotPaused) this.sess.togglePause();
    this.ovPaused = false;
    this.refresh();
  }
  menu() {
    this.ov = '';
    this.openOverlay(`<div class="modal"><h2>Paused</h2>
      <p class="mute center">${esc(this.opts.title)} · ${esc(this.opts.subtitle)}</p>
      <label class="slider">Effects <input type="range" min="0" max="1" step="0.05" value="${audio.volume.sfx}" data-vol="sfx"></label>
      <label class="slider">Music <input type="range" min="0" max="1" step="0.05" value="${audio.volume.music}" data-vol="music"></label>
      <div class="row-btns"><button class="btn ${this.renderer.ambient.calm ? 'gold' : ''}" data-a="calm">City life: ${this.renderer.ambient.calm ? 'Calm' : 'Full'}</button></div>
      <div class="row-btns"><button class="btn gold" data-a="resume">Resume</button>${this.opts.onSave ? '<button class="btn" data-a="save">Save game</button>' : ''}<button class="btn" data-bd-screen>Full screen</button><button class="btn" data-a="help">How to play</button><button class="btn red" data-a="quit">${esc(this.opts.quitLabel)}</button></div>
      <p class="mute small center" id="saveNote">${this.opts.onSave ? 'The game also saves itself every half minute, every morning and when you leave.' : ''}</p></div>`);
    $$<HTMLInputElement>('input[data-vol]', $('#overlay', this.root)).forEach((i) => { i.oninput = () => { audio.volume[i.dataset.vol as 'sfx' | 'music'] = +i.value; audio.applyVolume(); }; });
  }
  help() {
    this.openOverlay(`<div class="modal wide"><h2>How to play</h2>${HELP_HTML}<div class="row-btns"><button class="btn gold" data-a="resume">Back to the game</button></div></div>`);
  }
  private openOverview(tab: NonNullable<typeof this.ov>) {
    this.ov = tab || this.lastOv || 'crew';
    this.openOverlay('<div class="ovw"></div>');
    $('#overlay', this.root).className = 'ov-open';
    this.overview(this.sess.view());
  }
  private openCityMap(at?: { x: number; y: number }) {
    this.ov = '';
    const W = Math.min(innerWidth - 24, (innerHeight - 140) * 2, 1100);
    const layer = (MAP_LAYERS.some((l) => l.k === this.mapLayer) ? this.mapLayer : 'territory') as MapLayer;
    this.openOverlay(`<div class="citymap"><div class="cm-head"><b>Port Halloran</b><span class="mute">Tap a place to see what is there</span><button class="mini" data-a="mmPin">${this.mmOpen ? 'Hide minimap' : 'Show minimap'}</button><button class="x" data-a="close" aria-label="Close">×</button></div>
      <div class="cm-layers">${MAP_LAYERS.map((l) => `<button class="${l.k === layer ? 'on' : ''}" data-a="mapLayer" data-v="${l.k}">${l.label}</button>`).join('')}</div>
      <p class="cm-legend">${esc(MAP_LAYERS.find((l) => l.k === layer)!.legend)}</p><div class="cm-host"><div class="cm-pick"></div></div></div>`);
    this.bigMap = new Minimap(this.sess.map, this.sess, this.renderer, $('.cm-host', this.root), { width: W, labels: true, onJump: () => this.closeOverlay(), onPick: (x, y) => this.mapPick(x, y) });
    this.bigMap.layer = layer;
    this.bigMap.mark = at ?? null;
    this.bigMap.targets = this.missionSpots();
    this.bigMap.update(0, true);
    if (at) this.mapPick(at.x, at.y);
  }
  private missionSpots() {
    const v = this.sess.view();
    return v.objectives.filter((o) => !o.done).map((o) => this.goalTarget(o, v)).filter((t): t is { x: number; y: number } => !!t);
  }
  /** A tap on the big map: what is there, and a way to go and look. */
  private mapPick(x: number, y: number) {
    const v = this.sess.view();
    const box = $('#overlay .cm-pick', this.root);
    if (!box || !this.bigMap) return;
    this.bigMap.mark = { x, y }; this.bigMap.update(0, true);
    const vis = this.sess.vis();
    const seen = (px: number, py: number) => !vis || vis[Math.floor(py) * this.sess.map.w + Math.floor(px)] === 1;
    const near = <T extends { x: number; y: number }>(list: T[]) => list.map((o) => ({ o, d: Math.hypot(o.x - x, o.y - y) })).filter((e) => e.d < 2.2).sort((a, c) => a.d - c.d)[0]?.o;
    const u = near(v.units.filter((q) => (q.loc === 'street' || q.loc === 'car') && (q.fam === this.sess.fam || seen(q.x, q.y))));
    const car = near(v.vehicles.filter((q) => !q.dead && (q.fam === this.sess.fam || seen(q.x, q.y))));
    const b = v.buildings.find((q) => x >= q.x && x < q.x + q.size && y >= q.y && y < q.y + q.size);
    const open = v.open ?? -1, d = this.sess.map.blockDistrict?.[Math.floor(y / PERIOD) * this.sess.map.bw + Math.floor(x / PERIOD)] ?? -1;
    const district = d >= 0 ? this.sess.map.districts[d] ?? DISTRICTS[d]?.name ?? '' : '';
    let head = '', sub = '', key = '';
    if (u) { head = u.name; sub = `${u.fam === this.sess.fam ? this.pstat(u, v).why : v.families[u.fam]?.name ?? (u.cop ? 'Police' : '')}`; key = `u${u.id}`; }
    else if (car) { head = VEHICLES[car.model].name; sub = car.fam === this.sess.fam ? `${car.cargo ?? 0} crates${car.route ? ' · on a route' : ''}` : v.families[car.fam]?.name ?? ''; key = `v${car.id}`; }
    else if (b) { head = b.name; sub = `${b.street}${b.owner ? ' · ' + (v.families[b.owner]?.name ?? '') : ''}${BTYPES[b.type]?.income && b.owner === this.sess.fam ? ` · ${money(buildingPerDay(b))}/day` : ''}`; key = `b${b.id}`; }
    else { head = district || 'The street'; sub = d >= 0 && open !== -1 && !((open >> d) & 1) ? 'Not open yet' : ''; key = 't'; }
    this.pickAt = { x, y, key };
    setHtml(box, `<div><b>${esc(head)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</div><button class="btn gold" data-a="mapShow">Show on map</button>`);
  }
  private pickAt: { x: number; y: number; key: string } | null = null;

  /** The overview: crew, businesses, the Herald and the goals, in one place. */
  private overview(v: ViewState) {
    const box = $('#overlay .ovw', this.root);
    if (!box) return;
    const tabs: [NonNullable<typeof this.ov>, string][] = [['crew', 'The Family'], ['biz', 'Businesses'], ['garage', 'Garage'], ['books', 'The Books'], ['paper', 'Intelligence'], ['goals', 'Goals']];
    if (this.ov) this.lastOv = this.ov;
    const fam = v.families[this.sess.fam];
    const ads = v.ads.filter((a) => a.fee <= fam.money).length;
    const body = this.ov === 'crew' ? this.crewPane(v) : this.ov === 'biz' ? this.bizPane(v) : this.ov === 'garage' ? this.garagePane(v) : this.ov === 'books' ? this.booksPane(v) : this.ov === 'paper' ? this.paperPane(v) : this.goalsPane(v);
    const fresh = box.dataset.tab !== this.ov;
    if (fresh) { const old = box.querySelector<HTMLElement>('.ov-body'); if (old && box.dataset.tab) this.ovScroll[box.dataset.tab] = old.scrollTop; }
    setHtml(box, `<div class="ov-head"><nav>${tabs.map(([k, l]) => `<button data-a="ovtab" data-v="${k}" class="${this.ov === k ? 'on' : ''}">${l}${k === 'paper' && ads ? `<span class="badge" style="display:inline-block">${ads}</span>` : ''}</button>`).join('')}</nav><button class="x" data-a="close" aria-label="Close">×</button></div><div class="ov-body">${body}</div>`);
    // each tab keeps its own scroll
    const ob = $('.ov-body', box);
    // a new page (or new figures, which rebuild the page) keeps where the player had scrolled to
    if (fresh) box.dataset.tab = this.ov;
    if (!ob.onscroll) { ob.scrollTop = this.ovScroll[this.ov] ?? 0; ob.onscroll = () => { this.ovScroll[this.ov] = ob.scrollTop; }; }
  }

  // ---------- refresh ----------
  private refresh(_force?: boolean) {
    if (!this.renderer) return;
    const v = this.sess.view();
    const fam = v.families[this.sess.fam];
    if (!fam) return;
    this.hud(v);
    this.goalPanel(v);
    this.ctxBar(v);
    this.strip(v);
    this.applyIcons();
    this.arrows(v);
    this.tutorial(v);
    this.card(v);
    if (this.ov) this.overview(v);
    if (this.dealOpen) this.dealPanel(v);
    if (this.detailsId >= 0) this.detailsPanel(v);
    const r = this.root;
    r.classList.toggle('mm-folded', !this.mmOpen);
    // panels above the bottom row stand on its measured height; the goals sit under the top clusters
    const strip = $('#strip', r);
    r.style.setProperty('--row-h', Math.max($('#bottom', r).offsetHeight, 48) + 'px');
    r.style.setProperty('--top-h', Math.max(($('#hud .hr', r) as HTMLElement).offsetHeight, 36) + 'px');
    r.style.setProperty('--goalw', '0px');
    this.renderer.insetT = ($('#hud .hr', r) as HTMLElement).offsetHeight + 8; this.renderer.insetB = $('#bottom', r).offsetHeight + 8;
    strip.classList.toggle('more-r', strip.scrollLeft + strip.clientWidth < strip.scrollWidth - 2);
    strip.classList.toggle('more-l', strip.scrollLeft > 2);
    this.stripArrow();
    r.classList.toggle('has-card', this.selBuilding >= 0);
    const affordable = v.ads.filter((a) => a.fee <= fam.money).length;
    const badge = $('#ov-badge', r);
    badge.textContent = affordable ? String(affordable) : '';
    badge.style.display = affordable ? 'inline-block' : 'none';
  }

  // ---------- arrows at the screen edge pointing at trouble outside the view ----------
  private arrows(v: ViewState) {
    const box = $('#arrows', this.root);
    const sw = this.app.screen.width, sh = this.app.screen.height;
    const vis = this.sess.vis();
    const seen = (x: number, y: number) => !vis || vis[Math.floor(y) * this.sess.map.w + Math.floor(x)] === 1;
    const sectors = new Map<number, { n: number; x: number; y: number; d: number; color: string; urgent: boolean; label: string }>();
    const add = (x: number, y: number, color: string, urgent: boolean, label: string) => {
      const p = this.renderer.tileToScreen(x, y);
      const m = 30;
      if (p.x > m && p.x < sw - m && p.y > m && p.y < sh - m) return;
      // ordinary rivals only nearby: the city is big
      const d = Math.hypot(p.x - sw / 2, p.y - sh / 2);
      if (!urgent && d > Math.max(sw, sh) * 1.6) return;
      const ang = Math.atan2(p.y - sh / 2, p.x - sw / 2);
      const key = Math.round((ang / (Math.PI * 2)) * 12) % 12 + (urgent ? 100 : 0);
      const cur = sectors.get(key);
      if (cur) { cur.n++; if (d < cur.d) { cur.x = x; cur.y = y; cur.d = d; } }
      else sectors.set(key, { n: 1, x, y, d, color, urgent, label });
    };
    for (const u of v.units) {
      if (u.fam === this.sess.fam || u.loc !== 'street' || u.cop) continue;
      if (!seen(u.x, u.y)) continue;
      const f = v.families[u.fam];
      add(u.x, u.y, f?.color ?? '#e0505f', false, f ? f.short : '');
    }
    for (const b of v.buildings) {
      if (b.owner !== this.sess.fam) continue;
      if (Object.entries(b.prog).some(([fid, val]) => fid !== this.sess.fam && val > 3)) add(b.door.x, b.door.y, '#ff3a2a', true, b.name);
    }
    const html: string[] = [];
    // keep arrows clear of the bars at the top and bottom
    const top = Math.max(64, this.renderer.insetT + 18), bottom = Math.max(84, this.renderer.insetB + 18);
    // and clear of an open building card or More menu: an arrow under them could not be tapped
    const vr = $('#view', this.root).getBoundingClientRect();
    const blocks = ['#card.show', '#more.show', '#adv-log.open'].map((q) => this.root.querySelector<HTMLElement>(q)).filter((e): e is HTMLElement => !!e).map((e) => { const q = e.getBoundingClientRect(); return { l: q.left - vr.left - 20, r: q.right - vr.left + 20, t: q.top - vr.top - 20, b: q.bottom - vr.top + 20 }; });
    for (const a of [...sectors.values()].slice(0, 10)) {
      const p = this.renderer.tileToScreen(a.x, a.y);
      const ang = Math.atan2(p.y - sh / 2, p.x - sw / 2);
      const mx = sw / 2 - 34, my = (sh - top - bottom) / 2 - 10;
      const t = Math.min(mx / Math.abs(Math.cos(ang) || 1e-6), my / Math.abs(Math.sin(ang) || 1e-6));
      let x = sw / 2 + Math.cos(ang) * t; const y = top + (sh - top - bottom) / 2 + Math.sin(ang) * t;
      for (const k of blocks) if (x > k.l && x < k.r && y > k.t && y < k.b) x = x > sw / 2 ? k.l : k.r;
      const title = a.urgent ? `${a.label} is under attack` : `${a.n} × ${a.label}`;
      html.push(`<button class="offarrow ${a.urgent ? 'urgent' : ''}" style="left:${x}px;top:${y}px;--c:${a.color}" data-x="${a.x.toFixed(2)}" data-y="${a.y.toFixed(2)}" title="${esc(title)}"><i style="transform:rotate(${ang}rad)"></i><b>${a.urgent ? '!' : a.n}</b></button>`);
    }
    setHtml(box, html.join(''));
  }

  // ---------- goals: the panel at the top left, and finding a goal on the map ----------
  /** One goal on the map at a time: during a lesson, and in a campaign started under the newer rules. */
  private oneGoal(): boolean { return this.lessonOn() || (this.sess.view().camp?.rules ?? 1) >= 2; }
  private goalState(o: Objective, v: ViewState) {
    const locked = !!o.after && !v.objectives.find((x) => x.id === o.after)?.done;
    return { locked, active: !o.done && !o.failed && !locked };
  }
  private goalPanel(v: ViewState) {
    const box = $('#goals', this.root);
    if (v.mode === 'turf') {
      const fams = v.order.map((id) => v.families[id]).filter((f) => f && !f.eliminated);
      setHtml(box, `<div class="g-head"><b>Turf War</b>${v.timeLimitDay ? `<span class="mute">until day ${v.timeLimitDay}</span>` : ''}</div>${fams.map((f) => `<div class="g-line"><span class="dot" style="background:${f.color}"></span>${esc(f.short)} · ${v.buildings.filter((b) => b.owner === f.id).length}</div>`).join('')}`);
      return;
    }
    const obs = v.objectives;
    const main = obs.filter((o) => !o.optional);
    const done = main.filter((o) => o.done).length;
    const active = obs.filter((o) => this.goalState(o, v).active);
    const compact = this.oneGoal() && !this.goalsAll;
    const show = compact ? [...active.filter((o) => !o.optional), ...active.filter((o) => o.optional)].slice(0, 1) : active.slice(0, 3);
    const more = compact && active.length > 1 ? `<span class="g-more">+${active.length - 1}</span>` : '';
    const head = `<button class="g-head" data-g="fold"><b>${esc(this.opts.title.replace(/^Chapter (\d+):/, 'Ch. $1 ·'))}</b><span class="g-count">${done}/${main.length}</span>${more}<span class="g-fold">${this.goalsOpen && !compact ? '▴' : '▾'}</span></button>`;
    const lines = this.goalsOpen ? show.map((o) => `<button class="g-line ${o.optional ? 'opt' : ''}" data-goal="${esc(o.id)}" title="${esc(o.text)}"><span class="g-txt">${esc(this.opts.names ? this.opts.names(o.short ?? o.text) : o.short ?? o.text)}</span>${o.progress ? `<span class="g-prog">${esc(o.progress)}</span>` : ''}<span class="g-find" aria-hidden="true">◎</span></button>`).join('') : '';
    // one goal on the map: a single line; ▾ unfolds the chapter and the other goals downwards
    if (compact) {
      const o = show[0];
      const unfold = `<span class="g-fold" data-g="fold" aria-label="All goals">${active.length > 1 ? `<span class="g-more">+${active.length - 1}</span>` : ''}▾</span>`;
      setHtml(box, o ? `<button class="g-line ${o.optional ? 'opt' : ''}" data-goal="${esc(o.id)}" title="${esc(o.text)}"><span class="g-txt">${esc(this.opts.names ? this.opts.names(o.short ?? o.text) : o.short ?? o.text)}</span>${o.progress ? `<span class="g-prog">${esc(o.progress)}</span>` : ''}${unfold}</button>` : head);
      box.classList.add('one'); box.classList.remove('folded');
      return;
    }
    box.classList.remove('one');
    setHtml(box, head + lines);
    box.classList.toggle('folded', !this.goalsOpen);
  }
  /** Where a goal can be seen on the map, if anywhere we know of. */
  private goalTarget(o: Objective, v: ViewState): { x: number; y: number; b?: number } | null {
    const P = this.sess.fam;
    const d = o.def;
    const vis = this.sess.vis();
    const seen = (x: number, y: number) => !vis || vis[Math.floor(y) * this.sess.map.w + Math.floor(x)] === 1;
    const bTag = (tag: string) => v.buildings.find((b) => b.tag === tag || !!b.groups?.includes(tag));
    const at = (b: Building | undefined) => (b ? { x: b.door.x, y: b.door.y, b: b.id } : null);
    const hq = v.buildings.find((b) => b.hqOf === P);
    switch (d.k) {
      case 'kill': case 'kidnap': case 'interrogate': {
        const u = v.units.find((x) => x.tag === d.tag && x.loc !== 'dead');
        if (u && d.k === 'interrogate' && u.loc === 'held') return at(hq);
        if (u && (u.loc === 'street' || u.loc === 'car') && seen(u.x, u.y)) return { x: u.x, y: u.y };
        if (u && u.loc === 'inside') return at(v.buildings[u.bld]);
        return at(bTag(d.tag)) ?? (d.k === 'interrogate' ? at(hq) : null);
      }
      case 'defend': case 'destroy': case 'capture': case 'crack': case 'free': return at(bTag(d.tag));
      case 'control': {
        const free = v.buildings.filter((b) => BTYPES[b.type].business && b.type !== 'hq' && b.owner !== P && !b.burned && (d.district === undefined || b.district === d.district));
        const from = hq?.door ?? { x: 0, y: 0 };
        free.sort((a, b) => Math.hypot(a.door.x - from.x, a.door.y - from.y) - Math.hypot(b.door.x - from.x, b.door.y - from.y));
        return at(free[0]);
      }
      case 'racket': return at(v.buildings.find((b) => b.owner === P && BTYPES[b.type].front && !b.racket) ?? v.buildings.find((b) => b.owner === P && b.racket === d.kind));
      case 'bar': return at(v.buildings.find((b) => b.owner === P && b.racket === 'speakeasy') ?? v.buildings.find((b) => b.owner === P && BTYPES[b.type].front && !b.racket));
      case 'contract': case 'service': { const d = v.camp?.deal; return at((d?.pickup !== undefined ? v.buildings[d.pickup] : undefined) ?? v.buildings.find((b) => b.owner === P && b.racket === 'speakeasy')); }
      case 'deliver': return at(v.buildings.find((b) => b.owner === P && b.racket === 'speakeasy') ?? v.buildings.find((b) => b.owner === P && b.racket === 'still'));
      case 'rob': return at(v.buildings.find((b) => b.type === 'bank' && !this.isLocked(b)));
      case 'car': {
        const g = v.buildings.filter((b) => b.type === 'garage' && !this.isLocked(b));
        const h = v.units.find((u) => u.hero && u.fam === P) ?? hq?.door ?? { x: 0, y: 0 };
        g.sort((a, b) => Math.hypot(a.door.x - h.x, a.door.y - h.y) - Math.hypot(b.door.x - h.x, b.door.y - h.y));
        return at(g[0]);
      }
      default: return at(hq);
    }
  }
  private findGoal(id: string) {
    const v = this.sess.view();
    const o = v.objectives.find((x) => x.id === id);
    if (!o) return;
    if (this.dealGoal(o, v)) { this.openDeal(); return; }
    const t = this.goalTarget(o, v);
    if (!t) { this.toast('Nobody knows where that is yet. Look around, or ask around in the Herald.'); return; }
    this.renderer.centerOnTile(t.x, t.y);
    if (t.b !== undefined) { this.selBuilding = t.b; this.cardMore = false; }
    this.renderer.float(t.x, t.y, '◎', 0xd8b25a);
    this.refresh();
  }

  // ---------- tutorial: Uncle Tommaso walks you through chapter 1 ----------
  private pack: Awaited<ReturnType<typeof loadArtPack>> | null = null;
  /** Puts imported icons on buttons (if there are any). */
  private applyIcons() {
    const p = this.pack;
    if (!p) return;
    const map: Record<string, string> = { retreat: 'flee', kidnap: 'kidnap', manager: 'manager', guard: 'guard', racket: 'racket', buyCar: 'car', cargo: 'cargo', driveBy: 'driveby', exit: 'exit', route: 'route', walk: 'walk', hire: 'hire', bail: 'bail', fireManager: 'fire', closeRacket: 'close', hostage: 'hostage', all: 'all', none: 'clear', multi: 'multi', box: 'box', hero: 'hero' };
    for (const b of $$<HTMLElement>('#ctx button:not([data-ic-done]), #more button:not([data-ic-done]), #card button:not([data-ic-done]), #speed button:not([data-ic-done]), #mm button:not([data-ic-done])', this.root)) {
      const d = b.dataset;
      if (b.classList.contains('x') || b.classList.contains('noic')) { d.icDone = '1'; continue; }
      const name = d.a === 'act' || d.a === 'stance' || d.a === 'hostage' ? d.v : d.a ? map[d.a] : d.sp === '0' ? 'pause' : d.sp === 'skip' ? 'skip' : d.z === 'in' ? 'zoom-in' : d.z === 'out' ? 'zoom-out' : undefined;
      d.icDone = '1';
      const url = name ? p.icon(name) : null;
      if (!url) continue;
      // the picture replaces the symbol the button had (❚❚, +, × …); words stay
      for (const n of [...b.childNodes]) {
        if (n.nodeType !== 3) continue;
        const t = (n.textContent ?? '').replace(/[\p{Extended_Pictographic}←-⇿⊕-⊠⌀-⏿■-◿✀-➿⬀-⯿️+−×]/gu, '');
        n.textContent = t.trim() ? t.replace(/^\s+/, ' ') : '';
      }
      b.insertAdjacentHTML('afterbegin', `<img class="ic" src="${url}" alt="">`);
      if (!b.textContent?.trim()) b.classList.add('ic-only');
    }
  }
  private autoT = 0;
  private lastSaveDay = 0;
  private tutStep = -1;
  private tutT = 0;

  /** A faint arrow at the right end of the portrait strip while people or cars are hidden past the edge. */
  private stripArrow() {
    const r = this.root, st = $('#strip', r), btn = $('#strip-more', r);
    const more = st.classList.contains('more-r') && st.offsetWidth > 0;
    btn.classList.toggle('show', more);
  }
  private lessonOn() { return this.tutStep >= 0 && !!$('#adv-tut', this.root).className; }
  private tutorial(v: ViewState) {
    const el2 = $('#adv-tut', this.root);
    if (v.chapter !== 'c1' || this.sess.isNet || store.getItem('bg-tutorial-done')) { this.cardTip = ''; if (el2.className) { el2.className = ''; this.glow(null); } return; }
    const P = this.sess.fam;
    const mine = v.units.filter((u) => u.fam === P);
    const hq = v.buildings.find((b) => b.hqOf === P);
    const owned = v.buildings.filter((b) => b.owner === P && b.type !== 'hq').length;
    const steps: { text: string; card?: string; glow?: string; done: () => boolean }[] = [
      { text: 'Nico, listen to your uncle. First, pick yourself: tap your portrait at the bottom of the screen, or the man in the pale hat outside the bakery.', glow: '#strip .pc.hero', done: () => mine.some((u) => u.hero && this.sel.has(u.id)) },
      { text: 'Good. Now tap one of the little shops next door, the ones with striped awnings, and press Extort. A polite visit; they will pay.', card: 'Press Extort: a polite visit, and they will pay.', done: () => mine.some((u) => (u.order.k === 'goto' && u.order.act === 'extort') || u.task?.k === 'extort') || owned > 0 },
      { text: 'Charm makes them pay faster. Bring the whole family: press All at the bottom right, then send them to other shops.', glow: '#ctx [data-a="all"]', done: () => this.sel.size >= 2 },
      { text: 'Waiting costs nothing but time. Press 2× or 3× up top to hurry the day along.', glow: '#speed', done: () => this.sess.speed >= 2 || this.sess.skipping },
      { text: 'Every shop pays by the hour while it is open. Take four of them; the goal at the top right counts them. Need more hands? Overview, then The Family, Help Wanted, has men looking for work.', glow: '#h-over', done: () => owned >= 4 || v.hour >= 18.5 },
      { text: 'Night is coming, and the Doyles with it. Select everyone, tap the Corrado Bakery and press "Go inside / guard".', card: 'Press "Go inside / guard" so they hold the bakery tonight.', glow: '#ctx [data-a="all"]', done: () => !!hq && mine.filter((u) => u.loc === 'inside' && u.bld === hq.id).length >= 2 },
      { text: 'Inside, they shoot from the windows and heal up. Keep Nico alive. Arrows at the edge show where trouble is, and you can tap me any time to read what I have heard. Good luck.', done: () => this.tutT > 12 },
    ];
    if (this.tutStep < 0) { this.tutStep = 0; this.tutShownAt = performance.now(); }
    const st = steps[this.tutStep];
    if (!st) return;
    if (this.tutStep === steps.length - 1) this.tutT += 0.2;
    if (st.done()) {
      this.tutStep++;
      this.tutT = 0;
      this.tutMini = false;
      this.tutShownAt = performance.now();
      if (this.tutStep >= steps.length) { store.setItem('bg-tutorial-done', '1'); el2.className = ''; this.cardTip = ''; this.glow(null); return; }
      audio.click();
    }
    const cur = steps[this.tutStep];
    // a building card is open: the lesson moves into the card and the bubble steps aside
    if (this.selBuilding >= 0) {
      this.cardTip = `Lesson ${this.tutStep + 1} of ${steps.length}: ${cur.card ?? cur.text}`;
      el2.className = 'show hidden-by-card';
      this.glow(cur.glow ?? null);
      return;
    }
    this.cardTip = '';
    el2.className = 'show' + (this.tutMini ? ' mini' : '');
    setHtml(el2, `<small>Lesson ${this.tutStep + 1} of ${steps.length}<span class="fold">${this.tutMini ? 'Tap to read ▾' : 'Hide ▴'}</span></small>${esc(this.opts.names ? this.opts.names(cur.text) : cur.text)}<button class="skip" data-tut="skip">Skip the lessons</button>`);
    this.glow(cur.glow ?? null);
    this.placeTut(el2, cur.glow);
  }
  /** The lesson card never covers what it points at: it takes the first free spot of a few. */
  private placeTut(card: HTMLElement, target?: string) {
    const view = $('#view', this.root).getBoundingClientRect();
    const tg = target ? $$(target, this.root).map((e) => e.getBoundingClientRect()).filter((r) => r.width) : [];
    // under the top bar, above the portraits at the bottom
    const hud = $('#hud', this.root).getBoundingClientRect();
    const goals = $('#goals', this.root).getBoundingClientRect();
    const below = Math.max(8, hud.bottom - view.top + 6);
    const spots = [
      { left: view.width - card.offsetWidth - 70, top: below },
      { left: 8, top: Math.max(below, goals.bottom - view.top + 8) },
      { left: (view.width - card.offsetWidth) / 2, top: 8 },
      { left: (view.width - card.offsetWidth) / 2, top: view.height / 2 - card.offsetHeight / 2 },
    ];
    const overlap = (s: { left: number; top: number }) => tg.some((r) => {
      const L = view.left + s.left, T = view.top + s.top, R = L + card.offsetWidth, B = T + card.offsetHeight;
      return L < r.right + 6 && R > r.left - 6 && T < r.bottom + 6 && B > r.top - 6;
    });
    const s = spots.find((x) => !overlap(x)) ?? spots[0];
    card.style.left = Math.max(6, s.left) + 'px';
    const bottom = $('#bottom', this.root).getBoundingClientRect();
    const floor = (bottom.height ? bottom.top - view.top : view.height) - card.offsetHeight - 6;
    card.style.top = Math.max(6, Math.min(s.top, floor)) + 'px';
  }
  private glowSel: string | null = null;
  private glow(sel: string | null) {
    if (this.glowSel) $$(this.glowSel, this.root).forEach((e) => e.classList.remove('tut-glow'));
    this.glowSel = sel;
    if (sel) $$(sel, this.root).forEach((e) => e.classList.add('tut-glow'));
  }

  // ---------- top bar ----------
  private hud(v: ViewState) {
    const r = this.root;
    const fam = v.families[this.sess.fam];
    const net = dailyBooks(v, fam.id).net;
    $('#h-cash', r).textContent = money(fam.money);
    const ib = $('#h-inc', r);
    ib.textContent = `${net >= 0 ? '+' : ''}${money(net)}/day`;
    ib.classList.toggle('neg', net < 0);
    const night = isNight(v.hour);
    $('#h-clock', r).textContent = clock(v.hour);
    // the district under the middle of the screen
    let place = '';
    if (this.sess.map.districts?.length) {
      const c = this.renderer.cameraState();
      const bx = Math.max(0, Math.min(this.sess.map.bw - 1, Math.floor((c.x - 1) / PERIOD))), by = Math.max(0, Math.min(this.sess.map.bh - 1, Math.floor((c.y - 1) / PERIOD)));
      const d = this.sess.map.blockDistrict[by * this.sess.map.bw + bx];
      place = this.sess.map.districts[d] ?? '';
    }
    setHtml($('#h-day', r), `Day ${v.day}${v.timeLimitDay ? '/' + v.timeLimitDay : ''} ${night ? '☾' : '☀'}${v.rain ? ' ☂' : ''}${place ? `<span class="hd-place"> · ${esc(place)}</span>` : ''}`);
    const mh = v.units.filter((u) => u.fam === fam.id && (u.loc === 'street' || u.loc === 'car')).reduce((a, u) => Math.max(a, u.heat), 0);
    const hb = $('#h-heat', r);
    ($('#h-heat i', r) as HTMLElement).style.width = mh + '%';
    hb.classList.toggle('hot', mh >= 50);
    hb.title = `Heat ${Math.round(mh)}: from 50 the police hunt that person`;
    this.econPanel(v, mh);
    if (performance.now() - this.alertT > 1000) { this.alertT = performance.now(); this.watchAlerts(v); }
    const sp = this.sess.paused ? '0' : this.sess.skipping ? 'skip' : String(this.sess.speed);
    $$('#speed button', r).forEach((b) => b.classList.toggle('on', b.dataset.sp === sp));
    ($('#speed .skip', r) as HTMLElement).title = night ? 'Skip to dawn (N)' : 'Skip to dusk (N)';
    const head = v.news[0];
    if (head && head.text !== this.lastNews) {
      if (head.big && this.lastNews) { audio.news(); this.toast(`The Herald: ${head.text}`, false, undefined, false); }
      this.lastNews = head.text;
    }
    // a big clear sign when the game is stopped (not while the reveal or an overlay is showing)
    const showPaused = this.sess.paused && !this.revealing && !$('#overlay', r).innerHTML && !this.rotPaused;
    r.classList.toggle('paused', this.sess.paused);
    $('#paused', r).classList.toggle('show', showPaused);
    this.root.classList.toggle('is-paused', showPaused);
    $('#paused-why', r).textContent = this.pausedWhy;
    r.classList.toggle('planning', this.planning());
    this.planPanel(v);
    if (!this.planning() && this.renderer.planMarks.length) this.renderer.planMarks = [];
    r.classList.toggle('night', nightFactor(v.hour) > 0.5);
  }

  /** Tap the money: the day's books, the name on the street and who is hottest, under the top-left cluster. */
  private econOpen = false;
  private econPanel(v: ViewState, heat: number) {
    const box = $('#econ', this.root);
    box.classList.toggle('show', this.econOpen);
    if (!this.econOpen) { if (box.innerHTML) box.innerHTML = ''; return; }
    const fam = v.families[this.sess.fam];
    const b = dailyBooks(v, fam.id);
    const lvl = repLevel(fam.rep);
    const hot = v.units.filter((u) => u.fam === fam.id && u.loc !== 'dead' && u.loc !== 'held' && !u.cop).sort((a, c) => c.heat - a.heat)[0];
    setHtml(box, `<div class="ec-row"><span>Cash in hand</span><b>${money(fam.money)}</b></div>
      <div class="ec-row"><span>${b.places} propert${b.places === 1 ? 'y' : 'ies'} · gross a day</span><b>${money(b.gross)}</b></div>
      <div class="ec-row"><span>Wages a day</span><b>−${money(b.wages)}</b></div>
      <div class="ec-row sum"><span>Net a day <small>(estimated)</small></span><b class="${b.net < 0 ? 'hot' : ''}">${b.net >= 0 ? '+' : ''}${money(b.net)}</b></div>
      <div class="ec-row"><span>Name on the street</span><b>${esc(lvl.name)} (${Math.round(fam.rep)})</b></div>
      <div class="ec-row"><span>Heat${hot && hot.heat >= 1 ? ` · ${esc(hot.name.split(' ')[0])}` : ''}</span><b class="${heat >= 50 ? 'hot' : ''}">${Math.round(heat)}${heat >= 50 ? ' · hunted' : ''}</b></div>
      <button class="mb" data-a="ovtab" data-v="biz">The books in Overview ▸</button>`);
  }

  private status(u: Unit, v: ViewState): string {
    if (u.loc === 'jail') return 'In jail';
    if (u.loc === 'held') return 'Hostage';
    if (u.loc === 'car') { const c = v.vehicles.find((x) => x.id === u.car); return c && c.path.length ? 'Driving' : 'In car'; }
    if (u.task && u.task.k === 'cards') return 'At the tables';
    if (u.target >= 0 && v.time - u.lastShot < 2) return '<span class="hot">Fighting</span>';
    if (u.task) return ({ extort: 'Extorting', takeover: 'Muscling in', crack: 'Cracking safe', torch: 'Pouring kerosene', spring: 'Talking to the desk' } as Record<string, string>)[u.task.k] ?? 'Working';
    if (u.loc === 'inside') return 'Inside ' + esc(v.buildings[u.bld]?.name ?? '');
    const o = u.order;
    if (o.k === 'retreat') return 'Falling back';
    if (o.k === 'attack') return 'Hunting';
    if (o.k === 'kidnap') return 'Grabbing';
    if (o.k === 'goto' || o.k === 'move' || o.k === 'board') return 'On the move';
    return 'Idle';
  }

  private crewPane(v: ViewState): string {
    const crew = v.units.filter((u) => u.fam === this.sess.fam && u.loc !== 'dead' && !u.cop && u.loc !== 'held');
    const fam = v.families[this.sess.fam];
    const rows = crew.map((u) => {
      const st = this.status(u, v);
      if (u.loc === 'jail') {
        const fixer = crew.some((x) => x.spec === 'fixer' && x.loc !== 'jail');
        const bail = Math.round(u.bail * (fixer ? 0.5 : 1));
        const t = u.trial;
        if (t && t.releaseDay) return `<div class="row jail"><img class="rp" src="${this.port(u, v)}" alt=""><div class="info"><b>${esc(u.name)}</b><span class="role">${esc(u.role)}</span><div class="stats">Sentenced · out on day ${t.releaseDay}. A fixer or a bribed judge can still get him out.</div></div></div>`;
        const lawyerCost = 150 + u.level * 30;
        const trialTxt = t ? `Trial day ${t.day}, 10:00 · ${Math.round(Math.max(0, t.risk - (t.lawyer ? 0.25 : 0)) * 100)}% guilty${t.lawyer ? ' · lawyer hired' : ''}` : '';
        return `<div class="row jail"><img class="rp" src="${this.port(u, v)}" alt=""><div class="info"><b>${esc(u.name)}</b><span class="role">${esc(u.role)}</span><div class="stats">Bail ${money(bail)}${fixer ? ' (fixer discount)' : ''}<br>${trialTxt}</div>${t && !t.lawyer ? `<button class="mini" data-a="lawyer" data-id="${u.id}" ${fam.money < lawyerCost ? 'disabled' : ''}>Hire a lawyer ${money(lawyerCost)}</button>` : ''}</div><button class="btn gold" data-a="bail" data-id="${u.id}" ${fam.money < bail ? 'disabled' : ''}>Bail</button></div>`;
      }
      const sel = this.sel.has(u.id);
      const spec = u.spec !== 'none' ? `<span class="spec">${SPEC_INFO[u.spec].name}</span>` : '';
      const skill = u.sp > 0 ? `<div class="sp">Skill points: ${u.sp} ${(['muscle', 'aim', 'charm', 'stealth'] as StatKey[]).map((k) => `<button class="mini" data-a="skill" data-id="${u.id}" data-stat="${k}">+${statIcons[k]}</button>`).join('')}</div>` : '';
      return `<div class="row ${sel ? 'sel' : ''}">
        <img class="rp" src="${this.port(u, v)}" alt="" data-a="sel" data-id="${u.id}">
        <div class="info" data-a="sel" data-id="${u.id}"><b>${esc(u.name)}</b><span class="role">${esc(u.role)} · L${u.level}</span>${spec}
          <div class="stats">${statStars(u.stats)}<br>${WEAPONS[u.weapon].name}${u.wage ? ` · ${money(u.wage)}/day` : ''}${u.leader >= 0 ? ` · ↳ ${esc(v.units.find((x) => x.id === u.leader)?.name.split(' ')[0] ?? '')}` : ''}</div>
          <div class="bars"><i style="width:${(100 * u.hp) / u.maxHp}%"></i></div><div class="bars heat"><i style="width:${u.heat}%"></i></div>
        </div>
        <div class="st">${st}${u.stance !== 'defensive' ? `<br><small>${u.stance}</small>` : ''}${u.hero || u.guard ? '' : `<br><button class="mini red" data-a="fire" data-id="${u.id}">Fire</button>`}</div>
        ${skill ? `<div class="rowfoot">${skill}</div>` : ''}
      </div>`;
    }).join('');
    const cars = v.vehicles.filter((c) => c.fam === this.sess.fam && !c.dead).map((c) => {
      const d = this.sess.map.districts?.length ? this.sess.map.districts[this.sess.map.blockDistrict[Math.max(0, Math.min(this.sess.map.bh - 1, Math.floor((c.y - 1) / PERIOD))) * this.sess.map.bw + Math.max(0, Math.min(this.sess.map.bw - 1, Math.floor((c.x - 1) / PERIOD)))]] : '';
      return `<div class="row car ${this.selVehicle === c.id ? 'sel' : ''}" data-a="selcar" data-id="${c.id}"><div class="dot carico">🚗</div><div class="info"><b>${esc(c.name)}</b><div class="stats">${c.seats.length}/${VEHICLES[c.model].seats} aboard · cargo ${c.cargo}/${VEHICLES[c.model].cargo}${c.route ? ' · on supply route' : ''}${d ? ` · ${esc(d)}` : ''}</div><div class="bars"><i style="width:${(100 * c.hp) / c.maxHp}%"></i></div></div></div>`;
    }).join('');
    const hostages = v.units.filter((u) => u.loc === 'held' && u.heldBy === this.sess.fam).map((u) => `<div class="row"><div class="dot" style="background:${v.families[u.fam]?.color ?? '#888'}"></div><div class="info"><b>${esc(u.name)}</b><span class="role">Hostage</span><div class="acts"><button class="mini" data-a="hostage" data-v="interrogate" data-id="${u.id}">Interrogate</button><button class="mini" data-a="hostage" data-v="ransom" data-id="${u.id}">Ransom</button><button class="mini" data-a="hostage" data-v="release" data-id="${u.id}">Release</button></div></div></div>`).join('');
    void cars;
    const ads = v.ads.length;
    return `<div class="bizhead"><b>${crew.length} ${crew.length === 1 ? 'person' : 'people'}</b> · ${crew.filter((u) => u.loc === 'jail').length} in jail · ${money(crew.reduce((a, u) => a + (u.loc === 'jail' ? 0 : u.wage), 0))} wages a day <button class="mini" data-a="hireTab">Help Wanted${ads ? ` (${ads})` : ''} ▸</button></div>${rows}
      ${hostages ? `<h4 class="sub">In the cellar</h4>${hostages}` : ''}
      <p class="hint">Tap someone to select them and look at them. ${statIcons.muscle} Muscle: health and muscling in · ${statIcons.aim} Aim: hitting the target · ${statIcons.charm} Charm: extortion and deals · ${statIcons.stealth} Stealth: less heat, harder to spot.</p>`;
  }

  /** Every business we know of, with a filter: ours, rivals', free, or one district. */
  private bizPane(v: ViewState): string {
    const P = this.sess.fam;
    const open = v.open ?? -1;
    const isOpenD = (b: Building) => open === -1 || b.district === undefined || b.district < 0 || !!((open >> b.district) & 1);
    const all = v.buildings.filter((b) => (BTYPES[b.type].business || b.type === 'hq' || BTYPES[b.type].front) && isOpenD(b));
    const f = this.bizFilter;
    const list = all.filter((b) => f === 'mine' ? b.owner === P : f === 'rivals' ? !!b.owner && b.owner !== P : f === 'free' ? !b.owner && !b.burned && b.type !== 'hq' : f.startsWith('d') ? b.district === +f.slice(1) : true);
    const districts = this.sess.map.districts?.length ? [...new Set(all.map((b) => b.district ?? -1))].filter((d) => d >= 0).sort((a, b) => a - b) : [];
    const mineCount = all.filter((b) => b.owner === P).length;
    const books = dailyBooks(v, P);
    const chips = [['mine', `Ours (${mineCount})`], ['rivals', 'Rivals'], ['free', 'Free'], ['all', 'All'], ...districts.map((d) => [`d${d}`, this.sess.map.districts[d]])];
    const rows = list.sort((a, b) => (a.district ?? 0) - (b.district ?? 0) || a.name.localeCompare(b.name)).slice(0, 160).map((b) => {
      const own = b.owner ? v.families[b.owner] : null;
      const inc = b.owner ? buildingPerDay(b) : BTYPES[b.type].income * (b.size === 6 ? 1.6 : 1);
      const contested = Object.entries(b.prog).some(([fid, val]) => fid !== b.owner && val > 3);
      const notes = [b.manager ? `manager ${esc(b.manager.name.split(' ')[0])}` : '', b.racket ? RACKETS[b.racket].name : '', b.burned ? 'burned' : '', contested ? '<span class="hot">under attack</span>' : ''].filter(Boolean).join(' · ');
      return `<div class="row biz" data-a="findb" data-id="${b.id}"><div class="dot" style="background:${own?.color ?? '#555'}"></div><div class="info"><b>${BTYPES[b.type].icon} ${esc(b.name)}</b><div class="stats">${esc(b.street)}${b.district !== undefined && b.district >= 0 && this.sess.map.districts?.length ? ` · ${esc(this.sess.map.districts[b.district])}` : ''} · ${own ? esc(own.short) : b.burned ? 'burned out' : 'independent'}${notes ? ' · ' + notes : ''}</div></div><div class="st">${inc ? money(inc) + '/day' : ''}<br><span class="gold">Find ◎</span></div></div>`;
    }).join('');
    return `<div class="bizhead"><b>${books.places} propert${books.places === 1 ? 'y' : 'ies'}</b> · ${money(books.gross)} gross · ${money(books.wages)} wages · <b class="gold">${money(books.net)} net a day</b> <small class="mute">(estimated)</small></div>
      <div class="chips">${chips.map(([k, l]) => `<button class="chip ${f === k ? 'on' : ''}" data-a="bizf" data-v="${k}">${esc(l)}</button>`).join('')}</div>
      ${rows || '<p class="mute center">Nothing here yet.</p>'}`;
  }

  /** Every car of ours: where it is, who drives, its cargo and route. */
  private garagePane(v: ViewState): string {
    const cars = v.vehicles.filter((c) => c.fam === this.sess.fam && !c.dead);
    const bn = (id: number) => v.buildings.find((b) => b.id === id)?.name ?? '?';
    const rows = cars.map((c) => {
      const driver = c.seats.length ? v.units.find((u) => u.id === c.seats[0])?.name.split(' ')[0] : '';
      const what = c.route ? `Route ${esc(bn(c.route.from))} → ${esc(bn(c.route.to))}` : c.seats.length ? `Driven by ${esc(driver ?? '')}` : 'Parked';
      return `<div class="row car ${this.selVehicle === c.id ? 'sel' : ''}" data-a="selcar" data-id="${c.id}"><div class="dot carico">🚗</div><div class="info"><b>${esc(c.name)}</b> <span class="role">${VEHICLES[c.model].name}</span><div class="stats">${what} · ${c.seats.length}/${VEHICLES[c.model].seats} aboard · cargo ${c.cargo}/${VEHICLES[c.model].cargo} · ${esc(this.placeName(c.x, c.y, v))}</div><div class="bars"><i style="width:${(100 * c.hp) / c.maxHp}%"></i></div></div><div class="st"><span class="gold">Find ◎</span></div></div>`;
    }).join('');
    return `<div class="bizhead"><b>${cars.length} car${cars.length === 1 ? '' : 's'}</b> · ${cars.filter((c) => c.route).length} on a route</div>${rows || '<p class="mute center">No cars yet. A garage sells them.</p>'}
      <p class="hint">Tap a car to select it and see it on the map. Cars are bought at a garage.</p>`;
  }
  /** What happened (the ledger) kept apart from what is expected (the estimate). */
  private booksPane(v: ViewState): string {
    const fam = v.families[this.sess.fam];
    const L = v.ledger[this.sess.fam] ?? [];
    const books = dailyBooks(v, this.sess.fam);
    const day = (l: (typeof L)[number] | undefined, title: string) => {
      if (!l) return `<h4 class="sub">${title}</h4><p class="mute">No figures yet.</p>`;
      const inc = Object.entries(l.income).sort((a, b) => b[1] - a[1]);
      const total = inc.reduce((a, [, n]) => a + n, 0);
      return `<h4 class="sub">${title}</h4><table class="ledger">${inc.map(([k, n]) => `<tr><td>${esc(k)}</td><td>${money(n)}</td></tr>`).join('')}
        <tr class="sum"><td>Income</td><td>${money(total)}</td></tr><tr><td>Wages</td><td>−${money(l.wages)}</td></tr><tr><td>Managers hired</td><td>−${money(l.managers)}</td></tr><tr><td>Purchases, bribes, other</td><td>−${money(l.other)}</td></tr>
        <tr class="sum"><td>Net</td><td>${money(total - l.wages - l.managers - l.other)}</td></tr></table>`;
    };
    return `<div class="bizhead"><b>Cash in hand ${money(fam.money)}</b></div>
      <h4 class="sub">Expected a day <small class="mute">(estimate)</small></h4><table class="ledger"><tr><td>${books.places} paying propert${books.places === 1 ? 'y' : 'ies'}</td><td>${money(books.gross)}</td></tr><tr><td>Wages</td><td>−${money(books.wages)}</td></tr><tr class="sum"><td>Net</td><td>${money(books.net)}</td></tr></table>
      ${day(L[0], `So far, day ${L[0]?.day ?? v.day}`)}${day(L[1], 'Yesterday')}`;
  }

  private paperPane(v: ViewState): string {
    const fam = v.families[this.sess.fam];
    const tabs: [string, string][] = [['news', 'Headlines'], ['ads', 'Help Wanted'], ['trials', 'Trials'], ['obits', 'Obituaries'], ['wanted', 'Most Wanted'], ['money', 'Finances'], ['rumors', 'Rumours']];
    const nav = `<nav class="ptabs">${tabs.map(([k, l]) => `<button data-a="ptab" data-v="${k}" class="${this.paperTab === k ? 'on' : ''}">${l}</button>`).join('')}</nav>`;
    let body = '';
    const famName = (id: string) => (id === 'police' ? 'Police' : v.families[id]?.name ?? id);
    const famColor = (id: string) => v.families[id]?.color ?? '#4d8cff';
    switch (this.paperTab) {
      case 'news':
        body = v.news.slice(0, 16).map((n) => `<div class="news ${n.big ? 'big' : ''}"><em>Day ${n.day}, ${String(n.hour).padStart(2, '0')}:00</em>${esc(n.text)}</div>`).join('');
        break;
      case 'trials': {
        const mine = v.units.filter((u) => u.fam === this.sess.fam && u.loc === 'jail');
        body = `<div class="adsHead">On the docket</div>` + (mine.length ? mine.map((u) => {
          const t = u.trial;
          if (!t) return `<div class="news"><b>${esc(u.name)}</b>: held without charge</div>`;
          if (t.releaseDay) return `<div class="news"><b>${esc(u.name)}</b>: serving ${t.sentence} days, out on day ${t.releaseDay}</div>`;
          const risk = Math.round(Math.max(0, t.risk - (t.lawyer ? 0.25 : 0)) * 100);
          const cost = 150 + u.level * 30;
          return `<div class="news"><b>${esc(u.name)}</b>: trial on day ${t.day} at 10:00 · chance of a guilty verdict about ${risk}%${t.lawyer ? ' · defended by Counsellor Abernathy' : ''}
            <div class="ptools">${t.lawyer ? '' : `<button data-a="lawyer" data-id="${u.id}" ${fam.money < cost ? 'disabled' : ''}>Hire a lawyer ${money(cost)}</button>`}<button data-a="bail" data-id="${u.id}" ${fam.money < u.bail ? 'disabled' : ''}>Pay bail ${money(u.bail)}</button></div></div>`;
        }).join('') : '<p class="center"><i>None of yours before the court.</i></p>') +
          `<div class="adsHead">Verdicts</div>` + (v.verdicts.length ? v.verdicts.slice(0, 12).map((x) => `<div class="news"><em>Day ${x.day}</em>${esc(x.name)} (${esc(famName(x.fam))}): ${x.guilty ? `<b>guilty</b>, ${x.sentence} days` : 'not guilty'}</div>`).join('') : '<p class="center"><i>The court has been quiet.</i></p>') +
          `<p class="small">A lawyer cuts the chance of a guilty verdict. A bribed judge releases everyone and silences witnesses.</p>`;
        break;
      }
      case 'obits':
        body = v.obits.length ? v.obits.slice(0, 20).map((o) => `<div class="news"><em>Day ${o.day}</em><b>${esc(o.name)}</b>, ${esc(o.role.toLowerCase())}${o.fam !== 'police' ? ` of the ${esc(famName(o.fam))}` : ''}, on ${esc(o.where)}. ${o.by !== 'unknown' ? `Witnesses blame ${esc(o.by)}.` : ''}</div>`).join('') : '<p class="center"><i>No deaths reported. Yet.</i></p>';
        break;
      case 'wanted': {
        const vis = this.sess.vis();
        const seen = (x: number, y: number) => !vis || vis[Math.floor(y) * this.sess.map.w + Math.floor(x)] === 1;
        const list = v.units.filter((u) => !u.cop && u.loc !== 'dead' && u.loc !== 'held' && (u.fam === this.sess.fam || ((u.loc === 'street' || u.loc === 'car') && seen(u.x, u.y))) && u.heat > 5).sort((a, b) => b.heat - a.heat).slice(0, 10);
        body = `<p class="small">From 50 heat the police hunt a man down.</p>` + (list.length ? list.map((u, i) => `<div class="news wanted"><span class="rank">${i + 1}</span><span class="dot" style="background:${famColor(u.fam)}"></span><b>${esc(u.name)}</b> · ${esc(famName(u.fam))}<span class="heatbar"><i style="width:${Math.round(u.heat / 5) * 5}%"></i></span>${u.heat >= 50 ? ' <b class="hot">WANTED</b>' : ''}</div>`).join('') : '<p class="center"><i>The streets are quiet.</i></p>');
        break;
      }
      case 'money': {
        const L = v.ledger[this.sess.fam] ?? [];
        const day = (l: (typeof L)[number] | undefined, title: string) => {
          if (!l) return `<div class="adsHead">${title}</div><p class="center"><i>No figures yet.</i></p>`;
          const inc = Object.entries(l.income).sort((a, b) => b[1] - a[1]);
          const total = inc.reduce((a, [, n]) => a + n, 0);
          return `<div class="adsHead">${title}</div><table class="ledger">${inc.map(([k, n]) => `<tr><td>${esc(k)}</td><td>${money(n)}</td></tr>`).join('')}
            <tr class="sum"><td>Income</td><td>${money(total)}</td></tr><tr><td>Wages</td><td>−${money(l.wages)}</td></tr><tr><td>Managers hired</td><td>−${money(l.managers)}</td></tr><tr><td>Purchases, bribes, lawyers</td><td>−${money(l.other)}</td></tr>
            <tr class="sum"><td>Net</td><td>${money(total - l.wages - l.managers - l.other)}</td></tr></table>`;
        };
        body = day(L[0], `Day ${L[0]?.day ?? v.day}`) + day(L[1], 'Yesterday') + `<p class="small">Cash in hand: ${money(fam.money)}</p>`;
        break;
      }
      case 'rumors': {
        const cost = 100 + v.day * 10;
        const rivals = v.order.map((id) => v.families[id]).filter((f) => f && f.id !== this.sess.fam && !f.eliminated && !f.dormant);
        body = `<p>A few dollars in the right pocket and the street talks: where their boss is, how many men they have out. Their people show on your map for six hours.</p>` +
          rivals.map((f) => `<div class="news"><span class="dot" style="background:${f.color}"></span><b>${esc(f.name)}</b><div class="ptools"><button data-a="rumor" data-v="${f.id}" ${fam.money < cost ? 'disabled' : ''}>Ask around ${money(cost)}</button></div></div>`).join('');
        break;
      }
      default:
        body = `<div class="adsHead">Help Wanted · Situations</div>` + (v.ads.length ? v.ads.map((a) => `<div class="ad"><b>${esc(a.name)}</b> — <i>${esc(a.role)}</i><div>${esc(a.blurb)}</div>
        <div class="s">${statStars(a.stats)}<br>${WEAPONS[a.weapon].name} · Wage ${money(a.wage)}/day${a.spec !== 'none' ? `<br><i>${esc(SPEC_INFO[a.spec].ability)}</i>` : ''}</div>
        <button data-a="hire" data-ad="${a.id}" ${fam.money < a.fee ? 'disabled' : ''}>Hire for ${money(a.fee)}</button></div>`).join('') : '<p class="center"><i>No new notices today. Check tomorrow\'s edition.</i></p>') +
          `<p class="small">New people turn up at your headquarters. Managers are hired from each building's panel. Guns are sold at the pawn shop.</p>`;
    }
    return `<div class="paper"><div class="mast"><h2>The Halloran Herald</h2><small>Port Halloran · Day ${v.day} · Two cents</small></div>${nav}${body}</div>`;
  }

  // ---------- one decision from Canal Docks to Larkin Avenue (campaign rules 2) ----------
  private chapterId(v: ViewState): string { return v.camp?.phase === 'mission' ? CHAPTERS[v.camp.chapter]?.id ?? '' : ''; }
  /** Goals that are worked from the order panel rather than found on the map. */
  private dealGoal(o: Objective, v: ViewState): boolean {
    const d = v.camp?.deal;
    if (!d || (v.camp?.rules ?? 1) < 2) return false;
    if (o.def.k === 'order' || o.def.k === 'mick') return true;
    // a contract whose bar was lost: pick another one
    return o.def.k === 'contract' && (d.pickup === undefined || !this.barOk(v, d.pickup));
  }
  private bars(v: ViewState): Building[] {
    return v.buildings.filter((b) => b.owner === this.sess.fam && b.racket === 'speakeasy' && !!b.manager && !b.burned && b.shut <= 0 && !this.isLocked(b));
  }
  private barOk(v: ViewState, id: number): boolean { return this.bars(v).some((b) => b.id === id); }
  private witnessHere(b: Building, v: ViewState): boolean {
    const d = v.camp?.deal;
    return !!d && this.chapterId(v) === 'c4' && !d.mick && WITNESSES.some((x) => x.tag === b.tag);
  }
  private openDeal() {
    this.ov = '';
    this.dealOpen = true; this.mickConfirm = false;
    this.openOverlay('<div class="modal deal"></div>');
    this.dealPanel(this.sess.view());
  }
  private dealPanel(v: ViewState) {
    const box = $('#overlay .deal', this.root);
    if (!box) return;
    const d = v.camp?.deal;
    const ch = this.chapterId(v);
    const close = '<div class="row-btns"><button class="btn" data-a="close">Back to the city</button></div>';
    if (!d || (ch !== 'c3' && ch !== 'c4')) { setHtml(box, `<p class="mute">Nothing on the counter now.</p>${close}`); return; }
    if (ch === 'c3') {
      const bars = this.bars(v);
      const pick = d.pickup !== undefined ? v.buildings[d.pickup] : undefined;
      const slip = (k: 'dock' | 'heron') => {
        const on = d.customer === k;
        const off = d.locked && !on;
        return `<div class="slip ${on ? 'on' : ''}"><p class="slip-txt">${esc(BUYERS[k].slip)}</p><button class="btn ${on ? 'gold' : ''}" data-a="dealBuyer" data-v="${k}" ${off ? 'disabled' : ''}>${on ? '✓ ' : ''}${esc(BUYERS[k].name)}<small>${esc(BUYERS[k].offer)}</small></button></div>`;
      };
      const barBtns = bars.length
        ? bars.map((b) => `<button class="btn ${pick?.id === b.id ? 'gold' : ''}" data-a="dealBar" data-id="${b.id}">${pick?.id === b.id ? '✓ ' : ''}${esc(b.name)}<small>${esc(b.district !== undefined ? DISTRICTS[b.district]?.name ?? '' : '')}</small></button>`).join('')
        : '<p class="mute">You have no working speakeasy. Open one in a shop you own and give it a manager.</p>';
      const left = CONTRACT_CRATES - Math.min(d.credited, CONTRACT_CRATES);
      let what = '';
      if (d.receipt) what = `<p class="ok">Delivered. ${esc(BUYERS[d.receipt.customer].name)} has the crates and you have the receipt.</p>`;
      else if (d.customer && pick) what = `<p class="ok">The first ${CONTRACT_CRATES} crates unloaded at <b>${esc(pick.name)}</b> go to the ${esc(BUYERS[d.customer].name)} (${left} to go). The rest go into the bar's stock.${d.locked ? '' : ' You can change your mind until the first crate is in.'}</p>`;
      else if (d.customer) what = '<p class="mute">Now choose the bar they collect from.</p>';
      else what = '<p class="mute">Choose one. Until you do, crates go into stock as usual.</p>';
      box.classList.toggle('picked', !!d.customer);
      setHtml(box, `<h2>Two slips on the counter</h2>
        <div class="slips">${slip('dock')}${slip('heron')}</div>
        <p class="rosie">Rosie: “${esc(ROSIE_ON_SLIPS)}”</p>
        ${d.customer && !d.receipt ? `<h4>Collected from</h4><div class="bar-pick">${barBtns}</div>` : ''}
        ${what}${close}`);
      return;
    }
    // chapter 4: the receipt and Mick
    const n = Math.min(2, d.sources.length);
    const rows = WITNESSES.map((wt) => {
      const b = v.buildings.find((x) => x.tag === wt.tag);
      const got = d.sources.includes(wt.id);
      return `<div class="mis ${got ? 'done' : 'cur'}"><p class="goal">${got ? '✓' : '▸'} ${esc(wt.who[0].toUpperCase() + wt.who.slice(1))}${b ? ` <span class="mute">· ${esc(b.name)}</span>` : ''}</p>${!got && b ? `<button class="mini" data-a="findb" data-id="${b.id}">Find ◎</button>` : ''}</div>`;
    }).join('');
    const dock = d.sources.includes('dock') ? '<div class="mis done"><p class="goal">✓ The Dock Club doorman</p></div>' : '';
    let tail = '';
    if (d.mick === 'left') tail = '<p class="ok">Mick has left town.</p>';
    else if (d.mick === 'killed' || v.units.every((u) => u.tag !== 'mick' || u.loc === 'dead')) tail = '<p class="mute">Mick is dead. There is nothing left to decide.</p>';
    else if (this.mickConfirm) tail = `<div class="mis cur"><h4>Let Mick leave town?</h4><p>He takes the night train and never comes back. No blood, no reward for his head: the Doyles will call it a betrayal and come for you all the same. Orchard Street opens.</p><div class="row-btns"><button class="btn gold" data-a="mickYes">Let him go</button><button class="btn" data-a="mickNo">Not yet</button></div></div>`;
    else if (n >= 2) tail = '<div class="row-btns"><button class="btn gold" data-a="mickGo">Let Mick leave town…</button></div>';
    else tail = `<p class="mute">With two witnesses you can let Mick go instead of killing him. Send someone inside and choose “Ask about the receipt”.</p>`;
    setHtml(box, `<h2>Sal's receipt · witnesses ${n}/2</h2>${dock}${rows}${tail}${close}`);
  }

  private goalsPane(v: ViewState): string {
    let html = `<h3 class="ctitle">${esc(this.opts.title)}</h3><p class="mute">${esc(this.opts.subtitle)}</p>`;
    if (v.mode === 'turf') {
      const fams = v.order.map((id) => v.families[id]).filter(Boolean);
      html += fams.map((f) => {
        const n = v.buildings.filter((b) => b.owner === f.id).length;
        return `<div class="mis ${f.eliminated ? 'done' : ''} ${f.id === this.sess.fam ? 'cur' : ''}"><h4 style="color:${f.color}">${esc(f.name)}${f.human ? '' : ' (AI)'}</h4><p>${f.eliminated ? 'Finished.' : `${n} buildings · ~${money(f.money)}`}</p></div>`;
      }).join('');
      html += `<p class="hint">Take your rivals' headquarters or kill their Don to knock them out. ${v.timeLimitDay ? `When day ${v.timeLimitDay} ends, the richest family wins.` : ''} You only see what your people can see.</p>`;
      return html;
    }
    html += v.objectives.map((o) => {
      const { locked, active } = this.goalState(o, v);
      const txt = this.opts.names ? this.opts.names(o.text) : o.text;
      return `<div class="mis ${o.done ? 'done' : ''} ${o.failed ? 'failed' : ''} ${active ? 'cur' : ''}"><p class="goal">${o.done ? '✓' : o.failed ? '✕' : locked ? '…' : '▸'} ${esc(locked ? 'Not yet' : txt)}${o.progress && active ? ` <span class="prog">${esc(o.progress)}</span>` : ''}</p>${o.optional ? '<small>Optional</small>' : ''}${active ? (this.dealGoal(o, v) ? ` <button class="mini gold" data-a="deal">${o.def.k === 'mick' ? 'The receipt' : 'Order slips'}</button>` : ` <button class="mini" data-a="findgoal" data-v="${esc(o.id)}">Find ◎</button>`) : ''}</div>`;
    }).join('');
    if (this.opts.tip) html += `<p class="hint">💡 ${esc(this.opts.tip)}</p>`;
    const adv = this.opts.city?.advance?.() ?? 0;
    if (adv > 0) html += `<div class="mis cur"><h4>Short of money?</h4><p>Uncle Tommaso can lend you ${money(adv)} now. It is paid back from this chapter's reward. Once per chapter.</p><button class="btn gold" data-a="advance">Borrow ${money(adv)}</button></div>`;
    { const f = v.families[this.sess.fam]; const l = repLevel(f.rep); html += `<div class="mis"><h4>Your name on the street: ${esc(l.name)} (${Math.round(f.rep)})</h4><p>${esc(l.desc)} Buying, running clean businesses and donating to the church raise it; muscle, fire, bank jobs and dead policemen lower it.</p></div>`; }
    html += `<p class="hint">${esc((this.opts.names ?? ((x: string) => x))('Keep Nico alive and hold your headquarters. If either is lost, the chapter is lost.'))}</p>`;
    return html;
  }

  // ---------- context actions (bottom right) and the "More" menu ----------
  private ctxBar(v: ViewState) {
    const bar = $('#ctx', this.root);
    const more = $('#more', this.root);
    let items = '';
    let moreItems = '';
    let label = '';
    // at most four buttons in the row, "More" included; everything else lives in the menu above it
    if (this.selVehicle >= 0) {
      const c = v.vehicles.find((x) => x.id === this.selVehicle);
      if (c) {
        const def = VEHICLES[c.model];
        const aboard = c.seats.length > 0;
        label = `${esc(c.name)} · ${c.seats.length}/${def.seats}${def.cargo ? ` · ${c.cargo}/${def.cargo} crates` : ''}${c.route ? ' · on route' : ''}`;
        const boardOrExit = aboard ? '<button class="cb" data-a="exit" title="Everyone out">Out</button>' : '<button class="cb" data-a="boardNear" title="The nearest free hand gets in and drives">Board</button>';
        if (def.cargo) {
          items = `<button class="cb ${this.mode === 'load' ? 'on' : ''}" data-a="loadMode" title="Tap a distillery, pier or landing to load crates">Load</button>
            <button class="cb ${this.mode === 'unload' ? 'on' : ''}" data-a="unloadMode" title="Tap one of your speakeasies to unload">Deliver</button>
            ${c.route ? '<button class="cb on" data-a="stopRoute" title="Stop the supply route">Route ■</button>' : `<button class="cb ${this.mode === 'routeFrom' || this.mode === 'routeTo' ? 'on' : ''}" data-a="route" title="Loop between a distillery or pier and a speakeasy">Route…</button>`}
            <button class="cb ${this.moreOpen ? 'on' : ''}" data-a="more" title="Drive, board or get out, drive-by, find it">More</button>`;
          moreItems = `<button class="mb" data-a="locateCar">Locate<small>Show the ${esc(def.name)} and follow it</small></button>
            <button class="mb" data-a="driveMode">Drive…<small>Tap the street to drive there</small></button>
            ${aboard ? '<button class="mb" data-a="exit">Everyone out</button>' : '<button class="mb" data-a="boardNear">Board<small>The nearest free hand gets in</small></button>'}
            <button class="mb ${c.driveBy ? 'on' : ''}" data-a="driveBy" data-v="${c.driveBy ? 0 : 1}">Drive-by ${c.driveBy ? 'ON' : 'OFF'}<small>Passengers shoot from the windows</small></button>
            <button class="mb" data-a="none">Deselect</button>`;
        } else {
          items = `<button class="cb ${this.mode === 'drive' ? 'on' : ''}" data-a="driveMode" title="Tap the street to drive there">Drive</button>
            ${boardOrExit}
            <button class="cb" data-a="locateCar" title="Show it and follow it (drag the map to let go)">Locate</button>
            <button class="cb ${this.moreOpen ? 'on' : ''}" data-a="more" title="Drive-by, route, deselect">More</button>`;
          moreItems = `<button class="mb ${c.driveBy ? 'on' : ''}" data-a="driveBy" data-v="${c.driveBy ? 0 : 1}">Drive-by ${c.driveBy ? 'ON' : 'OFF'}<small>Passengers shoot from the windows</small></button>
            ${c.route ? '<button class="mb" data-a="stopRoute">Stop the route</button>' : ''}
            <button class="mb" data-a="none">Deselect</button>`;
        }
      }
    } else {
      const us = this.selectedUnits();
      if (!us.length) {
        label = this.ordersGiven < 2 && !this.sel.size && !this.multi && !store.getItem('bg-tutorial-done') ? 'Tap a portrait to give orders' : this.multi ? 'Multi-select: tap people to add them' : '';
        items = `<button class="cb" data-a="all" title="Select the whole crew (A)">All</button><button class="cb ${this.mode === 'box' ? 'on' : ''}" data-a="box" title="Drag a box to select">Box</button><button class="cb" data-a="hero" title="Find the boss (H)">Boss</button><button class="cb ${this.moreOpen ? 'on' : ''}" data-a="more" title="Saved groups and multi-select">Groups</button>`;
        moreItems = this.groupsMenu(v, false);
      } else {
        const stance = us.every((u) => u.stance === us[0].stance) ? us[0].stance : '';
        const retreat = us.every((u) => u.retreat);
        const st = STANCES.find((x) => x.k === stance);
        // one person: the portrait already says who; several: how many, and the way back to one
        label = us.length > 1 || this.multi ? `${us.length} selected${this.multi ? ' · multi' : ''} <button class="lbl-btn" data-a="single">Just one</button>` : '';
        items = `<button class="cb ${this.stanceOpen ? 'on' : ''}" data-a="stanceMenu" title="Passive, Defend, Attack, Flee">${st ? st.label : 'Stance'}${retreat ? ' · Flee' : ''}</button>
          <button class="cb ${this.mode === 'guard' ? 'on' : ''}" data-a="guardHere" title="Hold a spot or a door">Guard</button>
          <button class="cb ${this.mode === 'patrol' ? 'on' : ''}" data-a="patrol" title="Walk a loop between spots you tap">Patrol</button>
          <button class="cb ${this.moreOpen && !this.stanceOpen ? 'on' : ''}" data-a="more" title="Tail, kidnap, squads, groups">More</button>`;
        const lead = us.slice().sort((a, b) => (b.hero ? 99 : b.level) - (a.hero ? 99 : a.level))[0];
        let squad = '';
        if (us.length >= 2 && lead && (lead.level >= 2 || lead.hero) && us.some((u) => u.id !== lead.id && u.leader !== lead.id)) squad = `<button class="mb" data-a="squad" data-id="${lead.id}">👑 Squad under ${esc(lead.name.split(' ')[0])}<small>The others follow and fight alongside</small></button>`;
        else if (us.some((u) => u.leader >= 0)) squad = `<button class="mb" data-a="unsquad">Leave squad<small>They work on their own again</small></button>`;
        if (this.stanceOpen) {
          moreItems = `<div class="seg">${STANCES.map((x) => `<button class="${stance === x.k ? 'on' : ''}" data-a="stance" data-v="${x.k}" title="${esc(x.hint)}" aria-label="${x.label}"><span class="lbl">${x.label}</span></button>`).join('')}</div>
            <button class="mb ${retreat ? 'on' : ''}" data-a="retreat" data-v="${retreat ? 0 : 1}">Flee when hurt ${retreat ? 'ON' : 'OFF'}<small>Fall back to the nearest of our buildings below 30% health</small></button>
            ${STANCES.map((x) => `<p class="mb-note"><b>${x.label}</b>: ${esc(x.hint)}</p>`).join('')}`;
        } else moreItems = `<button class="mb" data-a="tail">Tail…<small>Shadow a rival unseen</small></button>
          <button class="mb" data-a="kidnap">Kidnap…<small>Grab a rival; a car must be close</small></button>
          ${squad}
          ${this.groupsMenu(v, true)}
          <button class="mb" data-a="details" data-id="${us[0].id}">${us.length > 1 ? 'Details: ' + esc(us[0].name.split(' ')[0]) : 'Details'}<small>What they are doing, skills, wage</small></button>
          <button class="mb" data-a="all">Select everyone</button>
          <button class="mb" data-a="hero">Find the boss</button>
          <button class="mb" data-a="none">Deselect</button>`;
      }
    }
    setHtml(bar, `${label ? `<div class="ctx-label">${label}</div>` : ''}<div class="ctx-row">${items}</div>`);
    if (!moreItems) { this.moreOpen = false; this.stanceOpen = false; }
    setHtml(more, this.moreOpen ? moreItems : '');
    more.classList.toggle('show', this.moreOpen);
  }

  // ---------- the panel for a building ----------
  private card(v: ViewState) {
    const card = $('#card', this.root);
    const b = v.buildings[this.selBuilding];
    this.root.classList.toggle('card-open', !!b);
    if (!b) { setHtml(card, ''); card.classList.remove('show'); return; }
    const fam = v.families[this.sess.fam];
    const def = BTYPES[b.type];
    const us = this.selectedUnits().filter((u) => u.loc !== 'jail');
    const own = b.owner === this.sess.fam;
    const owner = b.type === 'precinct' || b.type === 'cityhall' || b.type === 'courthouse' ? 'City of Port Halloran' : b.owner ? v.families[b.owner]?.name ?? 'Rivals' : b.burned ? 'Burned out' : def.business ? 'Independent' : '';
    const open = isOpen(v.hour), night = isNight(v.hour);
    const inside = v.units.filter((u) => u.loc === 'inside' && u.bld === b.id && u.fam === this.sess.fam);
    const meta: string[] = [esc(owner)];
    if (def.income && !b.burned) meta.push(`${money(def.income * (b.size === 6 ? 1.6 : 1) * (b.owner && b.how === 'buy' ? 1.25 : 1))}/day`);
    if (b.owner && b.how === 'buy') meta.push(own ? 'bought: loyal owner' : 'bought');
    // opening hours, so the next step can be planned: shops 8:00–20:00, bars sell 20:00–03:00
    if (def.business && !b.burned && b.type !== 'hq') meta.push(open ? `open till ${CLOSE_HOUR}:00` : `opens ${OPEN_HOUR}:00`);
    if (b.racket === 'speakeasy' && own) meta.push(v.hour >= 20 || v.hour < 3 ? 'bar open till 03:00' : 'bar opens 20:00');
    if (own && inside.length) meta.push(`${inside.length} inside`);
    let prog = '';
    const entries = Object.entries(b.prog).sort((a, c) => c[1] - a[1]);
    if (entries.length) prog = `<div class="prog"><i style="width:${Math.min(100, entries[0][1])}%;background:${v.families[entries[0][0]]?.color ?? '#fff'}"></i></div>`;
    const acts: string[] = [];
    const n = us.length > 1 ? ` (${us.length})` : '';
    const has = (s: string) => us.some((u) => u.spec === s);
    const disabled = (cond: boolean) => (cond ? '' : 'disabled');
    if (us.length) {
      if (own) acts.push(`<button class="btn" data-a="act" data-v="enter">Go inside / guard${n}</button>`);
      else acts.push(`<button class="btn" data-a="walk">Go here${n}</button>`);
      if (!b.owner && def.price) acts.push(`<button class="btn" data-a="act" data-v="buy" ${disabled(open && fam.money >= b.price)} title="No heat. Better name in town, a little every day. +25% income. The owner stays loyal: rivals take it slower.">${b.burned ? 'Rebuild' : 'Buy'} ~${money(b.price * (b.burned ? 1.2 : 1) * (fam.payroll.hall > 0 ? 0.7 : 1))}<small>${open ? 'no heat · +rep · +25% $' : 'offices closed'}</small></button>`);
      if (def.business && !own && !b.burned && b.type !== 'hq' && !b.owner) acts.push(`<button class="btn gold" data-a="act" data-v="extort" ${disabled(open)} title="Quiet. Faster with Charm. Shops are open 8:00–20:00.">Extort${n}<small>${open ? 'quiet · by day' : 'closed now'}</small></button>`);
      if (def.business && !own && !b.burned) acts.push(`<button class="btn red" data-a="act" data-v="takeover" title="Loud. Faster with Muscle. Clear out any defenders first.">Muscle in${n}<small>loud · any time</small></button>`);
      if (this.witnessHere(b, v)) acts.unshift(`<button class="btn gold" data-a="act" data-v="ask" title="Ask what they saw the night the receipt was written">Ask about the receipt${n}</button>`);
      if (b.type === 'church') acts.push(`<button class="btn gold" data-a="act" data-v="donate" title="Improves your standing with ordinary people">Donate $250</button>`);
      if (b.type === 'precinct' || b.type === 'cityhall' || b.type === 'courthouse') {
        const o = OFFICIALS[b.type];
        acts.push(`<button class="btn gold" data-a="act" data-v="bribe" title="${esc(o.effect)}">Bribe the ${o.who} ~${money(o.cost)}</button>`);
        if (b.type === 'precinct' && has('fixer')) acts.push(`<button class="btn" data-a="act" data-v="spring">Spring someone (fixer)</button>`);
      }
      if (has('safecracker') && ((b.type === 'bank') || (own && b.safe > 0 && !b.cracked))) acts.push(`<button class="btn gold" data-a="act" data-v="crack" ${disabled(b.type !== 'bank' || night)}>Crack the safe${b.type === 'bank' && !night ? ' (night only)' : ''}</button>`);
      if (has('arsonist') && !own && def.business && b.type !== 'hq' && !b.burned) acts.push(`<button class="btn red" data-a="act" data-v="torch">Torch it 🔥</button>`);
      if (has('cardsharp') && (b.type === 'casino' || b.type === 'club' || b.racket === 'gambling')) acts.push(`<button class="btn gold" data-a="act" data-v="cards">Play cards 🃏</button>`);
    }
    if (this.selVehicle >= 0) {
      if ((own && b.racket === 'still') || (b.type === 'pier' && (!b.owner || own)) || (b.type === 'landing' && b.stock > 0)) acts.push(`<button class="btn" data-a="cargo" data-v="load">Load crates here</button>`);
      if (own && b.racket === 'speakeasy') acts.push(`<button class="btn" data-a="cargo" data-v="unload">Unload crates here</button>`);
    }
    let extra = '';
    if (b.type === 'pawn' && (!b.owner || own) && us.length) extra += `<div class="sub">Guns for the selected:<div class="guns">${WEAPON_LIST.map((w: WeaponId) => { const p = Math.round(WEAPONS[w].price * (own ? 0.5 : 1)); return `<button class="mini" data-a="act" data-v="arm" data-arg="${w}" ${fam.money < p ? 'disabled' : ''} title="${esc(WEAPONS[w].desc)}">${WEAPONS[w].name} ${money(p)}</button>`; }).join('')}</div></div>`;
    if (own && def.business && b.type !== 'hq') {
      if (b.manager) extra += `<div class="sub">Manager: <b>${esc(b.manager.name)}</b> (skill ${b.manager.skill}, ${money(b.manager.wage)}/day, +${b.manager.skill * 8}% income) <button class="mini" data-a="fireManager">Let go</button></div>`;
      else extra += `<div class="sub">Hire a manager (more income, needed for a racket):<div class="cands">${b.candidates.map((c, i) => `<button class="mini" data-a="manager" data-id="${i}" ${fam.money < c.fee ? 'disabled' : ''}>${esc(c.name)} · skill ${c.skill} · ${money(c.fee)} + ${money(c.wage)}/day</button>`).join('') || '<i>No one available today.</i>'}</div></div>`;
      if (def.front) {
        if (b.racket) extra += `<div class="sub">Behind the front: <b>${RACKETS[b.racket].name}</b>${b.racket !== 'gambling' ? ` · ${b.stock} crates` : ''}${b.shut > 0 ? ' · <span class="hot">closed by police</span>' : ''} <button class="mini" data-a="closeRacket">Close</button></div>`;
        else extra += `<div class="sub">Open a racket (pays at night):<div class="cands">${(Object.keys(RACKETS) as Racket[]).map((k) => `<button class="mini" data-a="racket" data-v="${k}" title="${esc(RACKETS[k].desc)}" ${fam.money < RACKETS[k].setup ? 'disabled' : ''}>${RACKETS[k].name} ${money(RACKETS[k].setup)}</button>`).join('')}</div></div>`;
      }
    }
    if (own) {
      const guards = v.units.filter((u) => u.guard && u.bld === b.id && u.loc === 'inside').length;
      extra += `<div class="sub">Hired guards: ${guards}/3 <button class="mini" data-a="guard" ${fam.money < 90 || guards >= 3 ? 'disabled' : ''}>Hire a guard $90 + $12/day</button></div>`;
    }
    if (b.type === 'garage' && (!b.owner || own)) {
      extra += `<div class="sub">For sale:<div class="cands">${VEHICLE_LIST.map((m) => { const p = Math.round(VEHICLES[m].price * (own ? 0.75 : 1)); return `<button class="mini" data-a="buyCar" data-v="${m}" ${fam.money < p ? 'disabled' : ''} title="${esc(VEHICLES[m].desc)}">${VEHICLES[m].name} ${money(p)}</button>`; }).join('')}</div></div>`;
    }
    if (b.hqOf === this.sess.fam) {
      const held = v.units.filter((u) => u.loc === 'held' && u.heldBy === this.sess.fam);
      if (held.length) extra += `<div class="sub">In the cellar: ${held.map((u) => `<b>${esc(u.name)}</b> <button class="mini" data-a="hostage" data-v="interrogate" data-id="${u.id}">Interrogate</button><button class="mini" data-a="hostage" data-v="ransom" data-id="${u.id}">Ransom</button>`).join(' ')}</div>`;
    }
    if (b.type === 'landing') extra += `<div class="sub">${b.stock > 0 ? `A rum-runner's boat is tied up here with <b>${b.stock} crates</b> at $${fam.rep >= 25 ? 10 : 12} each, until 03:00. Select one of your cars, then press "Load crates here".` : 'No boat tonight. Smugglers tie up here some nights between 21:00 and 03:00; Uncle Tommaso will tell you.'}</div>`;
    if (b.type === 'amusement') extra += `<div class="sub mute">Run it clean and the whole city likes you better every day. Hide a gambling den behind it and it pays more, but people notice.</div>`;
    if (b.type === 'bank') extra += `<div class="sub mute">Vault: about ${money(b.safe)}. ${night ? 'Closed for the night.' : 'Open for business — too many witnesses.'}</div>`;
    const hint = !us.length && this.selVehicle < 0 ? '<div class="hint">Pick people from the portraits below, then choose what to do here.</div>' : '';
    // the street already stands in the line under the title, so "(Canal St)" is dropped from the name
    const shortName = b.name.replace(/\s*\(([^)]*)\)\s*$/, (m, inner: string) => (b.street.includes(inner) || inner.includes(b.street) ? '' : m));
    const title = b.type === 'hq' ? `★ ${esc(shortName)}` : `${def.icon} ${esc(shortName)}`;
    // the first few jobs show at once; the rest (managers, rackets, guards, shop) behind "More"
    // own business: Assign (go inside / guard), Manage (managers, rackets, guards), Locate, More
    if (own && b.type !== 'hq' && extra) acts.splice(us.length ? 1 : 0, 0, `<button class="btn" data-a="cardMore">${this.cardMore ? 'Close ▴' : 'Manage'}</button>`);
    if (own) acts.splice(us.length ? 2 : 1, 0, `<button class="btn" data-a="locateB">Locate</button>`);
    const manage = own && b.type !== 'hq' && !!extra;
    // at most four in the row: with Manage, everything else lives in the Manage panel; otherwise three and More
    const all = acts.length + (extra ? 1 : 0);
    const cap = manage ? 4 : all > 4 ? 3 : 4;
    const shown = acts.slice(0, cap), rest = acts.slice(cap);
    const moreBody = rest.length > 0 || !!extra;
    if (moreBody && !manage) shown.push(`<button class="btn more-btn noic" data-a="cardMore">${this.cardMore ? 'Less ▴' : 'More ▾'}</button>`);
    setHtml(card, `<button class="x" data-a="closeCard" aria-label="Close">×</button><h3>${title}</h3><div class="meta">${esc(b.street)} · ${meta.join(' · ')}</div>${this.cardTip ? `<div class="card-tip">${esc(this.opts.names ? this.opts.names(this.cardTip) : this.cardTip)}</div>` : ''}${prog}${hint}<div class="acts">${shown.join('')}</div>
      ${moreBody && this.cardMore ? `<div class="cmore">${rest.length ? `<div class="acts">${rest.join('')}</div>` : ''}${extra}</div>` : ''}`);
    card.classList.add('show');
  }

  destroy() {
    this.destroyed = true;
    removeEventListener('keydown', this.onKey);
    removeEventListener('resize', this.onResize);
    audio.stopMusic();
    audio.silenceAmbience();
    try { this.input?.destroy(); this.minimap?.destroy(); this.bigMap?.destroy(); this.renderer?.destroy(); this.app.destroy(true, { children: true }); } catch { /* ignore */ }
    this.sess.destroy();
    this.root.remove();
    void this.host;
  }
}

const ADVISOR_SVG = `<svg viewBox="0 0 64 64" aria-hidden="true">
  <circle cx="32" cy="32" r="31" fill="#2a2216"/>
  <path d="M10 64c2-14 10-20 22-20s20 6 22 20z" fill="#3a3430"/>
  <path d="M26 46l6 8 6-8z" fill="#e9e1cc"/><path d="M31 48h2l1 8h-4z" fill="#7a1a1a"/>
  <ellipse cx="32" cy="33" rx="12" ry="14" fill="#d9a882"/>
  <path d="M22 38c3 3 7 4 10 2 3 2 7 1 10-2-2 5-6 6-10 4-4 2-8 1-10-4z" fill="#d8d4cc"/>
  <circle cx="27" cy="31" r="1.6" fill="#2a1a10"/><circle cx="37" cy="31" r="1.6" fill="#2a1a10"/>
  <path d="M24 27q3-2 6 0M34 27q3-2 6 0" stroke="#bdb8b0" stroke-width="1.6" fill="none"/>
  <path d="M14 22h36l-3 4H17z" fill="#1d1a18"/><path d="M20 22c0-8 6-12 12-12s12 4 12 12z" fill="#2a2522"/>
  <rect x="20" y="18" width="24" height="3" fill="#7a5a2a"/>
  <rect x="40" y="40" width="10" height="2.4" rx="1" fill="#8a5a3a"/><circle cx="50.5" cy="41.2" r="1.4" fill="#ff8a3a"/>
</svg>`;

export const HELP_HTML = `
<ul class="help">
<li><b>Select</b>: tap a portrait along the bottom, or one of your gangsters on the map. <b>All</b>, <b>Box</b> and <b>More → Multi-select</b> pick several at once. Tap a portrait twice to look at that person.</li>
<li><b>Move</b>: tap the street. <b>Attack</b>: tap a rival. <b>Buildings</b>: tap one to open its menu: extort, muscle in, buy, bribe, hire a manager, open a racket, buy cars or guns.</li>
<li><b>Right-click</b> (PC) or <b>long-press</b> (mobile) does the obvious thing: walk there, go inside, muscle in.</li>
<li><b>Aggression</b>: <i>Passive</i> holds fire and stays unnoticed, <i>Defend</i> shoots back, <i>Attack</i> opens fire on any rival and chases them. <i>Flee when hurt</i> sends them back to safety at low health. Weapon range and Aim decide who wins a shootout; standing next to a wall gives cover.</li>
<li><b>Cars</b>: select crew and tap your car to get in, then select the car and tap the map to drive. Passengers shoot from the windows (drive-by). Trucks carry liquor crates, and a <i>supply route</i> keeps them moving on their own.</li>
<li><b>Taking a shop</b>: <i>Extort</i> is free and quiet but only works by day. <i>Muscle in</i> works any time, also on rivals' shops, but brings heat. <i>Buy</i> costs cash and brings no heat. A bought shop pays 25% more, its owner stays loyal so rivals take it slower, and the town speaks better of you every morning.</li>
<li><b>Money</b>: legal shops pay by day (8:00–20:00). Rackets behind a front pay at night, and every racket needs a manager. Speakeasies need crates from a distillery or the smugglers' pier.</li>
<li><b>Heat</b>: gunfire and crime build heat. From 50 the police hunt that person. Bribe officials, lay low inside a building, or pay bail when someone is arrested.</li>
<li><b>Specialists</b>: the safecracker robs banks and safes, the arsonist burns buildings, the hitman kills unseen, the card sharp wins money and rumours, the fixer gets people out of jail and gets better prices.</li>
<li><b>Time</b>: pause (Space), 1×/2×/3× (keys 1–3) and ⏭ to skip to dusk or dawn. The skip stops by itself if trouble starts.</li>
<li><b>Map</b>: drag to pan, pinch or scroll to zoom, + and − step between three zoom levels. Tap the minimap to jump; <b>Map</b> opens the whole city. Darkened districts open later in the story.</li>
<li><b>Overview</b> (top right): The Family, every business (filter by owner or district, tap one to find it), the Garage, the Books, Intelligence (the Herald) and the goals. Tap the goal at the top right to see where it is.</li>
</ul>`;

export type { Hit };
