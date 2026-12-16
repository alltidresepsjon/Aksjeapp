// Runs the simulation in the browser (campaign).

import { DT, HOUR, type Command, type MapData, type ViewState, type World } from '@bg/shared';
import type { Session } from './Session';

export class LocalSession implements Session {
  readonly isNet = false;
  readonly fam = 'P';
  readonly map: MapData;
  speed = 1;
  paused = false;
  skipping = false;
  private acc = 0;
  private skipUntil = 0;
  private skipInterrupt = 0;
  private visCache: Uint8Array | null = null;
  private visTick = -1;
  /** car poses before the last tick: id → [x, y, heading] */
  private prevCar = new Map<number, [number, number, number]>();
  private carTick = -1;

  constructor(public world: World) {
    this.map = world.map;
  }
  view(): ViewState { return this.world.s; }
  vis(): Uint8Array | null {
    if (!this.world.s.fog) return null;
    if (this.visTick !== this.world.s.tick) {
      if (this.visCache === null || this.world.s.tick - this.visTick >= 2 || this.visTick < 0) {
        this.visCache = this.world.visibility(this.fam);
        this.visTick = this.world.s.tick;
      }
    }
    return this.visCache;
  }
  lerpPos(_id: number, x: number, y: number) { return { x, y }; }
  lerpCar(id: number, x: number, y: number, h: number) {
    const a = this.prevCar.get(id);
    if (!a || this.carTick !== this.world.s.tick || this.skipping) return { x, y, h };
    if (Math.hypot(x - a[0], y - a[1]) > 2) return { x, y, h };
    const t = Math.max(0, Math.min(1, this.acc / DT));
    const dh = Math.atan2(Math.sin(h - a[2]), Math.cos(h - a[2]));
    return { x: a[0] + (x - a[0]) * t, y: a[1] + (y - a[1]) * t, h: a[2] + dh * t };
  }
  private snapCars() {
    const m = this.prevCar;
    m.clear();
    for (const v of this.world.s.vehicles) m.set(v.id, [v.x, v.y, v.hd ?? (v.face < 0 ? 0 : v.face) * Math.PI / 2]);
  }
  command(cmd: Command): string | null { return this.world.command(this.fam, cmd); }
  setSpeed(n: number) { this.speed = n; this.paused = false; this.skipping = false; }
  togglePause() { this.paused = !this.paused; this.skipping = false; }
  /** Fast-forward to the next dusk (20:00) or dawn (6:00), stopping early if something happens. */
  skip() {
    const s = this.world.s;
    if (this.skipping) { this.skipping = false; return; }
    const night = s.hour >= 20 || s.hour < 6;
    const abs = this.world.absHour();
    let target = Math.floor(abs / 24) * 24 + (night ? 6 : 20);
    if (target <= abs) target += 24;
    if (night && s.hour >= 20) target = Math.floor(abs / 24) * 24 + 24 + 6;
    this.skipUntil = target;
    this.skipInterrupt = s.interrupt;
    this.skipping = true;
    this.paused = false;
  }
  update(dtReal: number) {
    const w = this.world;
    if (this.paused || w.s.result) return;
    if (this.skipping) {
      for (let i = 0; i < 14; i++) {
        w.tick();
        if (w.absHour() >= this.skipUntil || w.s.interrupt !== this.skipInterrupt || w.s.result) { this.skipping = false; break; }
      }
      return;
    }
    this.acc += Math.min(0.1, dtReal) * this.speed;
    let n = 0;
    while (this.acc >= DT && n < 12) { this.snapCars(); w.tick(); this.acc -= DT; n++; }
    if (n) this.carTick = w.s.tick;
    void HOUR;
  }
  destroy() {}
}
