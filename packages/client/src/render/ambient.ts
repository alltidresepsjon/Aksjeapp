// Cosmetic city life: pedestrians on the sidewalks and traffic on the streets.
// Purely client-side; they scatter when shots are fired.

import { PathFinder, mustYield, type MapData, type Pt, nightFactor } from '@bg/shared';

/** A car the city traffic must not drive through (the gangs' own cars). */
export interface CarObstacle { id: number; x: number; y: number; face: number; moving: boolean }

export interface Walker { id: number; x: number; y: number; path: Pt[]; face: number; look: number; speed: number; wait: number; panic: number; car: boolean; dir: number; moving: boolean }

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
    return { id: -1 - this.n++, x: p.x, y: p.y, path: [], face: 1, look: Math.floor(Math.random() * 8), speed: car ? 3 + Math.random() * 1.5 : 0.7 + Math.random() * 0.5, wait: Math.random() * 3, panic: 0, car, dir: 0, moving: false };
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
    const traffic: CarObstacle[] = [...cars, ...this.walkers.filter((w) => w.car).map((w) => ({ id: w.id, x: w.x, y: w.y, face: w.dir, moving: w.path.length > 0 }))];
    for (const w of this.walkers) {
      if (!this.active(w)) continue;
      if (w.panic > 0) w.panic -= dt;
      w.moving = false;
      if (!w.path.length) {
        w.wait -= dt;
        if (w.wait > 0) continue;
        // fewer people out at night
        if (!w.car && Math.random() < night * 0.5) { w.wait = 4; continue; }
        const t = w.car ? this.laneTarget() : this.randomRoad();
        w.path = w.car ? this.roads.findRoad(w, t) : this.pf.find(w, t);
        w.wait = w.car ? 0.5 : 1 + Math.random() * 6;
        continue;
      }
      if (w.car) {
        // wait behind other cars; give up on a long jam and pick another destination
        const blocked = traffic.some((o) => o.id !== w.id && mustYield(w, w.dir, o, o.face, o.moving));
        if (blocked) {
          w.wait -= dt;
          if (w.wait < -4) { w.path = []; w.wait = 1; }
          continue;
        }
        if (w.wait < 0) w.wait = 0;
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
