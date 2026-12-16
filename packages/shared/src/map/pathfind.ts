// A* path finding on the walkable tile grid, with line-of-sight smoothing.

import { PERIOD, ROAD, TILE_LOT, TILE_ROAD } from '../constants';
import type { Pt } from '../types';
import { walkable, type MapData } from './mapgen';

class Heap {
  items: number[] = [];
  pri: number[] = [];
  push(item: number, p: number) {
    const a = this.items, q = this.pri;
    a.push(item); q.push(p);
    let i = a.length - 1;
    while (i > 0) {
      const par = (i - 1) >> 1;
      if (q[par] <= q[i]) break;
      [a[par], a[i]] = [a[i], a[par]];
      [q[par], q[i]] = [q[i], q[par]];
      i = par;
    }
  }
  pop(): number {
    const a = this.items, q = this.pri;
    const top = a[0];
    const li = a.pop()!, lp = q.pop()!;
    if (a.length) {
      a[0] = li; q[0] = lp;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1, r = l + 1;
        let m = i;
        if (l < a.length && q[l] < q[m]) m = l;
        if (r < a.length && q[r] < q[m]) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]];
        [q[m], q[i]] = [q[i], q[m]];
        i = m;
      }
    }
    return top;
  }
  get size() { return this.items.length; }
}

export class PathFinder {
  map: MapData;
  walk: Uint8Array;
  /** Walkable ignoring locked districts. */
  private base: Uint8Array;
  /** Open district mask in force (-1: everything open). */
  openMask = -1;
  private g: Float32Array;
  private from: Int32Array;
  private seen: Uint32Array;
  private stamp = 0;

  constructor(map: MapData) {
    this.map = map;
    const n = map.w * map.h;
    this.walk = new Uint8Array(n);
    for (let i = 0; i < n; i++) this.walk[i] = walkable(map.tiles[i]) ? 1 : 0;
    this.base = this.walk.slice();
    this.g = new Float32Array(n);
    this.from = new Int32Array(n);
    this.seen = new Uint32Array(n);
  }

  /**
   * Locks every tile no open district touches: nobody walks, drives, spawns or routes through a locked district.
   * Streets on the border of an open district stay open from both sides.
   */
  /** Takes the current walk grid as the unlocked base (after changing walk by hand). */
  rebase() { this.base = this.walk.slice(); }
  setOpen(mask: number) {
    this.openMask = mask;
    const dm = this.map.dmask;
    for (let i = 0; i < this.walk.length; i++) this.walk[i] = this.base[i] && (mask === -1 || !dm.length || (dm[i] & mask) !== 0) ? 1 : 0;
  }
  /** True when the tile is in (or on the edge of) an open district. */
  tileOpen(tx: number, ty: number): boolean {
    const dm = this.map.dmask;
    if (this.openMask === -1 || !dm.length) return true;
    if (tx < 0 || ty < 0 || tx >= this.map.w || ty >= this.map.h) return false;
    return (dm[ty * this.map.w + tx] & this.openMask) !== 0;
  }

  isWalk(tx: number, ty: number): boolean {
    if (tx < 0 || ty < 0 || tx >= this.map.w || ty >= this.map.h) return false;
    return this.walk[ty * this.map.w + tx] === 1;
  }

  /** Nearest walkable tile centre to a point. */
  nearestWalkable(p: Pt): Pt {
    const tx = Math.floor(p.x), ty = Math.floor(p.y);
    if (this.isWalk(tx, ty)) return p;
    for (let r = 1; r < 12; r++) {
      let best: Pt | null = null, bd = 1e9;
      for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        if (!this.isWalk(tx + dx, ty + dy)) continue;
        const c = { x: tx + dx + 0.5, y: ty + dy + 0.5 };
        const d = Math.hypot(c.x - p.x, c.y - p.y);
        if (d < bd) { bd = d; best = c; }
      }
      if (best) return best;
    }
    return p;
  }

  /** Straight walkable line between two points (used for smoothing). */
  clearLine(a: Pt, b: Pt): boolean {
    const d = Math.hypot(b.x - a.x, b.y - a.y);
    const steps = Math.ceil(d / 0.2);
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t;
      // keep a small margin from walls so units do not clip corners
      for (const [ox, oy] of [[0.18, 0.18], [-0.18, 0.18], [0.18, -0.18], [-0.18, -0.18]]) {
        if (!this.isWalk(Math.floor(x + ox), Math.floor(y + oy))) return false;
      }
    }
    return true;
  }

  find(start: Pt, goal: Pt): Pt[] {
    const { w } = this.map;
    const s = this.nearestWalkable(start);
    const gl = this.nearestWalkable(goal);
    const sx = Math.floor(s.x), sy = Math.floor(s.y), gx = Math.floor(gl.x), gy = Math.floor(gl.y);
    if (sx === gx && sy === gy) return [this.isWalk(Math.floor(goal.x), Math.floor(goal.y)) ? { x: goal.x, y: goal.y } : gl];
    this.stamp++;
    const stamp = this.stamp;
    const heap = new Heap();
    const si = sy * w + sx, gi = gy * w + gx;
    this.g[si] = 0; this.from[si] = -1; this.seen[si] = stamp;
    heap.push(si, 0);
    const h = (i: number) => {
      const x = i % w, y = (i / w) | 0;
      const dx = Math.abs(x - gx), dy = Math.abs(y - gy);
      return Math.max(dx, dy) + 0.414 * Math.min(dx, dy);
    };
    let found = false;
    let iter = 0;
    while (heap.size && iter++ < 20000) {
      const cur = heap.pop();
      if (cur === gi) { found = true; break; }
      const cx = cur % w, cy = (cur / w) | 0;
      const cg = this.g[cur];
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const nx = cx + dx, ny = cy + dy;
        if (!this.isWalk(nx, ny)) continue;
        if (dx && dy && (!this.isWalk(cx + dx, cy) || !this.isWalk(cx, cy + dy))) continue;
        const ni = ny * w + nx;
        const ng = cg + (dx && dy ? 1.414 : 1);
        if (this.seen[ni] === stamp && this.g[ni] <= ng) continue;
        this.seen[ni] = stamp; this.g[ni] = ng; this.from[ni] = cur;
        heap.push(ni, ng + h(ni));
      }
    }
    if (!found) return [];
    const cells: Pt[] = [];
    for (let i = gi; i !== -1; i = this.from[i]) cells.push({ x: (i % w) + 0.5, y: ((i / w) | 0) + 0.5 });
    cells.reverse();
    const endPt = this.isWalk(Math.floor(goal.x), Math.floor(goal.y)) ? { x: goal.x, y: goal.y } : gl;
    cells[cells.length - 1] = endPt;
    // string pulling
    const out: Pt[] = [];
    let anchor: Pt = start;
    let i = 0;
    while (i < cells.length) {
      let j = cells.length - 1;
      while (j > i && !this.clearLine(anchor, cells[j])) j--;
      out.push(cells[j]);
      anchor = cells[j];
      i = j + 1;
    }
    return out;
  }

  /** True for a road tile inside a crossing: road runs on through it both along x and along y. */
  junction(x: number, y: number): boolean {
    const { w, h, tiles } = this.map;
    const road = (a: number, b: number) => a >= 0 && b >= 0 && a < w && b < h && tiles[b * w + a] === TILE_ROAD;
    if (!road(x, y)) return false;
    let hx = 1, vy = 1;
    for (let k = 1; k <= 2; k++) { if (road(x - k, y)) hx++; else break; }
    for (let k = 1; k <= 2; k++) { if (road(x + k, y)) hx++; else break; }
    for (let k = 1; k <= 2; k++) { if (road(x, y - k)) vy++; else break; }
    for (let k = 1; k <= 2; k++) { if (road(x, y + k)) vy++; else break; }
    return hx >= 3 && vy >= 3;
  }

  /** Lane line (x for a run along y, y for a run along x) for a car heading d through road tile t: the right-hand lane of a two-lane street, the tile itself on a one-lane stretch. */
  laneAt(d: number, tx: number, ty: number): number {
    const { w, h, tiles } = this.map;
    const road = (a: number, b: number) => a >= 0 && b >= 0 && a < w && b < h && tiles[b * w + a] === TILE_ROAD;
    const horiz = d % 2 === 0;
    const c = horiz ? ty : tx;
    const off = ((c % PERIOD) + PERIOD) % PERIOD;
    if (off >= ROAD) return c + 0.5;
    const band = c - off;
    const both = horiz ? road(tx, band) && road(tx, band + 1) : road(band, ty) && road(band + 1, ty);
    if (!both) return c + 0.5;
    // heading +x: right is +y; -x: -y; +y: right is -x; -y: +x
    const right = d === 0 || d === 3 ? 1 : 0;
    return band + right + 0.5;
  }

  /**
   * A route for a car: only on road tiles, straight along the streets with as few turns as possible, driving in
   * the right-hand lane. Turns only inside crossings, never doubles back on the spot (a U-turn inside a crossing is
   * a last resort), and never leaves the road: no road route gives an empty list, not a footpath.
   * `head` (0..3: +x, +y, -x, -y) is the way the car points now: the route starts that way.
   * `ahead` keeps the first turn at least that many tiles in front of the car (it needs room to turn).
   * Returns the lane points: where the lane changes and the corners; the last one is the stop.
   */
  findRoad(start: Pt, goal: Pt, head?: number, ahead = 0, avoid?: Set<number>): Pt[] {
    const { w, h, tiles } = this.map;
    const road = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && tiles[y * w + x] === TILE_ROAD && this.walk[y * w + x] === 1 && !avoid?.has(y * w + x);
    const snap = (p: Pt): { x: number; y: number } | null => {
      const tx = Math.floor(p.x), ty = Math.floor(p.y);
      if (road(tx, ty)) return { x: tx, y: ty };
      let best: { x: number; y: number } | null = null, bd = 1e9;
      for (let r = 1; r <= 3 && !best; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
        if (!road(tx + dx, ty + dy)) continue;
        const d = Math.hypot(tx + dx + 0.5 - p.x, ty + dy + 0.5 - p.y);
        if (d < bd) { bd = d; best = { x: tx + dx, y: ty + dy }; }
      }
      return best;
    };
    const s = snap(start), g = snap(goal);
    if (!s || !g) return [];
    const D = [[1, 0], [0, 1], [-1, 0], [0, -1]];
    // tiles on the starting straight that are too close for a first turn
    const noTurn = new Set<number>();
    if (head !== undefined && ahead > 0) {
      for (let k = 0; k <= Math.ceil(ahead); k++) {
        const x = s.x + D[head][0] * k, y = s.y + D[head][1] * k;
        const along = head % 2 === 0 ? (x + 0.5 - start.x) * D[head][0] : (y + 0.5 - start.y) * D[head][1];
        if (along < ahead) noTurn.add(y * w + x);
      }
    }
    // the goal on the start tile, straight ahead: no search needed
    if (s.x === g.x && s.y === g.y && head !== undefined) {
      const along = head % 2 === 0 ? (goal.x - start.x) * D[head][0] : (goal.y - start.y) * D[head][1];
      if (along > 0.3) { const L = this.laneAt(head, s.x, s.y); return [head % 2 === 0 ? { x: goal.x, y: L } : { x: L, y: goal.y }]; }
    } else if (s.x === g.x && s.y === g.y) return [{ x: goal.x, y: goal.y }];
    // Dijkstra over (tile, heading, turned-here): turning costs extra, only crossings allow turns, and a second
    // turn in a row (a U-turn in the crossing) costs a lot
    const n = w * h * 8;
    const cost = new Float32Array(n).fill(Infinity);
    const prev = new Int32Array(n).fill(-1);
    const heap = new Heap();
    const si = s.y * w + s.x;
    for (let d = 0; d < 4; d++) {
      if (head !== undefined && d !== head) continue;
      const i = (si * 4 + d) * 2; cost[i] = 0; heap.push(i, 0);
    }
    let end = -1, iter = 0;
    while (heap.size && iter++ < 120000) {
      const cur = heap.pop();
      const c = cost[cur];
      const tf = cur & 1, cd = (cur >> 1) % 4, cell = (cur >> 1) >> 2;
      const cx = cell % w, cy = (cell / w) | 0;
      if (cx === g.x && cy === g.y && c > 0) { end = cur; break; }
      const canTurn = this.junction(cx, cy) && !noTurn.has(cell);
      for (let d = 0; d < 4; d++) {
        if (d === (cd + 2) % 4) continue;
        const turn = d !== cd;
        if (turn && !canTurn) continue;
        const nx = cx + D[d][0], ny = cy + D[d][1];
        if (!road(nx, ny)) continue;
        const ni = (((ny * w + nx) * 4 + d) << 1) | (turn ? 1 : 0);
        const nc = c + 1 + (turn ? 2.5 + (tf ? 14 : 0) : 0);
        if (nc < cost[ni]) { cost[ni] = nc; prev[ni] = cur; heap.push(ni, nc); }
      }
    }
    if (end < 0) return [];
    const steps: { x: number; y: number; d: number }[] = [];
    for (let i = end; i !== -1; i = prev[i]) { const cell = (i >> 1) >> 2; steps.push({ x: cell % w, y: (cell / w) | 0, d: (i >> 1) % 4 }); }
    steps.reverse();
    // the start tile carries the starting heading; the moves into each next tile carry theirs
    const out: Pt[] = [];
    const push = (p: Pt) => { const l = out[out.length - 1]; if (!l || Math.abs(l.x - p.x) > 1e-6 || Math.abs(l.y - p.y) > 1e-6) out.push(p); };
    let d = steps.length > 1 ? steps[1].d : steps[0].d;
    let L = this.laneAt(d, steps[0].x, steps[0].y);
    for (let k = 1; k < steps.length; k++) {
      const st = steps[k];
      if (st.d !== d) {
        // a corner where the old lane meets the new one
        const nl = this.laneAt(st.d, st.x, st.y);
        push(d % 2 === 0 ? { x: nl, y: L } : { x: L, y: nl });
        d = st.d; L = nl;
        continue;
      }
      const nl = this.laneAt(d, st.x, st.y);
      if (Math.abs(nl - L) > 1e-6) {
        // the lane moves over (a one-lane stretch): drift across over one tile
        const a0 = d % 2 === 0 ? st.x + 0.5 - D[d][0] * 1 : st.y + 0.5 - D[d][1] * 1;
        push(d % 2 === 0 ? { x: a0 - D[d][0] * 0.5, y: L } : { x: L, y: a0 - D[d][1] * 0.5 });
        push(d % 2 === 0 ? { x: st.x + 0.5, y: nl } : { x: nl, y: st.y + 0.5 });
        L = nl;
      }
    }
    push(d % 2 === 0 ? { x: goal.x, y: L } : { x: L, y: goal.y });
    return out;
  }

  /** Line of sight for shooting: blocked by buildings only. */
  sight(a: Pt, b: Pt): boolean {
    const d = Math.hypot(b.x - a.x, b.y - a.y);
    const steps = Math.ceil(d / 0.25);
    const { w, h, tiles } = this.map;
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const tx = Math.floor(a.x + (b.x - a.x) * t), ty = Math.floor(a.y + (b.y - a.y) * t);
      if (tx < 0 || ty < 0 || tx >= w || ty >= h) return false;
      if (tiles[ty * w + tx] === TILE_LOT) return false;
    }
    return true;
  }

  /** How much cover a spot gives: walls next to you. 0..0.5 */
  cover(p: Pt): number {
    const tx = Math.floor(p.x), ty = Math.floor(p.y);
    let n = 0;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const x = tx + dx, y = ty + dy;
      if (x >= 0 && y >= 0 && x < this.map.w && y < this.map.h && this.map.tiles[y * this.map.w + x] === TILE_LOT) n++;
    }
    return Math.min(0.45, n * 0.25);
  }
}
