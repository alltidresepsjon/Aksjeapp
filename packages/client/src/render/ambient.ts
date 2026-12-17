// Cosmetic city life: pedestrians on the sidewalks and traffic on the streets.
// Purely client-side; they scatter when shots are fired.

import { CAR_SPEC, PathFinder, curveSpeed, angleFace, bodyCentre, buildTrack, poseAt, type MapData, type Pt, type Track, nightFactor } from '@bg/shared';

const CIV = CAR_SPEC.taxi;

/** A car the city traffic must not drive through (the gangs' own cars). */
export interface CarObstacle { id: number; x: number; y: number; face: number; moving: boolean; h?: number }

export interface Walker { id: number; x: number; y: number; path: Pt[]; face: number; look: number; speed: number; wait: number; panic: number; car: boolean; dir: number; moving: boolean;
  /** cars: the body's world heading, speed, the track being driven and how far along it */
  h?: number; v?: number; tr?: Track; s?: number }

/** City life is made within NEAR tiles of the camera and dropped beyond FAR. */
const NEAR = 20, FAR = 32;

export class Ambient {
  walkers: Walker[] = [];
  private pf: PathFinder;
  private roads: PathFinder;
  private n = 0;
  constructor(private map: MapData, people = 26, cars = 7) {
    this.pf = new PathFinder(map);
    this.roads = new PathFinder(map);
    for (let i = 0; i < map.tiles.length; i++) if (map.tiles[i] !== 0) this.roads.walk[i] = 0;
    this.roads.rebase();
    for (let i = 0; i < people; i++) this.walkers.push(this.spawn(false));
    for (let i = 0; i < cars; i++) this.walkers.push(this.spawn(true));
  }
  /** Where the camera is: city life happens around it (the city is too big to fill everywhere). */
  private focus: Pt | null = null;
  private open = -1;
  /** Follows the camera and keeps people out of districts that are not open yet. */
  setFocus(p: Pt, open: number) {
    this.focus = p;
    if (open !== this.open) { this.open = open; this.pf.setOpen(open); this.roads.setOpen(open); for (const w of this.walkers) w.path = []; }
    // anyone who drifted far from the camera (or into a closed district) comes back nearby
    for (let i = 0; i < this.walkers.length; i++) {
      const w = this.walkers[i];
      if (Math.hypot(w.x - p.x, w.y - p.y) > FAR || !this.pf.tileOpen(Math.floor(w.x), Math.floor(w.y))) {
        const fresh = this.spawn(w.car);
        fresh.id = w.id;
        this.walkers[i] = fresh;
      }
    }
  }
  private randomRoad(): Pt {
    const f = this.focus;
    for (let k = 0; k < 50; k++) {
      const x = f ? Math.floor(f.x + (Math.random() - 0.5) * NEAR * 2) : Math.floor(Math.random() * this.map.w);
      const y = f ? Math.floor(f.y + (Math.random() - 0.5) * NEAR * 2) : Math.floor(Math.random() * this.map.h);
      if (x < 0 || y < 0 || x >= this.map.w || y >= this.map.h) continue;
      if (this.pf.isWalk(x, y)) return { x: x + 0.5, y: y + 0.5 };
    }
    return { x: 1, y: 1 };
  }
  private laneTarget(): Pt {
    // traffic keeps to road centre lines
    const p = this.randomRoad();
    const k = 8;
    if (Math.random() < 0.5) return { x: p.x, y: Math.round((p.y - 1) / k) * k + 1 + (Math.random() < 0.5 ? -0.45 : 0.45) };
    return { x: Math.round((p.x - 1) / k) * k + 1 + (Math.random() < 0.5 ? -0.45 : 0.45), y: p.y };
  }
  private spawn(car: boolean): Walker {
    const p = car ? this.laneTarget() : this.randomRoad();
    const w: Walker = { id: -1 - this.n++, x: p.x, y: p.y, path: [], face: 1, look: Math.floor(Math.random() * 8), speed: car ? 3 + Math.random() * 1.5 : 0.7 + Math.random() * 0.5, wait: Math.random() * 3, panic: 0, car, dir: 0, moving: false };
    if (car) {
      // parked along its lane: lanes on rows run ±x, lanes on columns ±y, keeping to the right
      const fx = Math.abs(p.y - 1 - Math.round((p.y - 1) / 8) * 8) < 0.6;
      const right = fx ? p.y > Math.round((p.y - 1) / 8) * 8 + 1 : p.x < Math.round((p.x - 1) / 8) * 8 + 1;
      w.h = fx ? (right ? 0 : Math.PI) : (right ? -Math.PI / 2 : Math.PI / 2);
      w.dir = angleFace(w.h); w.v = 0;
    }
    return w;
  }
  /** A city car sets off from where it stands along a smooth lane track (the same geometry as the gangs' cars). */
  private plan(w: Walker, t: Pt) {
    const h = w.h ?? 0;
    const rear = { x: w.x - Math.cos(h) * CIV.rc, y: w.y - Math.sin(h) * CIV.rc, h };
    let pts = this.roads.findRoad(rear, t, angleFace(h), (w.v ?? 0) > 0.2 ? 1.2 : 0);
    if (!pts.length) return;
    w.path = pts;
    w.tr = buildTrack(rear, pts, CIV);
    w.s = 0;
  }
  private drive(w: Walker, dt: number, traffic: CarObstacle[]) {
    const tr = w.tr;
    if (!tr) { w.path = []; return; }
    const vmax = w.speed, a = (1.4722 * vmax) / CIV.t90, b = vmax / CIV.tStop;
    const v0 = w.v ?? 0, s = w.s ?? 0;
    let lim = Math.min(vmax, Math.sqrt(2 * b * Math.max(0, tr.len - s)));
    for (const bd of tr.bends) if (bd.s1 > s) {
      const vb = curveSpeed(CIV, bd.r);
      lim = Math.min(lim, bd.s0 <= s ? vb : Math.sqrt(vb * vb + 2 * b * (bd.s0 - s)));
    }
    // keep a gap to anything ahead in roughly this lane (the gangs' cars and other city cars)
    const h = w.h ?? 0, ch = Math.cos(h), sh = Math.sin(h);
    for (const o of traffic) {
      if (o.id === w.id) continue;
      const dx = o.x - w.x, dy = o.y - w.y;
      const along = dx * ch + dy * sh, side = Math.abs(-dx * sh + dy * ch);
      if (along <= 0.2 || along > 4 || side > 0.5) continue;
      const gap = along - CIV.len - 0.25;
      lim = Math.min(lim, gap <= 0 ? 0 : Math.sqrt(2 * b * gap));
    }
    let v = lim > v0 ? Math.min(lim, v0 + a * dt) : Math.max(lim, v0 - b * 2 * dt);
    if (v < 0.05 && lim < 0.05) v = 0;
    w.v = v;
    if (v === 0) {
      // stuck behind something: after a while pick somewhere else to go (from where it stands)
      w.wait -= dt;
      if (w.wait < -4) { w.path = []; w.tr = undefined; w.wait = 1; }
      return;
    }
    if (w.wait < 0) w.wait = 0;
    const ns = Math.min(tr.len, s + v * dt);
    w.s = ns;
    const p = poseAt(tr, ns);
    const c = bodyCentre(p, CIV);
    w.x = c.x; w.y = c.y; w.h = p.h;
    w.dir = angleFace(p.h);
    w.face = Math.cos(p.h) - Math.sin(p.h) >= 0 ? 1 : -1;
    w.moving = true;
    if (ns >= tr.len - 1e-3) { w.path = []; w.tr = undefined; w.v = 0; }
  }
  scare(x: number, y: number) {
    for (const w of this.walkers) {
      if (w.car) continue;
      const d = Math.hypot(w.x - x, w.y - y);
      if (d < 7) {
        w.panic = 6;
        const ax = w.x + (w.x - x) / Math.max(0.5, d) * 6, ay = w.y + (w.y - y) / Math.max(0.5, d) * 6;
        w.path = this.pf.find(w, { x: ax, y: ay });
      }
    }
  }
  /** Calm city: a third of the passers-by and traffic (weaker phones, or the player asks for less movement). */
  calm = false;
  active(w: Walker) { return !this.calm || w.id % 3 === 0; }
  update(dt: number, hour: number, cars: CarObstacle[] = []) {
    const night = nightFactor(hour);
    const traffic: CarObstacle[] = [...cars, ...this.walkers.filter((w) => w.car).map((w) => ({ id: w.id, x: w.x, y: w.y, face: w.dir, moving: w.path.length > 0, h: w.h }))];
    for (const w of this.walkers) {
      if (!this.active(w)) continue;
      if (w.panic > 0) w.panic -= dt;
      w.moving = false;
      // the gangs' cars are real and do not see city traffic: a city car in the way turns off and is gone
      if (w.car && cars.some((o) => Math.hypot(o.x - w.x, o.y - w.y) < 1.25)) { const f = this.spawn(true); f.id = w.id; Object.assign(w, f); continue; }
      if (!w.path.length) {
        w.wait -= dt;
        if (w.wait > 0) continue;
        // fewer people out at night
        if (!w.car && Math.random() < night * 0.5) { w.wait = 4; continue; }
        const t = w.car ? this.laneTarget() : this.randomRoad();
        if (w.car) { this.plan(w, t); w.wait = 0.5; continue; }
        w.path = this.pf.find(w, t);
        w.wait = 1 + Math.random() * 6;
        continue;
      }
      if (w.car) {
        // the gangs' cars are real and do not see city traffic: a city car in the way turns off and is gone
        this.drive(w, dt, traffic); continue;
      }
      let step = w.speed * (w.panic > 0 ? 2.4 : 1) * dt;
      while (step > 0 && w.path.length) {
        const p = w.path[0];
        const dx = p.x - w.x, dy = p.y - w.y, d = Math.hypot(dx, dy);
        if (d > 1e-4) {
          w.face = dx - dy >= 0 ? 1 : -1;
          w.dir = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 0 : 2) : dy > 0 ? 1 : 3;
        }
        if (d <= step) { w.x = p.x; w.y = p.y; w.path.shift(); step -= d; }
        else { w.x += (dx / d) * step; w.y += (dy / d) * step; step = 0; }
        w.moving = true;
      }
    }
  }
}
