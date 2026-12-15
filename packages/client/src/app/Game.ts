// One running mission (campaign chapter or Turf War match): map view, HUD, panels and controls.

import { store } from '../ui/storage';
import { ask } from '../ui/dialog';
import { Application, Graphics, Sprite, Texture } from 'pixi.js';
import {
  BTYPES, OFFICIALS, RACKETS, SPEC_INFO, repLevel, VEHICLES, VEHICLE_LIST, WEAPONS, WEAPON_LIST, isNight, isOpen, nightFactor,
  type Act, type Building, type Command, type GameEvent, type Racket, type Stance, type StatKey, type Unit, type Vehicle, type ViewState, type WeaponId,
} from '@bg/shared';
import { WorldRenderer, type Hit } from '../render/WorldRenderer';
import { Minimap } from '../render/Minimap';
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
}

type Mode = 'none' | 'kidnap' | 'routeFrom' | 'routeTo' | 'box' | 'patrol' | 'guard' | 'tail';

/** A touch screen without a mouse: phones and tablets. */
const touchUi = () => matchMedia('(pointer: coarse)').matches;
/** The side panel folds away (a bottom sheet in portrait, a rail on the right in landscape). */
const foldingSide = () => innerWidth <= 820 || (innerHeight <= 500 && touchUi());

const STANCES: { k: Stance; label: string; hint: string }[] = [
  { k: 'passive', label: 'Passive', hint: 'Hold fire. Sneak past, stay unnoticed.' },
  { k: 'defensive', label: 'Defend', hint: 'Shoot back at anyone who threatens us.' },
  { k: 'aggressive', label: 'Attack', hint: 'Open fire on any rival in range, and chase them.' },
];

export class Game {
  root: HTMLElement;
  app = new Application();
  renderer!: WorldRenderer;
  minimap!: Minimap;
  input!: Input;
  sel = new Set<number>();
  selVehicle = -1;
  selBuilding = -1;
  mode: Mode = 'none';
  routeFrom = -1;
  private uiT = 0;
  private ended = false;
  private tab = 'crew';
  private lastNews = '';
  private toastsSeen = new Set<number>();
  private destroyed = false;
  private sheetOpen = false;
  /** Where the last tap on a building landed: the command wheel opens around it (touch screens). */
  private wheelAt: { x: number; y: number } | null = null;
  /** The full building card was asked for from the wheel. */
  private cardFull = false;
  private lastNight = false;
  private ambT = 0;
  /** Background layers follow the clock, the weather and fires near the middle of the screen. */
  private ambience(v: ReturnType<Session['view']>) {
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
    this.root = el(`<div class="game">
      <header id="hud">
        <div class="brand">Bathtub Gin</div>
        <div class="stat" id="h-cash"><small>Cash</small><b>$0</b></div>
        <div class="stat" id="h-inc"><small>Per day</small><b>$0</b></div>
        <div class="stat" id="h-time"><small>Day 1</small><b>08:00</b><div class="bar"><i></i></div></div>
        <div class="stat" id="h-heat"><small>Heat</small><b>0</b><div class="bar heat"><i></i></div></div>
        <div class="stat" id="h-rep" title="Your standing with ordinary people"><small>Name</small><b>Tolerated</b><div class="bar rep"><i></i></div></div>
        <div id="speed">
          <button data-sp="0" title="Pause (Space)">❚❚</button>
          <button data-sp="1" title="Normal speed (1)">1×</button>
          <button data-sp="2" title="Fast (2)">2×</button>
          <button data-sp="3" title="Fastest (3)">3×</button>
          <button data-sp="skip" title="Skip to dusk/dawn (N)" class="skip">⏭</button>
        </div>
        <button id="h-menu" class="iconbtn" title="Menu (Esc)">☰</button>
      </header>
      <div id="ticker"><b>HERALD</b><span></span></div>
      <main>
        <div id="view">
          <div id="advisor">
            <button id="adv-face" title="Messages and rumours">${ADVISOR_SVG}<span class="badge" id="adv-badge"></span></button>
            <div id="adv-bubble"></div>
            <div id="adv-tut"></div>
            <div id="adv-log"></div>
          </div>
          <div id="cards"></div>
          <div id="maptools">
            <button data-tool="all" title="Select whole crew (A)">👥 All</button>
            <button data-tool="box" title="Drag a box to select (or Shift+drag)">⬚ Box</button>
            <button data-tool="hero" title="Find the boss (H)">◎</button>
          </div>
          <div id="modehint"></div>
          <div id="mmhost"></div>
          <div id="selbar"></div>
          <div id="card"></div>
          <div id="wheel"></div>
          <div id="boxsel"></div>
          <div id="arrows"></div>
          <div id="zoombtns"><button data-z="in" title="Zoom in (+)">+</button><button data-z="out" title="Zoom out (−)">−</button></div>
        </div>
        <aside id="side">
          <nav id="tabs">
            <button data-tab="crew" class="on">Crew</button>
            <button data-tab="paper">Herald<span class="badge" id="adBadge"></span></button>
            <button data-tab="goals">Goals</button>
          </nav>
          <section class="pane on" id="p-crew"></section>
          <section class="pane" id="p-paper"></section>
          <section class="pane" id="p-goals"></section>
        </aside>
      </main>
      <div id="overlay" data-a="backdrop"></div>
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
    this.minimap = new Minimap(this.sess.map, this.sess, this.renderer, $('#mmhost', this.root));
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
    this.bindUi();
    // start the camera on our headquarters
    this.renderer.zoom = innerWidth < 820 ? 1.05 : 1.4;
    this.renderer.centerOnTile(this.sess.map.w / 2, this.sess.map.h / 2);
    this.placeCamera();
    this.app.ticker.add((t) => this.frame(t.deltaMS / 1000));
    addEventListener('keydown', this.onKey);
    addEventListener('resize', this.onResize);
    audio.startMusic();
    this.refresh(true);
  }

  private onResize = () => { this.renderer?.applyCamera(); };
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
  /** Start the camera at our headquarters (a little toward the city centre), once the state has arrived. */
  private placeCamera() {
    if (this.cameraPlaced) return;
    const v = this.sess.view();
    const hq = v.buildings.find((b) => b.hqOf === this.sess.fam) ?? v.buildings.find((b) => b.owner === this.sess.fam);
    if (!hq) return;
    this.cameraPlaced = true;
    const cx = this.sess.map.w / 2, cy = this.sess.map.h / 2;
    const pull = innerWidth <= 820 ? 0 : 0.12;
    this.renderer.centerOnTile(hq.door.x + (cx - hq.door.x) * pull, hq.door.y + (cy - hq.door.y) * pull - 0.5);
    const hero = v.units.find((u) => u.fam === this.sess.fam && u.hero);
    const tutorialAhead = v.chapter === 'c1' && !store.getItem('bg-tutorial-done');
    if (hero && !tutorialAhead) this.sel.add(hero.id);
  }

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
    this.renderer.sync(dt);
    this.weather(dt, v);
    this.minimap.update(dt);
    const night = isNight(v.hour);
    if (night !== this.lastNight) { this.lastNight = night; audio.setNight(night); }
    this.ambT -= dt;
    if (this.ambT <= 0) { this.ambT = 0.5; this.ambience(v); }
    this.uiT -= dt;
    if (this.uiT <= 0) { this.uiT = 0.2; this.refresh(false); }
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
      this.toast(e.text, e.urgent, e.x !== undefined ? { x: e.x, y: e.y! } : undefined, true);
    }
  }
  // ---------- the advisor: Uncle Tommaso tells you the news, one line at a time ----------
  private messages: { text: string; urgent: boolean; at?: { x: number; y: number }; when: string; read: boolean }[] = [];
  private bubbleTimer = 0;
  private logOpen = false;
  /** Show a message from the advisor. `log` = keep it in the message list (hints and errors are only shown briefly). */
  toast(text: string, urgent = false, at?: { x: number; y: number }, log = false) {
    const v = this.sess.view();
    if (log) {
      this.messages.unshift({ text, urgent, at, when: `Day ${v.day}, ${clock(v.hour)}`, read: this.logOpen });
      if (this.messages.length > 60) this.messages.pop();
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
    log.innerHTML = `<div class="adv-head"><b>${who}</b><span class="mute"> · what I'm hearing</span><button class="x" data-adv="close">×</button></div>
      ${this.messages.length ? this.messages.map((m, i) => `<div class="adv-msg ${m.urgent ? 'urgent' : ''} ${m.at ? 'jumpable' : ''}" data-adv-i="${i}"><small>${esc(m.when)}</small>${m.at ? '<span class="jump">◎</span>' : ''}${esc(m.text)}</div>`).join('') : '<p class="mute">Nothing yet. Quiet streets make me nervous.</p>'}`;
  }
  private toggleLog(open = !this.logOpen) {
    this.logOpen = open;
    if (open) for (const m of this.messages) m.read = true;
    $('#adv-bubble', this.root).className = '';
    this.renderLog();
  }
  private cmd(c: Command) {
    if (c.c === 'move' || c.c === 'act' || c.c === 'attack') { this.ordersGiven++; if (touchUi()) this.barSlim = true; }
    const err = this.sess.command(c);
    if (err) this.toast(err, false, undefined, false);
    else if (c.c === 'drive' || c.c === 'route') audio.engine(0.55);
    else audio.click();
    this.refresh(true);
    return err;
  }

  // ---------- map input ----------
  private mine(u: Unit) { return u.fam === this.sess.fam; }
  private selectedUnits(): Unit[] {
    const v = this.sess.view();
    return [...this.sel].map((id) => v.units.find((u) => u.id === id)).filter((u): u is Unit => !!u);
  }
  private onTap(x: number, y: number, shift: boolean) {
    audio.unlock();
    // an open message log closes on any tap on the map
    if (this.logOpen) { this.toggleLog(false); return; }
    // playing on the map folds the lesson card and clears the advisor's remark
    if (this.tutStep >= 0 && !this.tutMini && performance.now() - this.tutShownAt > 3000) this.tutMini = true;
    $('#adv-bubble', this.root).className = '';
    const hit = this.renderer.pick(x, y);
    const v = this.sess.view();
    // a tap beside the command wheel only closes it
    if (this.wheelAt && this.selBuilding >= 0 && !this.cardFull && !(hit.k === 'building' && hit.b.id !== this.selBuilding)) {
      this.selBuilding = -1; this.wheelAt = null; this.refresh(true); return;
    }
    if (this.mode === 'tail') {
      if (hit.k === 'unit' && !this.mine(hit.u)) { this.cmd({ c: 'tail', units: [...this.sel], target: hit.u.id }); this.toast(`Tailing ${hit.u.name}. They hold fire and keep their distance.`); this.setMode('none'); }
      else this.toast('Tap the rival to shadow.');
      return;
    }
    if (this.mode === 'guard') {
      const t = hit.k === 'building' ? hit.b.door : hit.k === 'unit' ? hit.u : hit.k === 'vehicle' ? hit.v : hit.k === 'drop' ? hit.d : hit;
      this.cmd({ c: 'guard', units: [...this.sel], x: t.x, y: t.y });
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
      } else if (this.sel.size) {
        this.cmd({ c: 'attack', units: [...this.sel], target: u.id });
        this.toast(u.cop ? 'Shooting at a cop? That will bring the whole precinct.' : `Go get ${u.name}!`);
      } else {
        const f = v.families[u.fam];
        this.toast(`${u.name} — ${u.cop ? 'Port Halloran Police' : f?.name ?? ''}${u.boss ? ` (${u.role})` : ''} · ${WEAPONS[u.weapon].name}`, false, { x: u.x, y: u.y });
      }
      this.refresh(true);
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
      this.refresh(true);
      return;
    }
    if (hit.k === 'building') {
      this.selBuilding = this.selBuilding === hit.b.id ? -1 : hit.b.id;
      this.wheelAt = touchUi() && this.sel.size ? { x, y } : null;
      this.cardFull = false;
      this.refresh(true);
      return;
    }
    // ground
    this.selBuilding = -1;
    if (this.selVehicle >= 0) { this.cmd({ c: 'drive', v: this.selVehicle, x: hit.x, y: hit.y }); return; }
    if (this.sel.size) { this.cmd({ c: 'move', units: [...this.sel], x: hit.x, y: hit.y }); return; }
    this.refresh(true);
  }
  /** Right click / long press: do the obvious thing. */
  private onSecondary(x: number, y: number) {
    audio.unlock();
    const hit = this.renderer.pick(x, y);
    if (hit.k === 'building' && this.sel.size) {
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
    this.refresh(true);
  }
  private multi = false;
  private patrolPts: { x: number; y: number }[] = [];
  private lastCard = { id: -1, t: 0 };
  private paperTab = 'news';

  /** The row of gang cards along the top of the map. */
  private cards(v: ViewState) {
    const fam = v.families[this.sess.fam];
    const crew = v.units.filter((u) => u.fam === this.sess.fam && !u.cop && !u.guard && u.loc !== 'dead' && u.loc !== 'held');
    // lieutenants first, their men right after them, then everyone else
    const order: Unit[] = [];
    for (const u of crew.filter((x) => x.hero)) order.push(u);
    for (const u of crew.filter((x) => !x.hero && x.leader < 0)) order.push(u);
    const out: Unit[] = [];
    for (const u of order) { out.push(u); for (const m of crew.filter((x) => x.leader === u.id)) out.push(m); }
    for (const u of crew) if (!out.includes(u)) out.push(u);
    const html = out.map((u) => {
      const custom = packPortrait(this.pack, u.hero && v.mode === 'campaign' ? 'nico' : u.tag || u.rosterId || 'x', u.name, true);
      const img = custom ?? portrait(u, fam.color);
      const hp = Math.max(0, u.hp / u.maxHp);
      const where = u.loc === 'jail' ? '⛓' : u.loc === 'car' ? '🚗' : u.loc === 'inside' ? '🏠' : '';
      const fighting = (u.target >= 0 && v.time - u.lastShot < 2) || v.time - u.lastHurt < 2;
      const hurt = v.time - u.lastHurt < 0.6;
      const men = crew.filter((x) => x.leader === u.id).length;
      return `<button class="card ${this.sel.has(u.id) ? 'sel' : ''} ${u.leader >= 0 ? 'follower' : ''} ${fighting ? 'fight' : ''} ${hurt ? 'hurt' : ''} ${u.loc === 'jail' ? 'jailed' : ''}" data-card="${u.id}" title="${esc(u.name)} · ${esc(u.role)}">
        <img src="${img}" alt=""><span class="nm">${esc(u.name.split(' ')[0])}</span>
        <span class="hp"><i style="width:${hp * 100}%;background:${hp > 0.4 ? '#7be08f' : '#ff6b5a'}"></i></span>
        ${where ? `<span class="wh">${where}</span>` : ''}${men ? `<span class="lt">👑${men}</span>` : ''}${u.sp ? '<span class="spdot"></span>' : ''}
      </button>`;
    }).join('');
    setHtml($('#cards', this.root), html);
  }
  private startPatrol() {
    if (this.patrolPts.length < 2) { this.toast('Tap at least two spots for a patrol.'); return; }
    this.cmd({ c: 'patrol', units: [...this.sel], pts: this.patrolPts });
    this.patrolPts = [];
    this.setMode('none');
  }
  private setMode(m: Mode) {
    if (m !== 'patrol') this.patrolPts = m === 'none' ? [] : this.patrolPts;
    this.mode = m;
    const hint = $('#modehint', this.root);
    if (m === 'patrol' || m === 'guard' || m === 'tail') {
      const t = m === 'patrol' ? `Patrol: tap ${this.patrolPts.length ? 'the next spot' : 'the spots to walk between'} (${this.patrolPts.length}/6). ` : m === 'guard' ? 'Guard: tap the spot or building to hold. ' : 'Tail: tap the rival to shadow. ';
      hint.innerHTML = `${esc(t)}${m === 'patrol' && this.patrolPts.length >= 2 ? '<button data-mode-go>Start patrol</button>' : ''}<button data-mode-cancel>Cancel</button>`;
      hint.style.display = 'block';
      return;
    }
    const text = m === 'kidnap' ? 'Kidnap: tap the rival to grab. One of our cars must be close by.' : m === 'routeFrom' ? 'Supply route: tap where to LOAD (your distillery, or a smugglers\' pier at night).' : m === 'routeTo' ? 'Supply route: now tap the speakeasy to deliver to.' : m === 'box' ? 'Drag a box around the people you want.' : '';
    hint.innerHTML = text ? `${esc(text)} <button data-mode-cancel>Cancel</button>` : '';
    hint.style.display = text ? 'block' : 'none';
    $$('#maptools button', this.root).forEach((b) => b.classList.toggle('on', b.dataset.tool === 'box' && m === 'box'));
  }

  private onKey = (e: KeyboardEvent) => {
    if ((e.target as HTMLElement).tagName === 'INPUT') return;
    if (e.code === 'Space') { e.preventDefault(); this.sess.togglePause(); this.refresh(true); }
    else if (e.key === '1' || e.key === '2' || e.key === '3') this.sess.setSpeed(+e.key);
    else if (e.key === 'n' || e.key === 'N') this.sess.skip();
    else if (e.key === 'a' || e.key === 'A') this.selectAll();
    else if (e.key === 'h' || e.key === 'H') this.findHero();
    else if (e.key === 'Escape' && $('#overlay', this.root).innerHTML) { $('#overlay', this.root).innerHTML = ''; if (this.sess.paused && !this.sess.isNet) this.sess.togglePause(); }
    else if (e.key === 'Escape' && this.logOpen) this.toggleLog(false);
    else if (e.key === 'Escape') { if (this.mode !== 'none') this.setMode('none'); else if (this.sel.size || this.selBuilding >= 0 || this.selVehicle >= 0) { this.sel.clear(); this.selBuilding = -1; this.selVehicle = -1; } else this.menu(); this.refresh(true); }
    const step = 60;
    if (e.key === 'ArrowLeft') this.renderer.panBy(step, 0);
    if (e.key === 'ArrowRight') this.renderer.panBy(-step, 0);
    if (e.key === 'ArrowUp') this.renderer.panBy(0, step);
    if (e.key === 'ArrowDown') this.renderer.panBy(0, -step);
    if (e.key === '+' || e.key === '=') this.renderer.zoomAt(1.15, this.app.screen.width / 2, this.app.screen.height / 2);
    if (e.key === '-') this.renderer.zoomAt(1 / 1.15, this.app.screen.width / 2, this.app.screen.height / 2);
  };
  private selectAll() {
    this.sel.clear();
    for (const u of this.sess.view().units) if (this.mine(u) && (u.loc === 'street' || u.loc === 'inside')) this.sel.add(u.id);
    this.selVehicle = -1;
    this.refresh(true);
  }
  private findHero() {
    const v = this.sess.view();
    const h = v.units.find((u) => this.mine(u) && u.hero);
    if (!h) return;
    const p = h.loc === 'car' ? v.vehicles.find((x) => x.id === h.car) ?? h : h.loc === 'inside' ? v.buildings[h.bld]?.door ?? h : h;
    this.renderer.centerOnTile(p.x, p.y);
  }

  // ---------- UI wiring ----------
  private bindUi() {
    const r = this.root;
    $('#speed', r).onclick = (e) => {
      audio.unlock();
      const b = (e.target as HTMLElement).closest('button');
      if (!b) return;
      const sp = b.dataset.sp!;
      if (sp === 'skip') this.sess.skip();
      else if (sp === '0') this.sess.togglePause();
      else this.sess.setSpeed(+sp);
      this.refresh(true);
    };
    $('#h-menu', r).onclick = () => this.menu();
    $('#maptools', r).onclick = (e) => {
      audio.unlock();
      const b = (e.target as HTMLElement).closest('button');
      if (!b) return;
      if (b.dataset.tool === 'all') this.selectAll();
      if (b.dataset.tool === 'box') this.setMode(this.mode === 'box' ? 'none' : 'box');
      if (b.dataset.tool === 'hero') this.findHero();
    };
    $('#modehint', r).onclick = (e) => {
      if ((e.target as HTMLElement).closest('[data-mode-cancel]')) this.setMode('none');
      if ((e.target as HTMLElement).closest('[data-mode-go]')) this.startPatrol();
    };
    $('#cards', r).addEventListener('click', (e) => {
      const c = (e.target as HTMLElement).closest<HTMLElement>('[data-card]');
      if (!c) return;
      audio.unlock();
      const id = +c.dataset.card!;
      const v = this.sess.view();
      const u = v.units.find((x) => x.id === id);
      if (!u) return;
      const now = performance.now();
      if (this.lastCard.id === id && now - this.lastCard.t < 350) {
        const p = u.loc === 'inside' ? v.buildings[u.bld]?.door ?? u : u.loc === 'car' ? v.vehicles.find((x) => x.id === u.car) ?? u : u;
        this.renderer.centerOnTile(p.x, p.y);
      } else if ((e as MouseEvent).shiftKey || this.multi) { if (this.sel.has(id)) this.sel.delete(id); else this.sel.add(id); }
      else {
        this.sel.clear(); this.sel.add(id);
        // picking a lieutenant picks his men too
        for (const x of v.units) if (x.leader === id && x.fam === this.sess.fam) this.sel.add(x.id);
      }
      this.lastCard = { id, t: now };
      this.selVehicle = -1;
      this.refresh(true);
    });
    $('#tabs', r).onclick = (e) => {
      const b = (e.target as HTMLElement).closest('button');
      if (!b) return;
      const same = this.tab === b.dataset.tab;
      this.tab = b.dataset.tab!;
      // on phones the panel is a bottom sheet: tapping the open tab again folds it
      this.sheetOpen = foldingSide() ? !(same && this.sheetOpen) : true;
      $$('#tabs button', r).forEach((x) => x.classList.toggle('on', x === b));
      $$('.pane', r).forEach((p) => p.classList.toggle('on', p.id === 'p-' + this.tab));
      $('#side', r).classList.toggle('open', this.sheetOpen);
      this.refresh(true);
    };
    $('#adv-face', r).onclick = () => { audio.unlock(); this.toggleLog(); };
    $('#adv-tut', r).onclick = (e) => {
      if ((e.target as HTMLElement).closest('[data-tut="skip"]')) { store.setItem('bg-tutorial-done', '1'); $('#adv-tut', r).className = ''; this.glow(null); return; }
      // the lesson folds away while you play; tap it to read it again
      this.tutMini = !this.tutMini;
    };
    $('#adv-log', r).onclick = (e) => {
      const t = e.target as HTMLElement;
      if (t.closest('[data-adv="close"]')) { this.toggleLog(false); return; }
      const i = t.closest<HTMLElement>('[data-adv-i]')?.dataset.advI;
      const m = i !== undefined ? this.messages[+i] : undefined;
      if (m?.at) { this.renderer.centerOnTile(m.at.x, m.at.y); if (innerWidth <= 820) this.toggleLog(false); }
    };
    $('#zoombtns', r).onclick = (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-z]');
      if (!b) return;
      this.renderer.zoomAt(b.dataset.z === 'in' ? 1.25 : 0.8, this.app.screen.width / 2, this.app.screen.height / 2);
    };
    $('#arrows', r).onclick = (e) => {
      const a = (e.target as HTMLElement).closest<HTMLElement>('[data-x]');
      if (a) this.renderer.centerOnTile(+a.dataset.x!, +a.dataset.y!);
    };
    const delegate = (e: Event) => this.onUiAction(e);
    $('#side', r).addEventListener('click', delegate);
    $('#selbar', r).addEventListener('click', delegate);
    $('#card', r).addEventListener('click', delegate);
    $('#wheel', r).addEventListener('click', delegate);
    $('#overlay', r).addEventListener('click', delegate);
  }

  /** How many orders the player has given: after a few the reminder line under the buttons goes away on phones. */
  private ordersGiven = 0;
  /** the lesson card is folded to one line so it does not cover the map */
  private tutMini = false;
  private tutShownAt = 0;
  /** on a phone the order bar folds to one line after an order */
  private barSlim = false;
  private barKey = '';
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
        if (this.multi || (e as MouseEvent).shiftKey || (e as MouseEvent).ctrlKey || (e as MouseEvent).metaKey) { if (this.sel.has(id)) this.sel.delete(id); else this.sel.add(id); }
        else if (this.sel.size === 1 && this.sel.has(id)) { const u = v.units.find((x) => x.id === id); if (u) { const p = u.loc === 'inside' ? v.buildings[u.bld]?.door ?? u : u; this.renderer.centerOnTile(p.x, p.y); } }
        else { this.sel.clear(); this.sel.add(id); }
        this.selVehicle = -1;
        break;
      }
      case 'seladd': if (this.sel.has(id)) this.sel.delete(id); else this.sel.add(id); break;
      case 'multi': this.multi = !this.multi; break;
      case 'selcar': this.selVehicle = id; this.sel.clear(); { const c = v.vehicles.find((x) => x.id === id); if (c) this.renderer.centerOnTile(c.x, c.y); } break;
      case 'all': this.selectAll(); return;
      case 'none': this.sel.clear(); this.selVehicle = -1; break;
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
      case 'squad': this.cmd({ c: 'lieutenant', units: [...this.sel], leader: id }); return;
      case 'unsquad': this.cmd({ c: 'lieutenant', units: [...this.sel], leader: -1 }); return;
      case 'lawyer': this.cmd({ c: 'lawyer', unit: id }); return;
      case 'rumor': this.cmd({ c: 'rumor', fam: t.dataset.v! }); return;
      case 'ptab': this.paperTab = t.dataset.v!; break;
      case 'act': this.cmd({ c: 'act', units, b: this.selBuilding, act: t.dataset.v as Act, arg: t.dataset.arg }); if (units.length) { this.selBuilding = -1; break; } return;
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
      case 'barMore': this.barSlim = !this.barSlim; break;
      case 'cardFull': this.cardFull = true; break;
      case 'walk': { const b = v.buildings[this.selBuilding]; if (b) this.cmd({ c: 'move', units, x: b.door.x, y: b.door.y }); this.selBuilding = -1; break; }
      case 'goto': { const b = v.buildings[id]; if (b) { this.renderer.centerOnTile(b.door.x, b.door.y); this.selBuilding = id; } break; }
      case 'backdrop': // only a tap outside the dialog closes it
      case 'resume': if (a === 'backdrop' && t !== e.target) return; $('#overlay', this.root).innerHTML = ''; if (this.sess.paused && !this.sess.isNet) this.sess.togglePause(); return;
      case 'quit': $('#overlay', this.root).innerHTML = ''; this.opts.onQuit(); return;
      case 'vol': return;
      case 'help': this.help(); return;
      case 'save': { const msg = this.opts.onSave?.() ?? ''; const n = document.getElementById('saveNote'); if (n) n.textContent = msg; return; }
    }
    this.refresh(true);
  }

  menu() {
    if (!this.sess.isNet && !this.sess.paused) this.sess.togglePause();
    const o = $('#overlay', this.root);
    o.innerHTML = `<div class="modal"><h2>Paused</h2>
      <p class="mute">${esc(this.opts.title)} · ${esc(this.opts.subtitle)}</p>
      <label class="slider">Effects <input type="range" min="0" max="1" step="0.05" value="${audio.volume.sfx}" data-vol="sfx"></label>
      <label class="slider">Music <input type="range" min="0" max="1" step="0.05" value="${audio.volume.music}" data-vol="music"></label>
      <div class="row-btns"><button class="btn gold" data-a="resume">Resume</button>${this.opts.onSave ? '<button class="btn" data-a="save">💾 Save game</button>' : ''}<button class="btn" data-a="help">How to play</button><button class="btn red" data-a="quit">${esc(this.opts.quitLabel)}</button></div>
      <p class="mute small center" id="saveNote">${this.opts.onSave ? 'The game also saves itself every morning and every couple of minutes.' : ''}</p></div>`;
    $$<HTMLInputElement>('input[data-vol]', o).forEach((i) => { i.oninput = () => { audio.volume[i.dataset.vol as 'sfx' | 'music'] = +i.value; audio.applyVolume(); }; });
  }
  help() {
    const o = $('#overlay', this.root);
    o.innerHTML = `<div class="modal wide"><h2>How to play</h2>${HELP_HTML}<div class="row-btns"><button class="btn gold" data-a="resume">Back to the game</button></div></div>`;
  }

  // ---------- panels ----------
  private refresh(force: boolean) {
    void force;
    if (!this.renderer) return;
    const v = this.sess.view();
    const fam = v.families[this.sess.fam];
    if (!fam) return;
    this.hud(v);
    if (this.tab === 'crew') this.crewPane(v);
    else if (this.tab === 'paper') this.paperPane(v);
    else this.goalsPane(v);
    this.selBar(v);
    this.cards(v);
    this.applyIcons();
    this.arrows(v);
    this.tutorial(v);
    this.card(v);
    const bar = $('#selbar', this.root), card = $('#card', this.root);
    card.style.bottom = bar.classList.contains('show') && card.classList.contains('show') ? `${bar.offsetHeight + 20}px` : '';
    const affordable = v.ads.filter((a) => a.fee <= fam.money).length;
    const badge = $('#adBadge', this.root);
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
      const ang = Math.atan2(p.y - sh / 2, p.x - sw / 2);
      const key = Math.round((ang / (Math.PI * 2)) * 12) % 12 + (urgent ? 100 : 0);
      const d = Math.hypot(p.x - sw / 2, p.y - sh / 2);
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
    for (const a of [...sectors.values()].slice(0, 10)) {
      const p = this.renderer.tileToScreen(a.x, a.y);
      const ang = Math.atan2(p.y - sh / 2, p.x - sw / 2);
      // where the ray from the centre leaves the view (with a margin)
      const mx = sw / 2 - 34, my = sh / 2 - 34;
      const t = Math.min(mx / Math.abs(Math.cos(ang) || 1e-6), my / Math.abs(Math.sin(ang) || 1e-6));
      const x = sw / 2 + Math.cos(ang) * t, y = sh / 2 + Math.sin(ang) * t;
      const title = a.urgent ? `${a.label} is under attack` : `${a.n} × ${a.label}`;
      html.push(`<button class="offarrow ${a.urgent ? 'urgent' : ''}" style="left:${x}px;top:${y}px;--c:${a.color}" data-x="${a.x.toFixed(2)}" data-y="${a.y.toFixed(2)}" title="${esc(title)}"><i style="transform:rotate(${ang}rad)"></i><b>${a.urgent ? '!' : a.n}</b></button>`);
    }
    setHtml(box, html.join(''));
  }

  // ---------- tutorial: Uncle Tommaso walks you through chapter 1 ----------
  private pack: Awaited<ReturnType<typeof loadArtPack>> | null = null;
  /** Puts imported icons on buttons (if there are any). */
  private applyIcons() {
    const p = this.pack;
    if (!p) return;
    const map: Record<string, string> = { retreat: 'flee', kidnap: 'kidnap', manager: 'manager', guard: 'guard', racket: 'racket', buyCar: 'car', cargo: 'cargo', driveBy: 'driveby', exit: 'exit', route: 'route', walk: 'walk', hire: 'hire', bail: 'bail', fireManager: 'fire', closeRacket: 'close', hostage: 'hostage', all: 'all', none: 'clear', multi: 'multi' };
    for (const b of $$<HTMLElement>('button:not([data-ic-done]):not(.x)', this.root)) {
      const d = b.dataset;
      const name = d.a === 'act' || d.a === 'stance' || d.a === 'hostage' ? d.v : d.a ? map[d.a] : d.tool ?? d.tab ?? (d.sp === '0' ? 'pause' : d.sp === 'skip' ? 'skip' : d.z === 'in' ? 'zoom-in' : d.z === 'out' ? 'zoom-out' : undefined);
      b.dataset.icDone = '1';
      const url = name ? p.icon(name) : null;
      if (!url) continue;
      // the picture replaces the symbol the button had (👥, ⬚, ❚❚, +, × …); words stay
      for (const n of [...b.childNodes]) {
        if (n.nodeType !== 3) continue;
        const t = (n.textContent ?? '').replace(/[\p{Extended_Pictographic}\u2190-\u21FF\u2295-\u22A0\u2300-\u23FF\u25A0-\u25FF\u2700-\u27BF\u2B00-\u2BFF\uFE0F+\u2212\u00D7]/gu, '');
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
  private tutorial(v: ViewState) {
    if (v.chapter !== 'c1' || this.sess.isNet) return;
    if (store.getItem('bg-tutorial-done')) return;
    const P = this.sess.fam;
    const mine = v.units.filter((u) => u.fam === P);
    const hq = v.buildings.find((b) => b.hqOf === P);
    const owned = v.buildings.filter((b) => b.owner === P && b.type !== 'hq').length;
    const steps: { text: string; glow?: string; done: () => boolean }[] = [
      { text: 'Nico, listen to your uncle. First, tap yourself: the man in the pale hat outside the bakery. Or tap your name in the Crew list.', done: () => mine.some((u) => u.hero && this.sel.has(u.id)) },
      { text: 'Good. Now tap one of the little shops next door, the ones with striped awnings, and press Extort. A polite visit; they will pay.', done: () => mine.some((u) => (u.order.k === 'goto' && u.order.act === 'extort') || u.task?.k === 'extort') || owned > 0 },
      { text: 'Charm makes them pay faster. Bring the whole family: press 👥 All, then send them to other shops.', glow: '[data-tool="all"]', done: () => this.sel.size >= 2 },
      { text: 'Waiting costs nothing but time. Press 2× or 3× up top to hurry the day along.', glow: '#speed', done: () => this.sess.speed >= 2 || this.sess.skipping },
      { text: 'Every shop pays by the hour while it is open. Take four of them. Need more hands? The Herald tab has men looking for work.', glow: '#tabs [data-tab="paper"]', done: () => owned >= 4 || v.hour >= 18.5 },
      { text: 'Night is coming, and the Doyles with it. Select everyone, tap the Corrado Bakery and press "Go inside / guard".', glow: '#maptools', done: () => !!hq && mine.filter((u) => u.loc === 'inside' && u.bld === hq.id).length >= 2 },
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
      if (this.tutStep >= steps.length) { store.setItem('bg-tutorial-done', '1'); $('#adv-tut', this.root).className = ''; this.glow(null); return; }
      audio.click();
    }
    const cur = steps[this.tutStep];
    const el2 = $('#adv-tut', this.root);
    el2.className = 'show' + (this.tutMini ? ' mini' : '');
    setHtml(el2, `<small>Lesson ${this.tutStep + 1} of ${steps.length}<span class="fold">${this.tutMini ? 'Tap to read ▾' : 'Hide ▴'}</span></small>${esc(this.opts.names ? this.opts.names(cur.text) : cur.text)}<button class="skip" data-tut="skip">Skip the lessons</button>`);
    this.glow(cur.glow ?? null);
  }
  private glowSel: string | null = null;
  private glow(sel: string | null) {
    if (sel === this.glowSel) return;
    if (this.glowSel) $$(this.glowSel, this.root).forEach((e) => e.classList.remove('tut-glow'));
    this.glowSel = sel;
    if (sel) $$(sel, this.root).forEach((e) => e.classList.add('tut-glow'));
  }

  private hud(v: ViewState) {
    const r = this.root;
    const fam = v.families[this.sess.fam];
    let inc = 0;
    for (const b of v.buildings) if (b.owner === fam.id && !b.burned) {
      inc += BTYPES[b.type].income * (b.size === 6 ? 1.6 : 1) * (b.manager ? 1 + b.manager.skill * 0.08 : 1);
      if (b.racket && b.shut <= 0 && b.manager) inc += RACKETS[b.racket].income;
    }
    let wages = 0;
    for (const u of v.units) if (u.fam === fam.id && (u.loc === 'street' || u.loc === 'inside' || u.loc === 'car')) wages += u.wage;
    for (const b of v.buildings) if (b.owner === fam.id && b.manager) wages += b.manager.wage;
    const net = inc - wages;
    $('#h-cash b', r).textContent = money(fam.money);
    const ib = $('#h-inc b', r);
    ib.textContent = (net >= 0 ? '+' : '') + money(net);
    ib.style.color = net >= 0 ? '#c9e8d6' : '#ff8a7a';
    const night = isNight(v.hour);
    $('#h-time small', r).textContent = `Day ${v.day}${v.timeLimitDay ? '/' + v.timeLimitDay : ''} ${night ? '☾' : '☀'}`;
    $('#h-time b', r).textContent = clock(v.hour);
    ($('#h-time i', r) as HTMLElement).style.width = (v.hour / 24) * 100 + '%';
    const mh = v.units.filter((u) => u.fam === fam.id && (u.loc === 'street' || u.loc === 'car')).reduce((a, u) => Math.max(a, u.heat), 0);
    $('#h-heat b', r).textContent = String(Math.round(mh));
    ($('#h-heat b', r) as HTMLElement).style.color = mh >= 50 ? '#ff7a6a' : '';
    ($('#h-heat i', r) as HTMLElement).style.width = mh + '%';
    const lvl = repLevel(fam.rep);
    $('#h-rep b', r).textContent = lvl.name.replace('Pillar of the community', 'Pillar');
    ($('#h-rep', r) as HTMLElement).title = `Standing with the public: ${Math.round(fam.rep)}. ${lvl.desc}`;
    const ri = $('#h-rep i', r) as HTMLElement;
    ri.style.width = Math.abs(fam.rep) / 2 + '%';
    ri.style.marginLeft = fam.rep >= 0 ? '50%' : 50 - Math.abs(fam.rep) / 2 + '%';
    ri.style.background = fam.rep >= 0 ? '#7be08f' : '#e0505f';
    $('#h-time small', r).textContent += v.rain ? ' ☂' : '';
    const sp = this.sess.paused ? '0' : this.sess.skipping ? 'skip' : String(this.sess.speed);
    $$('#speed button', r).forEach((b) => b.classList.toggle('on', b.dataset.sp === sp));
    ($('#speed .skip', r) as HTMLElement).title = night ? 'Skip to dawn (N)' : 'Skip to dusk (N)';
    const head = v.news[0];
    if (head && head.text !== this.lastNews) {
      if (head.big && this.lastNews) audio.news();
      this.lastNews = head.text;
      const s = $('#ticker span', r);
      s.textContent = head.text;
      s.classList.remove('flash'); void s.offsetWidth; s.classList.add('flash');
    }
    r.classList.toggle('paused', this.sess.paused);
    r.classList.toggle('night', nightFactor(v.hour) > 0.5);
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

  private crewPane(v: ViewState) {
    const crew = v.units.filter((u) => u.fam === this.sess.fam && u.loc !== 'dead' && !u.cop && u.loc !== 'held');
    const fam = v.families[this.sess.fam];
    const rows = crew.map((u) => {
      const st = this.status(u, v);
      if (u.loc === 'jail') {
        const fixer = crew.some((x) => x.spec === 'fixer' && x.loc !== 'jail');
        const bail = Math.round(u.bail * (fixer ? 0.5 : 1));
        const t = u.trial;
        if (t && t.releaseDay) return `<div class="row jail"><div class="dot cop"></div><div class="info"><b>${esc(u.name)}</b><span class="role">${esc(u.role)}</span><div class="stats">Sentenced · out on day ${t.releaseDay}. A fixer or a bribed judge can still get him out.</div></div></div>`;
        const lawyerCost = 150 + u.level * 30;
        const trialTxt = t ? `Trial day ${t.day}, 10:00 · ${Math.round(Math.max(0, t.risk - (t.lawyer ? 0.25 : 0)) * 100)}% guilty${t.lawyer ? ' · lawyer hired' : ''}` : '';
        return `<div class="row jail"><div class="dot cop"></div><div class="info"><b>${esc(u.name)}</b><span class="role">${esc(u.role)}</span><div class="stats">Bail ${money(bail)}${fixer ? ' (fixer discount)' : ''}<br>${trialTxt}</div>${t && !t.lawyer ? `<button class="mini" data-a="lawyer" data-id="${u.id}" ${fam.money < lawyerCost ? 'disabled' : ''}>Hire a lawyer ${money(lawyerCost)}</button>` : ''}</div><button class="btn gold" data-a="bail" data-id="${u.id}" ${fam.money < bail ? 'disabled' : ''}>Bail</button></div>`;
      }
      const sel = this.sel.has(u.id);
      const spec = u.spec !== 'none' ? `<span class="spec">${SPEC_INFO[u.spec].name}</span>` : '';
      const skill = sel && u.sp > 0 ? `<div class="sp">Skill points: ${u.sp} ${(['muscle', 'aim', 'charm', 'stealth'] as StatKey[]).map((k) => `<button class="mini" data-a="skill" data-id="${u.id}" data-stat="${k}">+${statIcons[k]}</button>`).join('')}</div>` : '';
      return `<div class="row ${sel ? 'sel' : ''}" data-a="sel" data-id="${u.id}">
        <div class="dot" style="background:${fam.color}${u.hero ? ';box-shadow:0 0 0 2px #ffd36b' : ''}"></div>
        <div class="info"><b>${esc(u.name)}</b><span class="role">${esc(u.role)} · L${u.level}</span>${spec}
          <div class="stats">${statStars(u.stats)}<br>${WEAPONS[u.weapon].name}${u.wage ? ` · ${money(u.wage)}/day` : ''}${u.sp && !sel ? ` · <span class="gold">+${u.sp} SP</span>` : ''}${u.leader >= 0 ? ` · ↳ ${esc(v.units.find((x) => x.id === u.leader)?.name.split(' ')[0] ?? '')}` : ''}${crew.some((x) => x.leader === u.id) ? ` · 👑 ${crew.filter((x) => x.leader === u.id).length} men` : ''}</div>
          <div class="bars"><i style="width:${(100 * u.hp) / u.maxHp}%"></i></div><div class="bars heat"><i style="width:${u.heat}%"></i></div>${skill}
        </div>
        <div class="st">${st}${u.stance !== 'defensive' ? `<br><small>${u.stance}</small>` : ''}</div>
        ${sel && this.sel.size === 1 && !u.hero && !u.guard ? `<button class="x mini" title="Fire" data-a="fire" data-id="${u.id}">✕</button>` : ''}
      </div>`;
    }).join('');
    const cars = v.vehicles.filter((c) => c.fam === this.sess.fam && !c.dead).map((c) => `<div class="row car ${this.selVehicle === c.id ? 'sel' : ''}" data-a="selcar" data-id="${c.id}"><div class="dot carico">🚗</div><div class="info"><b>${esc(c.name)}</b><div class="stats">${c.seats.length}/${VEHICLES[c.model].seats} aboard · cargo ${c.cargo}/${VEHICLES[c.model].cargo}${c.route ? ' · on supply route' : ''}</div><div class="bars"><i style="width:${(100 * c.hp) / c.maxHp}%"></i></div></div></div>`).join('');
    const hostages = v.units.filter((u) => u.loc === 'held' && u.heldBy === this.sess.fam).map((u) => `<div class="row"><div class="dot" style="background:${v.families[u.fam]?.color ?? '#888'}"></div><div class="info"><b>${esc(u.name)}</b><span class="role">Hostage</span><div class="acts"><button class="mini" data-a="hostage" data-v="interrogate" data-id="${u.id}">Interrogate</button><button class="mini" data-a="hostage" data-v="ransom" data-id="${u.id}">Ransom</button><button class="mini" data-a="hostage" data-v="release" data-id="${u.id}">Release</button></div></div></div>`).join('');
    setHtml($('#p-crew', this.root), `<div class="crewHead"><button class="btn" data-a="all">Select all</button><button class="btn ${this.multi ? 'gold' : ''}" data-a="multi" title="Tap several people to add them">Multi-select</button><button class="btn" data-a="none">Clear</button></div>
      ${rows}
      ${cars ? `<h4 class="sub">Cars</h4>${cars}` : ''}
      ${hostages ? `<h4 class="sub">In the cellar</h4>${hostages}` : ''}
      <p class="hint">Tap people to select them, then tap a building or a spot on the map. Tap a rival to attack. Right-click or long-press does the obvious thing. ${statIcons.muscle} Muscle: health and muscling in · ${statIcons.aim} Aim: hitting the target · ${statIcons.charm} Charm: extortion and deals · ${statIcons.stealth} Stealth: less heat, harder to spot. Select several and press 👑 to put them under a lieutenant.</p>`);
  }

  private paperPane(v: ViewState) {
    const fam = v.families[this.sess.fam];
    const tabs: [string, string][] = [['news', 'Headlines'], ['trials', 'Trials'], ['obits', 'Obituaries'], ['wanted', 'Most Wanted'], ['money', 'Finances'], ['rumors', 'Rumours'], ['ads', 'Help Wanted']];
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
        const rivals = v.order.map((id) => v.families[id]).filter((f) => f && f.id !== this.sess.fam && !f.eliminated);
        body = `<p>A few dollars in the right pocket and the street talks: where their boss is, how many men they have out. Their people show on your map for six hours.</p>` +
          rivals.map((f) => `<div class="news"><span class="dot" style="background:${f.color}"></span><b>${esc(f.name)}</b><div class="ptools"><button data-a="rumor" data-v="${f.id}" ${fam.money < cost ? 'disabled' : ''}>Ask around ${money(cost)}</button></div></div>`).join('');
        break;
      }
      default:
        body = `<div class="adsHead">Help Wanted · Situations</div>` + (v.ads.length ? v.ads.map((a) => `<div class="ad"><b>${esc(a.name)}</b> — <i>${esc(a.role)}</i><div>${esc(a.blurb)}</div>
        <div class="s">${statStars(a.stats)}<br>${WEAPONS[a.weapon].name} · Wage ${money(a.wage)}/day${a.spec !== 'none' ? `<br><i>${esc(SPEC_INFO[a.spec].ability)}</i>` : ''}</div>
        <button data-a="hire" data-ad="${a.id}" ${fam.money < a.fee ? 'disabled' : ''}>Hire for ${money(a.fee)}</button></div>`).join('') : '<p class="center"><i>No new notices today. Check tomorrow\'s edition.</i></p>') +
          `<p class="small">Managers are hired straight from each building's menu. Guns are sold at the pawn shop.</p>`;
    }
    setHtml($('#p-paper', this.root), `<div class="paper"><div class="mast"><h2>The Halloran Herald</h2><small>Port Halloran · Day ${v.day} · Two cents</small></div>${nav}${body}</div>`);
  }

  private goalsPane(v: ViewState) {
    let html = `<h3 class="ctitle">${esc(this.opts.title)}</h3><p class="mute">${esc(this.opts.subtitle)}</p>`;
    if (v.mode === 'turf') {
      const fams = v.order.map((id) => v.families[id]).filter(Boolean);
      html += fams.map((f) => {
        const n = v.buildings.filter((b) => b.owner === f.id).length;
        return `<div class="mis ${f.eliminated ? 'done' : ''} ${f.id === this.sess.fam ? 'cur' : ''}"><h4 style="color:${f.color}">${esc(f.name)}${f.human ? '' : ' (AI)'}</h4><p>${f.eliminated ? 'Finished.' : `${n} buildings · ~${money(f.money)}`}</p></div>`;
      }).join('');
      html += `<p class="hint">Take your rivals' headquarters or kill their Don to knock them out. ${v.timeLimitDay ? `When day ${v.timeLimitDay} ends, the richest family wins.` : ''} You only see what your people can see.</p>`;
    } else {
      html += v.objectives.map((o) => {
        const locked = o.after && !v.objectives.find((x) => x.id === o.after)?.done;
        return `<div class="mis ${o.done ? 'done' : ''} ${o.failed ? 'failed' : ''} ${!o.done && !locked ? 'cur' : ''}"><p class="goal">${o.done ? '✓' : o.failed ? '✕' : locked ? '…' : '▸'} ${esc(locked ? 'Not yet' : o.text)}${o.progress && !o.done && !locked ? ` <span class="prog">${esc(o.progress)}</span>` : ''}</p>${o.optional ? '<small>Optional</small>' : ''}</div>`;
      }).join('');
      if (this.opts.tip) html += `<p class="hint">💡 ${esc(this.opts.tip)}</p>`;
      { const f = v.families[this.sess.fam]; const l = repLevel(f.rep); html += `<div class="mis"><h4>Your name on the street: ${esc(l.name)} (${Math.round(f.rep)})</h4><p>${esc(l.desc)} Buying, running clean businesses and donating to the church raise it; muscle, fire, bank jobs and dead policemen lower it.</p></div>`; }
      html += `<p class="hint">${esc((this.opts.names ?? ((x: string) => x))('Keep Nico alive and hold your headquarters. If either is lost, the chapter is lost.'))}</p>`;
    }
    setHtml($('#p-goals', this.root), html);
  }

  private selBar(v: ViewState) {
    const bar = $('#selbar', this.root);
    if (this.selVehicle >= 0) {
      const c = v.vehicles.find((x) => x.id === this.selVehicle);
      if (!c) { setHtml(bar, ''); bar.classList.remove('show'); return; }
      const def = VEHICLES[c.model];
      const names = c.seats.map((id) => v.units.find((u) => u.id === id)).filter(Boolean).map((u) => esc(u!.name.split(' ')[0])).join(', ');
      setHtml(bar, `<div class="selhead"><b>🚗 ${esc(c.name)}</b> <span class="mute">${c.seats.length}/${def.seats} · cargo ${c.cargo}/${def.cargo} · HP ${Math.ceil(c.hp)}/${c.maxHp}</span><div class="mute small">${names || 'Empty: select crew and tap the car to get in.'}</div></div>
        <div class="acts">
          <button class="btn ${c.driveBy ? 'gold' : ''}" data-a="driveBy" data-v="${c.driveBy ? 0 : 1}" title="Passengers shoot from the windows">Drive-by ${c.driveBy ? 'ON' : 'OFF'}</button>
          <button class="btn" data-a="exit">Everyone out</button>
          ${c.route ? '<button class="btn" data-a="stopRoute">Stop route</button>' : '<button class="btn" data-a="route" title="Loop between a distillery or pier and a speakeasy">Supply route…</button>'}
        </div><button class="x" data-a="none" title="Deselect (Esc)">×</button><div class="hint">Tap the <b>street</b> to drive there · a <b>building</b> to load or unload</div>`);
      bar.classList.add('show');
      return;
    }
    const us = this.selectedUnits();
    if (!us.length) {
      const showHint = this.selBuilding < 0 && this.mode === 'none' && !store.getItem('bg-has-selected') && !$('#adv-tut', this.root).classList.contains('show');
      setHtml(bar, showHint ? '<div class="hint idle">👆 Tap one of your gangsters (portraits top left) to give orders</div>' : '');
      bar.classList.toggle('show', showHint);
      bar.classList.toggle('idle', showHint);
      return;
    }
    bar.classList.remove('idle');
    if (!store.getItem('bg-has-selected')) store.setItem('bg-has-selected', '1');
    const key = us.map((u) => u.id).join(',');
    if (key !== this.barKey) { this.barKey = key; this.barSlim = false; }
    const stance = us.every((u) => u.stance === us[0].stance) ? us[0].stance : '';
    const retreat = us.every((u) => u.retreat);
    const specs = [...new Set(us.map((u) => u.spec).filter((s) => s !== 'none'))];
    // squads: the most senior selected man leads the rest
    let squadBtn = '';
    const lead = us.slice().sort((a, b) => (b.hero ? 99 : b.level) - (a.hero ? 99 : a.level))[0];
    if (us.length >= 2 && lead && (lead.level >= 2 || lead.hero) && us.some((u) => u.id !== lead.id && u.leader !== lead.id)) squadBtn = `<button class="btn gold" data-a="squad" data-id="${lead.id}" title="The others follow ${esc(lead.name)} and fight alongside him">👑 Squad under ${esc(lead.name.split(' ')[0])}</button>`;
    else if (us.some((u) => u.leader >= 0)) squadBtn = `<button class="btn" data-a="unsquad" title="They work on their own again">Leave squad</button>`;
    else if (us.length >= 2) squadBtn = `<span class="mute small">A lieutenant needs level 2.</span>`;
    const title = us.length === 1 ? `${esc(us[0].name)} <span class="mute">· ${esc(us[0].role)} · L${us[0].level} · ${WEAPONS[us[0].weapon].name}</span> ${statStars(us[0].stats)}` : `${us.length} selected <span class="mute">· ${us.map((u) => esc(u.name.split(' ')[0])).join(', ')}</span>`;
    setHtml(bar, `<div class="selhead"><b>${title}</b>${specs.length ? `<div class="mute small">${specs.map((s) => esc(SPEC_INFO[s].ability)).join(' ')}</div>` : ''}</div>
      <button class="more" data-a="barMore">${this.barSlim ? 'Orders ▴' : '▾'}</button>
      <button class="x" data-a="none" title="Deselect (Esc)">×</button>
      <div class="acts"><span class="lbl">Stance</span>
        <div class="seg" title="Aggression">${STANCES.map((s) => `<button class="${stance === s.k ? 'on' : ''}" data-a="stance" data-v="${s.k}" title="${esc(s.hint)}">${s.label}</button>`).join('')}</div>
        <button class="btn ${retreat ? 'gold' : ''}" data-a="retreat" data-v="${retreat ? 0 : 1}" title="Fall back to the nearest of our buildings below 30% health">Flee<span class="long"> when hurt</span> ${retreat ? 'ON' : 'OFF'}</button>
      </div>
      <div class="acts"><span class="lbl">Orders</span>
        <button class="btn" data-a="patrol" title="Walk a loop between spots you tap, fighting what comes along">Patrol…</button>
        <button class="btn" data-a="guardHere" title="Hold a spot or a door and fight anyone who comes close">Guard…</button>
        <button class="btn" data-a="tail" title="Shadow a rival without being seen and report where he goes">Tail…</button>
        <button class="btn red" data-a="kidnap" title="Grab a rival and drive him to our headquarters">Kidnap…</button>
        ${squadBtn}
      </div>
      <div class="hint">Tap a <b>building</b> for jobs · the <b>street</b> to walk there · a <b>rival</b> to attack</div>`);
    bar.classList.toggle('learned', this.ordersGiven >= 3);
    bar.classList.toggle('slim', this.barSlim);
    bar.classList.add('show');
  }

  private card(v: ViewState) {
    const card = $('#card', this.root);
    const b = v.buildings[this.selBuilding];
    this.root.classList.toggle('has-card', !!b);
    if (!b) { setHtml(card, ''); card.classList.remove('show'); const w = $('#wheel', this.root); setHtml(w, ''); w.classList.remove('show'); this.wheelAt = null; return; }
    const fam = v.families[this.sess.fam];
    const def = BTYPES[b.type];
    const us = this.selectedUnits().filter((u) => u.loc !== 'jail');
    const own = b.owner === this.sess.fam;
    const owner = b.type === 'precinct' || b.type === 'cityhall' || b.type === 'courthouse' ? 'City of Port Halloran' : b.owner ? v.families[b.owner]?.name ?? 'Rivals' : b.burned ? 'Burned out' : def.business ? 'Independent — nobody\'s paying for protection' : '';
    const open = isOpen(v.hour), night = isNight(v.hour);
    const inside = v.units.filter((u) => u.loc === 'inside' && u.bld === b.id && u.fam === this.sess.fam);
    const meta: string[] = [esc(b.street), esc(owner)];
    if (def.income && !b.burned) meta.push(`${money(def.income * (b.size === 6 ? 1.6 : 1))}/day`);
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
      if (def.business && !own && !b.burned && b.type !== 'hq' && !b.owner) acts.push(`<button class="btn gold" data-a="act" data-v="extort" ${disabled(open)} title="Quiet. Faster with Charm. Shops are open 8:00–20:00.">Extort${n}${open ? '' : ' (closed)'}</button>`);
      if (def.business && !own && !b.burned) acts.push(`<button class="btn red" data-a="act" data-v="takeover" title="Loud. Faster with Muscle. Clear out any defenders first.">Muscle in${n}</button>`);
      if (!b.owner && def.price) acts.push(`<button class="btn" data-a="act" data-v="buy" ${disabled(open && fam.money >= b.price)}>${b.burned ? 'Rebuild' : 'Buy'} ~${money(b.price * (b.burned ? 1.2 : 1) * (fam.payroll.hall > 0 ? 0.7 : 1))}</button>`);
      if (b.type === 'church') acts.push(`<button class="btn gold" data-a="act" data-v="donate" title="Improves your standing with ordinary people">Donate $250 to the parish</button>`);
      if (b.type === 'precinct' || b.type === 'cityhall' || b.type === 'courthouse') {
        const o = OFFICIALS[b.type];
        acts.push(`<button class="btn gold" data-a="act" data-v="bribe" title="${esc(o.effect)}">Bribe the ${o.who} ~${money(o.cost)}</button>`);
        if (b.type === 'precinct' && has('fixer')) acts.push(`<button class="btn" data-a="act" data-v="spring">Spring someone (fixer)</button>`);
      }
      if (has('safecracker') && ((b.type === 'bank') || (own && b.safe > 0 && !b.cracked))) acts.push(`<button class="btn gold" data-a="act" data-v="crack" ${disabled(b.type !== 'bank' || night)}>Crack the safe${b.type === 'bank' && !night ? ' (night only)' : ''}</button>`);
      if (has('arsonist') && !own && def.business && b.type !== 'hq' && !b.burned) acts.push(`<button class="btn red" data-a="act" data-v="torch">Torch it 🔥</button>`);
      if (has('cardsharp') && (b.type === 'casino' || b.type === 'club' || b.racket === 'gambling')) acts.push(`<button class="btn gold" data-a="act" data-v="cards">Play cards 🃏</button>`);
      if (b.type === 'pawn' && (!b.owner || own)) acts.push(`<div class="guns">${WEAPON_LIST.map((w: WeaponId) => { const p = Math.round(WEAPONS[w].price * (own ? 0.5 : 1)); return `<button class="mini" data-a="act" data-v="arm" data-arg="${w}" ${fam.money < p ? 'disabled' : ''} title="${esc(WEAPONS[w].desc)}">${WEAPONS[w].name} ${money(p)}</button>`; }).join('')}</div>`);
    }
    if (this.selVehicle >= 0) {
      if ((own && b.racket === 'still') || (b.type === 'pier' && (!b.owner || own)) || (b.type === 'landing' && b.stock > 0)) acts.push(`<button class="btn" data-a="cargo" data-v="load">Load crates here</button>`);
      if (own && b.racket === 'speakeasy') acts.push(`<button class="btn" data-a="cargo" data-v="unload">Unload crates here</button>`);
    }
    let extra = '';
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
    if (!us.length && !own && !extra) acts.push('<div class="hint">Select crew first, then choose what to do here.</div>');
    const title = b.type === 'hq' ? `★ ${esc(b.name)}` : `${def.icon} ${esc(b.name)}`;
    const wheel = $('#wheel', this.root);
    const wheelActs = acts.filter((h) => h.startsWith('<button'));
    if (this.wheelAt && !this.cardFull && us.length && wheelActs.length) {
      const items = [...wheelActs.slice(0, 7), `<button class="btn more" data-a="cardFull" title="Everything about this place">ⓘ ${esc(b.name.length > 14 ? def.name : b.name)}</button>`];
      const vw = $('#view', this.root).clientWidth, vh = $('#view', this.root).clientHeight;
      const R = Math.min(92, Math.max(70, 26 + items.length * 10));
      const cx = Math.min(vw - R * 1.45 - 58, Math.max(R * 1.45 + 58, this.wheelAt.x)), cy = Math.min(vh - R - 26, Math.max(R + 26, this.wheelAt.y));
      setHtml(wheel, `<div class="hub" style="left:${cx}px;top:${cy}px"></div>` + items.map((h, i) => {
        const a = -Math.PI / 2 + (i / items.length) * Math.PI * 2;
        return h.replace('<button class="btn', `<button style="left:${Math.round(cx + Math.cos(a) * R * 1.45)}px;top:${Math.round(cy + Math.sin(a) * R)}px" class="wbtn btn`);
      }).join(''));
      wheel.classList.add('show');
      card.classList.remove('show');
      return;
    }
    setHtml(wheel, ''); wheel.classList.remove('show');
    setHtml(card, `<button class="x" data-a="closeCard">×</button><h3>${title}</h3><div class="meta">${meta.join(' · ')}</div>${prog}<div class="acts">${acts.join('')}</div>${extra}`);
    card.classList.add('show');
  }

  destroy() {
    this.destroyed = true;
    removeEventListener('keydown', this.onKey);
    removeEventListener('resize', this.onResize);
    audio.stopMusic();
    audio.silenceAmbience();
    try { this.input?.destroy(); this.minimap?.destroy(); this.renderer?.destroy(); this.app.destroy(true, { children: true }); } catch { /* ignore */ }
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
<li><b>Select</b>: tap one of your gangsters (or a row in the Crew tab). <b>Multi-select</b>, <b>👥 All</b> or <b>⬚ Box</b> select several at once.</li>
<li><b>Move</b>: tap the street. <b>Attack</b>: tap a rival. <b>Buildings</b>: tap one to open its menu: extort, muscle in, buy, bribe, hire a manager, open a racket, buy cars or guns.</li>
<li><b>Right-click</b> (PC) or <b>long-press</b> (mobile) does the obvious thing: walk there, go inside, muscle in.</li>
<li><b>Aggression</b>: <i>Passive</i> holds fire and stays unnoticed, <i>Defend</i> shoots back, <i>Attack</i> opens fire on any rival and chases them. <i>Flee when hurt</i> sends them back to safety at low health. Weapon range and Aim decide who wins a shootout; standing next to a wall gives cover.</li>
<li><b>Cars</b>: select crew and tap your car to get in, then select the car and tap the map to drive. Passengers shoot from the windows (drive-by). Trucks carry liquor crates, and a <i>supply route</i> keeps them moving on their own.</li>
<li><b>Money</b>: legal shops pay by day (8:00–20:00). Rackets behind a front pay at night, and every racket needs a manager. Speakeasies need crates from a distillery or the smugglers' pier.</li>
<li><b>Heat</b>: gunfire and crime build heat. From 50 the police hunt that person. Bribe officials, lay low inside a building, or pay bail when someone is arrested.</li>
<li><b>Specialists</b>: the safecracker robs banks and safes, the arsonist burns buildings, the hitman kills unseen, the card sharp wins money and rumours, the fixer gets people out of jail and gets better prices.</li>
<li><b>Time</b>: pause (Space), 1×/2×/3× (keys 1–3) and ⏭ to skip to dusk or dawn. The skip stops by itself if trouble starts.</li>
<li><b>Map</b>: drag to pan, pinch or scroll to zoom, and tap the minimap to jump.</li>
</ul>`;

export type { Hit };
