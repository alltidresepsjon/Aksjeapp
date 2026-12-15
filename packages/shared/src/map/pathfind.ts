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

  /**
   * A route for a car: only on road tiles, straight along the streets with as few turns as possible,
   * driving in the right-hand lane. Returns the corner points. Falls back to find() off the street grid.
   */
  findRoad(start: Pt, goal: Pt): Pt[] {
    const { w, h, tiles } = this.map;
    const road = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && tiles[y * w + x] === TILE_ROAD && this.walk[y * w + x] === 1;
    const snap = (p: Pt): Pt | null => {
      const tx = Math.floor(p.x), ty = Math.floor(p.y);
      if (road(tx, ty)) return { x: tx, y: ty };
      for (let r = 1; r <= 3; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (road(tx + dx, ty + dy)) return { x: tx + dx, y: ty + dy };
      return null;
    };
    const s = snap(start), g = snap(goal);
    if (!s || !g) return this.find(start, goal);
    if (s.x === g.x && s.y === g.y) return [{ x: goal.x, y: goal.y }];
    // Dijkstra over (tile, heading) so that turning costs extra: cars keep to one lane and turn at crossings
    const D = [[1, 0], [0, 1], [-1, 0], [0, -1]];
    const n = w * h * 4;
    const cost = new Float32Array(n).fill(Infinity);
    const prev = new Int32Array(n).fill(-1);
    const heap = new Heap();
    for (let d = 0; d < 4; d++) { const i = (s.y * w + s.x) * 4 + d; cost[i] = 0; heap.push(i, 0); }
    let end = -1, iter = 0;
    while (heap.size && iter++ < 60000) {
      const cur = heap.pop();
      const c = cost[cur];
      const cell = (cur / 4) | 0, cd = cur % 4;
      const cx = cell % w, cy = (cell / w) | 0;
      if (cx === g.x && cy === g.y) { end = cur; break; }
      for (let d = 0; d < 4; d++) {
        if (d === (cd + 2) % 4 && c > 0) continue; // no U-turns mid-route
        const nx = cx + D[d][0], ny = cy + D[d][1];
        if (!road(nx, ny)) continue;
        const ni = (ny * w + nx) * 4 + d;
        const nc = c + 1 + (d !== cd && c > 0 ? 2.5 : 0);
        if (nc < cost[ni]) { cost[ni] = nc; prev[ni] = cur; heap.push(ni, nc); }
      }
    }
    if (end < 0) return this.find(start, goal);
    const steps: { x: number; y: number; d: number }[] = [];
    for (let i = end; i !== -1 && prev[i] !== -1; i = prev[i]) { const cell = (i / 4) | 0; steps.push({ x: cell % w, y: (cell / w) | 0, d: i % 4 }); }
    steps.reverse();
    // straight runs between turns
    const runs: { d: number; to: { x: number; y: number } }[] = [];
    for (const st of steps) {
      const last = runs[runs.length - 1];
      if (last && last.d === st.d) last.to = st; else runs.push({ d: st.d, to: st });
    }
    // lane line for a run: on a standard two-tile street, the tile on the driver's right; otherwise the tile itself
    const lane = (d: number, t: { x: number; y: number }) => {
      const horiz = d % 2 === 0;
      const c = horiz ? t.y : t.x;
      const off = ((c % PERIOD) + PERIOD) % PERIOD;
      if (off >= ROAD) return c + 0.5;
      const band = c - off; // first tile of the street
      // heading +x: right is +y; -x: -y; +y: right is -x; -y: +x
      const right = d === 0 || d === 3 ? 1 : 0;
      return band + right + 0.5;
    };
    const out: Pt[] = [];
    const L = runs.map((r) => lane(r.d, r.to));
    // leave the kerb a little way down the first run, not sideways
    const r0 = runs[0];
    const along0 = r0.d % 2 === 0 ? start.x + D[r0.d][0] * 0.9 : start.y + D[r0.d][1] * 0.9;
    for (let k = 0; k < runs.length; k++) {
      const r = runs[k], horiz = r.d % 2 === 0;
      if (k === 0) {
        const endAlong = runs.length > 1 ? (horiz ? L[1] : L[1]) : (horiz ? goal.x : goal.y);
        const a = (endAlong - along0) * D[r.d][horiz ? 0 : 1] > 0 ? along0 : horiz ? start.x : start.y;
        out.push(horiz ? { x: a, y: L[0] } : { x: L[0], y: a });
      }
      if (k < runs.length - 1) {
        // the corner where this lane meets the next one
        out.push(horiz ? { x: L[k + 1], y: L[k] } : { x: L[k], y: L[k + 1] });
      } else {
        out.push(horiz ? { x: goal.x, y: L[k] } : { x: L[k], y: goal.y });
      }
    }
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
