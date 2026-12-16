// Shared set-up for the driving tests and their debug runs.
import { CAR_SPEC, DT, activateChapter, soldierInit, corners, newCity, overlap, type Vehicle, type World } from '../src';

/** A quiet chapter-1 city: no rival gangs and no cars, so each test places exactly what it needs. */
export function city(seed = 5) {
  const w = newCity(seed);
  activateChapter(w);
  w.s.vehicles = [];
  for (const u of w.s.units) if (u.fam !== 'P') u.loc = 'dead';
  // enough drivers for a queue of five
  const home = w.byTag('foundry.hq')[0];
  for (let i = 0; i < 4; i++) w.addUnit(soldierInit(w.rng, 'P', 2, 3), w.pf.nearestWalkable(home.door));
  return w;
}
export const crew = (w: World) => w.s.units.filter((u) => u.fam === 'P' && u.loc === 'street');
export const road = (w: World, x: number, y: number) => {
  const tx = Math.floor(x), ty = Math.floor(y);
  return tx >= 0 && ty >= 0 && tx < w.map.w && ty < w.map.h && w.map.tiles[ty * w.map.w + tx] === 0;
};
/** A car with a driver, pointing along `h` (radians, map space). */
export function car(w: World, model: Vehicle['model'], x: number, y: number, h: number, driver?: number) {
  const v = w.addVehicle('P', model, { x, y });
  v.hd = h; v.face = ((Math.round(h / (Math.PI / 2)) % 4) + 4) % 4;
  const d = driver !== undefined ? w.unit(driver)! : crew(w).find((u) => u.loc === 'street')!;
  w.board(d, v);
  return v;
}
export const spec = (v: Vehicle) => CAR_SPEC[v.model];
/** The whole body (shrunk by a hair) stands on road tiles. */
export const onRoad = (w: World, v: Vehicle) => corners(v, v.hd!, spec(v), -0.02).every((c) => road(w, c.x, c.y));
export const anyOverlap = (w: World) => {
  const vs = w.s.vehicles.filter((v) => !v.dead);
  for (let i = 0; i < vs.length; i++) for (let j = i + 1; j < vs.length; j++) {
    const a = vs[i], b = vs[j];
    if (Math.hypot(a.x - b.x, a.y - b.y) > 3) continue;
    if (overlap(a, a.hd ?? 0, spec(a), b, b.hd ?? 0, spec(b), -0.02)) return [a.id, b.id];
  }
  return null;
};
/** A 4-way crossing in the open district with long straight arms (top-left tile of the 2×2 box). */
export function crossing(w: World, avoid: { x: number; y: number } | null = null) {
  const open = w.s.open!;
  const ok = (x: number, y: number) => road(w, x, y) && (!w.map.dmask[y * w.map.w + x] || (w.map.dmask[y * w.map.w + x] & open) !== 0);
  for (let y = 8; y < w.map.h - 8; y++) for (let x = 8; x < w.map.w - 8; x++) {
    if (!w.pf.junction(x, y) || !w.pf.junction(x + 1, y + 1) || w.pf.junction(x - 1, y) || w.pf.junction(x, y - 1)) continue;
    if (avoid && Math.hypot(avoid.x - x, avoid.y - y) < 10) continue;
    let good = true;
    for (let k = 1; k <= 6 && good; k++) for (const o of [0, 1]) {
      if (!ok(x - k, y + o) || !ok(x + 1 + k, y + o) || !ok(x + o, y - k) || !ok(x + o, y + 1 + k)) good = false;
    }
    if (good) return { x, y, cx: x + 1, cy: y + 1 };
  }
  throw new Error('no crossing');
}
/** Right-hand lane centre on an arm of the crossing, `k` tiles out, for a car driving in direction d (0 +x, 1 +y, 2 −x, 3 −y). */
export function laneIn(w: World, j: { cx: number; cy: number }, d: number, k: number) {
  const D = [[1, 0], [0, 1], [-1, 0], [0, -1]][d];
  // coming in along d means starting on the opposite arm
  const x = j.cx - D[0] * k, y = j.cy - D[1] * k;
  const l = w.pf.laneAt(d, Math.floor(x), Math.floor(y));
  return d % 2 === 0 ? { x, y: l } : { x: l, y };
}
export function laneOut(w: World, j: { cx: number; cy: number }, d: number, k: number) {
  const D = [[1, 0], [0, 1], [-1, 0], [0, -1]][d];
  const x = j.cx + D[0] * k, y = j.cy + D[1] * k;
  const l = w.pf.laneAt(d, Math.floor(x), Math.floor(y));
  return d % 2 === 0 ? { x, y: l } : { x: l, y };
}
export const run = (w: World, seconds: number, each?: () => void) => { for (let i = 0; i < seconds / DT; i++) { w.tick(); each?.(); } };

