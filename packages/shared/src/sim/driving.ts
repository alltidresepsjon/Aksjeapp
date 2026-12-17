// The driving rules in the world: planning a drive (route + kerb spot), and moving every real car one step,
// all cars together (see drive.ts for the geometry and the model).

import { DT, TILE_ROAD } from '../constants';
import { VEHICLES } from '../data/vehicles';
import type { Pt, Vehicle } from '../types';
import {
  GAP, HEADWAY, STOP_LINE, accelOf, curveSpeed, angleFace, bodyCentre, buildTrack, corners, faceAngle, overlap, poseAt, rearPose, specOf,
  type CarSpec, type Pose, type Track, type Zone,
} from './drive';
import type { World } from './world';

const D = [[1, 0], [0, 1], [-1, 0], [0, -1]];
/** How far the kerb spot sits from the lane line, towards the kerb. */
export const KERB = 0.1;
/** A car parked for a building may stop this far along the street from its door (the rest is a walk). */
export const PARK_REACH = 3.2;

const pose = (v: Vehicle): Pose => ({ x: v.x, y: v.y, h: v.hd ?? faceAngle(v.face) });
const moving = (v: Vehicle) => (v.spd ?? 0) > 0.05;
/** Parked: nobody at the wheel, or nowhere to go (a car stopped in a queue is not parked). */
export const parked = (v: Vehicle) => !v.dead && (!v.seats.length || !v.path.length);

/** Body (centre, heading) a car will have at its reserved spot. */
const parkBody = (v: Vehicle) => (v.park ? { x: v.park.x, y: v.park.y, h: v.park.h } : null);

/** True if a body there would touch any other car (where it is, or the spot it is heading for). */
function spotTaken(w: World, me: Vehicle, c: Pt, h: number, sp: CarSpec, m: number): boolean {
  for (const o of w.s.vehicles) {
    if (o === me || o.dead) continue;
    const os = specOf(o);
    if (overlap(c, h, sp, { x: o.x, y: o.y }, o.hd ?? faceAngle(o.face), os, m)) return true;
    const pb = parkBody(o);
    if (pb && overlap(c, h, sp, pb, pb.h, os, m)) return true;
  }
  return false;
}

/** Every corner of the body on road, its ends at least `clear` from any crossing. */
function bodyOnStreet(w: World, c: Pt, h: number, sp: CarSpec, clear: number): boolean {
  const { map } = w;
  const ax = Math.cos(h), ay = Math.sin(h);
  const ends = [-1, 1].map((k) => ({ x: c.x + ax * k * (sp.len / 2 + clear), y: c.y + ay * k * (sp.len / 2 + clear) }));
  for (const q of [...corners(c, h, sp, -0.01), ...ends]) {
    const tx = Math.floor(q.x), ty = Math.floor(q.y);
    if (tx < 0 || ty < 0 || tx >= map.w || ty >= map.h || map.tiles[ty * map.w + tx] !== TILE_ROAD || !w.pf.tileOpen(tx, ty)) return false;
    if (w.pf.junction(tx, ty)) return false;
  }
  return true;
}

/**
 * Where to stop for a goal: along the lane the route ends in, the free spot nearest the door, clear of the crossings,
 * pulled in to the kerb on a two-lane street. Null if nothing on that stretch is free.
 */
export function kerbSpot(w: World, v: Vehicle, route: Pt[], goal: Pt, reach: number): { c: Pt; h: number; kerb: boolean } | null {
  if (!route.length) return null;
  const sp = specOf(v);
  const last = route[route.length - 1];
  const prev = route.length > 1 ? route[route.length - 2] : bodyCentre(rearPose(v), sp);
  let dx = last.x - prev.x, dy = last.y - prev.y;
  const l = Math.hypot(dx, dy);
  if (l < 1e-6) { const h = v.hd ?? faceAngle(v.face); dx = Math.cos(h); dy = Math.sin(h); } else { dx /= l; dy /= l; }
  // snap to the axis the run goes along
  const d = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 0 : 2) : dy > 0 ? 1 : 3;
  const h = faceAngle(d);
  const horiz = d % 2 === 0;
  const lane = horiz ? last.y : last.x;
  // the kerb on the driver's right, if the tile beyond the lane is not road (a two-lane street's outer lane)
  const rx = -Math.sin(h), ry = Math.cos(h);
  const lt = horiz ? { x: Math.floor(last.x), y: Math.floor(lane) } : { x: Math.floor(lane), y: Math.floor(last.y) };
  const beyond = { x: lt.x + Math.round(rx), y: lt.y + Math.round(ry) };
  const isRoad = (x: number, y: number) => x >= 0 && y >= 0 && x < w.map.w && y < w.map.h && w.map.tiles[y * w.map.w + x] === TILE_ROAD;
  const kerb = !isRoad(beyond.x, beyond.y);
  const off = kerb ? KERB : 0;
  const ga = horiz ? goal.x : goal.y;
  // where the run begins: the stop must come after the last corner (or ahead of the car on a straight start)
  const startA = horiz ? prev.x : prev.y;
  const dir = D[d][horiz ? 0 : 1];
  const minA = route.length > 1 ? startA + dir * 1.6 : startA + dir * 0.6;
  // a kerb spot needs room after the corner to ease across and stand straight: closer ones only if nothing else
  const easeA = route.length > 1 && kerb ? startA + dir * 3.4 : minA;
  let best: { c: Pt; h: number; kerb: boolean } | null = null, bd = Infinity;
  for (let k = 0; k <= Math.ceil(reach / 0.25) * 2; k++) {
    const step = (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.25;
    const a = ga + step;
    if ((a - minA) * dir < 0) continue;
    const c = horiz ? { x: a, y: lane + ry * off } : { x: lane + rx * off, y: a };
    // keep clear of the crossings (room to pull round a parked car)
    if (!bodyOnStreet(w, c, h, sp, 0.6)) continue;
    // standing in the lane rather than at a kerb, better a car's length more from the crossings:
    // the next car through must have room to get out of the crossing behind it
    const snug = !kerb && !bodyOnStreet(w, c, h, sp, 0.6 + sp.len);
    if (spotTaken(w, v, c, h, sp, sp.len * GAP * 0.5)) continue;
    // a spot past cars standing (or about to stand) in this lane means passing them: prefer one short of them
    // (and a spot just past one leaves no room to swing back in to the kerb: skip it)
    let pass = 0, tight = false;
    for (const o of w.s.vehicles) {
      if (o === v || o.dead) continue;
      for (const q of [o.park, (o.spd ?? 0) < 0.3 ? { x: o.x, y: o.y } : undefined]) {
        if (!q) continue;
        const qa = horiz ? q.x : q.y, ql = horiz ? q.y : q.x;
        if (Math.abs(ql - lane) < 0.5 && (qa - startA) * dir > 0 && (a - qa) * dir > 0) {
          pass++;
          if ((a - qa) * dir < specOf(o).len / 2 + sp.len / 2 + 2.2) tight = true;
          // one standing just round the corner cannot be passed either: there is no straight to swing out on
          if (route.length > 1 && (qa - startA) * dir - specOf(o).len / 2 < 3) tight = true;
          break;
        }
      }
    }
    if (tight) continue;
    const cost = Math.abs(step) + (step * dir < 0 ? 0.05 : 0) + pass * 3 + ((a - easeA) * dir < 0 ? 2 : 0) + (snug ? 2.5 : 0);
    if (cost < bd) { bd = cost; best = { c, h, kerb }; }
  }
  return best;
}

/** Route points for a drive that ends at spot (centre, heading): the lane route, then a gentle pull-in to the kerb. */
function routeTo(w: World, v: Vehicle, stop: Pt, kerb: boolean, ahead: number, avoid?: Set<number>): Pt[] {
  const h = v.hd ?? faceAngle(v.face);
  const r = rearPose(v);
  const pts = w.pf.findRoad(bodyCentre(r, specOf(v)), stop, angleFace(h), ahead, avoid);
  if (!pts.length) return pts;
  if (kerb && pts.length) {
    // the stop sits a little off the lane line: run along the lane, then ease across over the last stretch
    const end = pts[pts.length - 1];
    const before = pts.length > 1 ? pts[pts.length - 2] : bodyCentre(r, specOf(v));
    const L = Math.hypot(end.x - before.x, end.y - before.y);
    const lanePt = { x: end.x, y: end.y };
    const ux = (end.x - before.x) / (L || 1), uy = (end.y - before.y) / (L || 1);
    // the lane line point level with the stop
    // ease across over 2 tiles, then the last stretch straight along the kerb so the car stands parallel to it
    const along = { x: stop.x - ux * 3, y: stop.y - uy * 3 };
    const proj = Math.abs(ux) > Math.abs(uy) ? { x: along.x, y: lanePt.y } : { x: lanePt.x, y: along.y };
    const back = (proj.x - before.x) * ux + (proj.y - before.y) * uy;
    pts.pop();
    if (back > 0.4) {
      pts.push(proj);
      pts.push({ x: stop.x - ux * 1, y: stop.y - uy * 1 });
    }
    pts.push({ x: stop.x, y: stop.y });
  }
  return pts;
}

/**
 * Sends a car somewhere. For a building it finds a free kerb spot near the door and reserves it. Returns an error
 * text when there is no road there.
 */
export function planDrive(w: World, v: Vehicle, goal: Pt, b?: number, avoid?: Set<number>): string | null {
  const sp = specOf(v);
  // in the middle of a bend or a crossing: finish it first, then take the new way
  const tr = w.tracks.get(v.id);
  if (tr && v.drv && moving(v) && v.path.length && !avoid) {
    const s = v.drv.s;
    const inBend = tr.bends.some((x) => s > x.s0 - 0.05 && s < x.s1);
    const inZone = tr.zones.some((z) => s >= z.sIn && s <= z.sOut);
    if (inBend || inZone) { v.pend = { x: goal.x, y: goal.y, b }; return null; }
  }
  delete v.pend;
  const vNow = v.spd ?? 0;
  const { b: brake } = accelOf(sp, VEHICLES[v.model].speed);
  const ahead = vNow > 0.2 ? (vNow * vNow) / (2 * brake) + sp.rc + 0.6 : sp.rc + 0.3;
  // a first route to see which lane the drive ends in
  const h = v.hd ?? faceAngle(v.face);
  const from = bodyCentre(rearPose(v), sp);
  let pts = w.pf.findRoad(from, goal, angleFace(h), ahead, avoid);
  // a standing car that has no way on ahead (a wall, the water, the map edge) turns where it stands, as a three-point turn
  if (!pts.length && !moving(v) && !avoid) {
    pts = w.pf.findRoad(from, goal);
    if (pts.length) {
      const f = pts[0];
      const a = Math.atan2(f.y - from.y, f.x - from.x);
      v.hd = Math.round(a / (Math.PI / 2)) * (Math.PI / 2);
      v.face = angleFace(v.hd);
      pts = w.pf.findRoad(from, goal, angleFace(v.hd), sp.rc + 0.3);
    }
  }
  if (!pts.length) return 'No road goes there.';
  const reach = b !== undefined ? PARK_REACH : 2.5;
  // the nearest free spot; further along the same street (past the crossing) if the near ones are taken
  let spot = kerbSpot(w, v, pts, goal, reach) ?? kerbSpot(w, v, pts, goal, reach + 3) ?? kerbSpot(w, v, pts, goal, reach + 9);
  // that street is full: a free spot on another street round the building (the rest is a walk)
  if (!spot && b !== undefined) {
    const alt = spotNearby(w, v, from, goal, h, ahead, avoid);
    if (alt) { pts = alt.pts; spot = alt.spot; }
  }
  // already standing there: nothing to drive
  if (spot && !moving(v) && Math.hypot(spot.c.x - v.x, spot.c.y - v.y) < 0.35) {
    v.path = []; delete v.drv; v.park = { x: v.x, y: v.y, h }; v.at = b; v.dest = b;
    return null;
  }
  if (spot) {
    const r = routeTo(w, v, spot.c, spot.kerb, ahead, avoid);
    if (r.length) pts = r;
    v.park = { x: spot.c.x, y: spot.c.y, h: spot.h };
  } else delete v.park;
  v.path = pts;
  v.at = undefined;
  v.dest = b;
  v.goal = { x: goal.x, y: goal.y };
  return null;
}

/** How far from a door a car may park on another street when the door's own street is full. */
const NEARBY = 8;
/**
 * A free kerb spot on any street near the goal: tried nearest first, a few streets at most.
 * Returns the route there and the spot, or null if every street round it is full (or closed).
 */
function spotNearby(w: World, v: Vehicle, from: Pt, goal: Pt, h: number, ahead: number, avoid?: Set<number>) {
  const { map } = w;
  const cands: { p: Pt; d: number }[] = [];
  for (let dy = -NEARBY; dy <= NEARBY; dy++) for (let dx = -NEARBY; dx <= NEARBY; dx++) {
    const tx = Math.floor(goal.x) + dx, ty = Math.floor(goal.y) + dy;
    if (tx < 0 || ty < 0 || tx >= map.w || ty >= map.h || map.tiles[ty * map.w + tx] !== TILE_ROAD) continue;
    if (!w.pf.tileOpen(tx, ty) || w.pf.junction(tx, ty)) continue;
    const p = { x: tx + 0.5, y: ty + 0.5 };
    const d = Math.hypot(p.x - goal.x, p.y - goal.y);
    if (d <= NEARBY) cands.push({ p, d });
  }
  cands.sort((a, z) => a.d - z.d || a.p.y - z.p.y || a.p.x - z.p.x);
  const tried: Pt[] = [];
  for (const c of cands) {
    if (tried.length >= 10) break;
    // one try per stretch of street
    if (tried.some((t) => Math.hypot(t.x - c.p.x, t.y - c.p.y) < 2.6)) continue;
    tried.push(c.p);
    const pts = w.pf.findRoad(from, c.p, angleFace(h), ahead, avoid);
    if (!pts.length) continue;
    const spot = kerbSpot(w, v, pts, c.p, 2.5);
    if (spot && Math.hypot(spot.c.x - goal.x, spot.c.y - goal.y) <= NEARBY + 1) return { pts, spot };
  }
  return null;
}

/** The track for a car's current route, rebuilt when the route changed (or after loading). */
export function trackFor(w: World, v: Vehicle): Track {
  const tr = w.tracks.get(v.id);
  if (tr && tr.src === v.path) return tr;
  const sp = specOf(v);
  let out: Track;
  if (!tr && v.drv && v.drv.n === v.path.length) {
    // loaded: the same track again, from where it began
    out = buildTrack(v.drv.o, v.path, sp, w.pf);
  } else {
    const o = rearPose(v);
    const old = v.drv;
    out = buildTrack(o, v.path, sp, w.pf);
    // a reservation is kept only while the body is still in that crossing
    const z = old?.jx ? out.zones.find((x) => x.key === old.jx && x.sIn <= 0.01) : undefined;
    v.drv = { o, s: 0, n: v.path.length, a: old?.a ?? 0, w: 0, jx: z ? z.key : undefined, jm: z ? z.mask : undefined, rr: old?.rr };
    if (v.hd === undefined) v.hd = o.h;
  }
  w.tracks.set(v.id, out);
  return out;
}

// ---------- one step for every car ----------
interface Act { v: Vehicle; tr: Track; sp: CarSpec; vmax: number; a0: number; b: number; next?: Zone; ask: boolean }

/** Spatial buckets (4×4 tiles) of every car, rebuilt each step. */
function buckets(w: World): Map<number, Vehicle[]> {
  const m = new Map<number, Vehicle[]>();
  for (const v of w.s.vehicles) {
    if (v.dead) continue;
    const k = Math.floor(v.y / 4) * 4096 + Math.floor(v.x / 4);
    const l = m.get(k); if (l) l.push(v); else m.set(k, [v]);
  }
  return m;
}
function near(bk: Map<number, Vehicle[]>, x: number, y: number, r: number): Vehicle[] {
  const out: Vehicle[] = [];
  for (let by = Math.floor((y - r) / 4); by <= Math.floor((y + r) / 4); by++)
    for (let bx = Math.floor((x - r) / 4); bx <= Math.floor((x + r) / 4); bx++) { const l = bk.get(by * 4096 + bx); if (l) out.push(...l); }
  return out;
}

/** Body pose at track distance s (beyond the end it slides straight on). */
function bodyAt(tr: Track, s: number, sp: CarSpec, hint: { i: number }): { c: Pt; h: number } {
  const p = poseAt(tr, Math.min(s, tr.len), hint);
  const ext = s > tr.len ? s - tr.len : 0;
  const q = { x: p.x + Math.cos(p.h) * ext, y: p.y + Math.sin(p.h) * ext, h: p.h };
  return { c: bodyCentre(q, sp), h: q.h };
}

/** Free distance to the first car the body would touch going on along the track, and that car. */
function leader(w: World, a: Act, look: number, bk: Map<number, Vehicle[]>): { gap: number; o: Vehicle | null } {
  const { v, tr, sp } = a;
  const s0 = v.drv!.s;
  const cands = near(bk, v.x, v.y, look + 2).filter((o) => o !== v && !o.dead);
  if (!cands.length) return { gap: Infinity, o: null };
  const hint = { i: 0 };
  const hits = (s: number, o: Vehicle) => { const bb = bodyAt(tr, s, sp, hint); return overlap(bb.c, bb.h, sp, { x: o.x, y: o.y }, o.hd ?? faceAngle(o.face), specOf(o), 0.02); };
  const live = cands.filter((o) => {
    if (!hits(s0, o)) return true;
    // already touching: only a car in front stops us (we may be pulling out past one beside us)
    const h = v.hd ?? 0;
    return (o.x - v.x) * Math.cos(h) + (o.y - v.y) * Math.sin(h) > sp.len * 0.45;
  });
  let prev = 0;
  for (let d = 0.1; d <= look + 1e-6; d += 0.2) {
    for (const o of live) {
      if (!hits(s0 + d, o)) continue;
      // narrow it down
      let lo = prev, hi = d;
      for (let k = 0; k < 4; k++) { const m = (lo + hi) / 2; if (hits(s0 + m, o)) hi = m; else lo = m; }
      return { gap: lo, o };
    }
    prev = d;
  }
  return { gap: Infinity, o: null };
}

/** Zones conflict: quarter-tiles of a crossing overlap, or a one-lane stretch taken the other way. */
const clash = (key: string, m1: number, m2: number) => (key.startsWith('n:') ? m1 !== m2 : (m1 & m2) !== 0);

export function driveAll(w: World) {
  const s = w.s;
  const bk = buckets(w);
  const acts: Act[] = [];
  for (const v of s.vehicles) {
    if (v.dead) continue;
    if (!v.path.length) { if (!v.seats.length || !v.drv) v.spd = 0; continue; }
    const sp = specOf(v);
    const def = VEHICLES[v.model];
    const hurt = v.hp < v.maxHp * 0.3 ? 0.7 : 1;
    const heavy = v.cargo > def.cargo / 2;
    const vmax = def.speed * hurt * (heavy ? 0.9 : 1);
    const ab = accelOf(sp, def.speed);
    // a full load is felt a little on pulling away and braking (its top speed already counts it)
    const tr = trackFor(w, v);
    const d = v.drv!;
    // a new way given in a bend: take it once through
    if (v.pend && !tr.bends.some((x) => d.s > x.s0 - 0.05 && d.s < x.s1) && !tr.zones.some((z) => d.s >= z.sIn && d.s <= z.sOut)) {
      const p = v.pend; delete v.pend; planDrive(w, v, p, p.b);
      if (!v.path.length) continue;
    }
    const tr2 = trackFor(w, v);
    const next = tr2.zones.find((z) => z.sOut > v.drv!.s);
    acts.push({ v, tr: tr2, sp, vmax, a0: ab.a0 * (heavy ? 0.93 : 1), b: ab.b * (heavy ? 0.95 : 1), next, ask: false });
  }
  // release zones the rear has left; who is inside a zone keeps (or takes) it
  const held = new Map<string, { id: number; m: number }[]>();
  for (const a of acts) {
    const d = a.v.drv!;
    if (d.jx) {
      const z = a.tr.zones.find((x) => x.key === d.jx);
      if (!z || d.s > z.sOut) { d.jx = undefined; d.jm = undefined; d.arr = undefined; }
    }
    if (!d.jx && a.next && d.s >= a.next.sIn - 0.02) { d.jx = a.next.key; d.jm = a.next.mask; }
    if (d.jx) { const l = held.get(d.jx) ?? []; l.push({ id: a.v.id, m: d.jm ?? 15 }); held.set(d.jx, l); }
  }
  // who asks for the next zone this step
  const asks: Act[] = [];
  for (const a of acts) {
    const d = a.v.drv!;
    if (!a.next || d.jx === a.next.key || !a.v.seats.length) continue;
    const vNow = a.v.spd ?? 0;
    const reach = (vNow * vNow) / (2 * a.b) + 1.2 + STOP_LINE;
    if (a.next.sIn - d.s <= reach) { a.ask = true; if (d.arr === undefined) d.arr = s.tick; asks.push(a); }
    else d.arr = undefined;
  }
  // settle all requests together: longest wait, then first to arrive, then lowest id
  asks.sort((x, y) => (y.v.drv!.w - x.v.drv!.w) || (x.v.drv!.arr! - y.v.drv!.arr!) || (x.v.id - y.v.id));
  const pending = new Map<string, number>();
  for (const a of asks) {
    const z = a.next!, d = a.v.drv!;
    const hold = held.get(z.key) ?? [];
    const busy = hold.some((x) => clash(z.key, x.m, z.mask));
    const waiting = pending.get(z.key) ?? 0;
    const blockedByLonger = !z.key.startsWith('n:') && (waiting & z.mask) !== 0;
    // way out: the body just past the zone must not touch a car standing there
    const hint = { i: 0 };
    const out = bodyAt(a.tr, z.sOut + 0.25, a.sp, hint);
    // (a car standing there, or one about to stop there: its reserved spot)
    const exitBy = near(bk, out.c.x, out.c.y, 4).find((o) => o !== a.v && !o.dead && (
      ((o.spd ?? 0) < 0.4 && overlap(out.c, out.h, a.sp, { x: o.x, y: o.y }, o.hd ?? faceAngle(o.face), specOf(o), 0.05)) ||
      (o.park && o.path.length && overlap(out.c, out.h, a.sp, o.park, o.park.h, specOf(o), 0.05))));
    const exitBlocked = !!exitBy;
    if (!busy && !blockedByLonger && !exitBlocked) {
      d.jx = z.key; d.jm = z.mask; d.arr = undefined;
      hold.push({ id: a.v.id, m: z.mask }); held.set(z.key, hold);
    } else {
      d.why = exitBy ? (parked(exitBy) ? 'way out parked' : 'way out blocked') : 'crossing';
      // a car that has waited a while keeps its quarter-tiles from later askers
      if (d.w > 2.5) pending.set(z.key, waiting | z.mask);
    }
  }
  // move
  for (const a of acts) step(w, a, bk);
}

function step(w: World, a: Act, bk: Map<number, Vehicle[]>) {
  const { v, tr, sp } = a;
  const d = v.drv!;
  const s = w.s;
  let vNow = v.spd ?? 0;
  const hint = { i: 0 };
  // nobody at the wheel: it rolls to a stop
  if (!v.seats.length) {
    vNow = Math.max(0, vNow - a.b * 2 * DT);
    const ds = vNow * DT;
    d.s = Math.min(tr.len, d.s + ds);
    place(w, v, tr, d.s, hint);
    v.spd = vNow;
    return;
  }
  // waiting for the ones getting in
  if (d.s < 0.01 && vNow === 0 && s.units.some((u) => u.loc === 'street' && u.order.k === 'board' && (u.order as { v: number }).v === v.id && u.fam === v.fam)) {
    d.w += DT; d.why = 'boarding';
    return;
  }
  let vT = a.vmax;
  // the deceleration each braking curve needs from here (so the car brakes on the curve, not behind it)
  let aNeed = Infinity;
  const need = (vTo: number, dist: number) => { if (vNow > vTo) aNeed = Math.min(aNeed, (vTo * vTo - vNow * vNow) / (2 * Math.max(0.05, dist))); };
  let hard = tr.len - d.s;
  let why = '';
  // bends ahead: slow before them, not in them
  const look = (a.vmax * a.vmax) / (2 * a.b) + 1;
  for (const bd of tr.bends) {
    if (bd.s1 <= d.s) continue;
    if (bd.s0 - d.s > look) break;
    const vc = curveSpeed(a.sp, bd.r);
    const lim = bd.s0 <= d.s ? vc : Math.sqrt(vc * vc + 2 * a.b * (bd.s0 - d.s));
    if (lim < vT) vT = lim;
    if (bd.s0 > d.s) need(vc, bd.s0 - d.s);
  }
  // the stop
  const toEnd = tr.len - d.s;
  const vStop = Math.sqrt(2 * a.b * Math.max(0, toEnd));
  if (vStop < vT) { vT = vStop; why = 'stop'; }
  need(0, toEnd);
  d.bp = Math.max(0, tr.len - (vNow * vNow) / (2 * a.b));
  // a crossing it may not enter yet
  if (a.next && d.jx !== a.next.key) {
    const line = a.next.sIn - STOP_LINE - d.s;
    const vl = Math.sqrt(2 * a.b * Math.max(0, line));
    if (vl < vT) { vT = vl; why = d.why === 'way out blocked' || d.why === 'way out parked' ? d.why : 'crossing'; }
    hard = Math.min(hard, Math.max(0, line));
  }
  // the car ahead
  const ld = leader(w, a, Math.max(2.5, look + 1.5), bk);
  // a stop that comes before touching the car ahead is not held back by the following distance
  if (ld.o && toEnd > ld.gap - 0.02) {
    const o = ld.o;
    const rel = Math.cos((o.hd ?? faceAngle(o.face)) - (v.hd ?? 0));
    const vl = Math.max(0, (o.spd ?? 0) * rel);
    // behind a parked car it leaves room to steer out round it
    const s0 = parked(o) ? 1.2 : sp.len * GAP;
    const g = Math.max(0, ld.gap - s0);
    const vs = -a.b * HEADWAY + Math.sqrt(a.b * a.b * HEADWAY * HEADWAY + vl * vl + 2 * a.b * g);
    if (vs < vT) { vT = vs; why = parked(o) ? 'parked car' : 'car ahead'; if ((globalThis as any).DDBG) console.log('LEAD', v.id, '->', o.id, ld.gap.toFixed(2), o.x.toFixed(2), o.y.toFixed(2), (o.hd ?? 0).toFixed(2)); }
    hard = Math.min(hard, Math.max(0, ld.gap - s0 * 0.5));
  }
  // acceleration: gentle changes unless it has to brake hard
  const aMax = a.a0 * Math.max(0.15, 1 - (vNow / VEHICLES[v.model].speed) ** 2);
  let aDes = (vT - vNow) / 0.3;
  // only once a curve binds (close to the planned braking): earlier the car may still speed up
  if (aNeed < -0.75 * a.b && aNeed > -2.2 * a.b) aDes = Math.min(aDes, aNeed);
  aDes = Math.max(-2.2 * a.b, Math.min(aMax, aDes));
  const J = 3 * a.a0;
  const urgent = (vNow * vNow) / (2 * a.b) > hard * 0.9 || aDes < -a.b * 1.05;
  let acc = aDes;
  if (!urgent) acc = aDes > d.a ? Math.min(aDes, d.a + J * DT) : Math.max(aDes, d.a - 2 * J * DT);
  let v1 = Math.max(0, vNow + acc * DT);
  let ds = ((vNow + v1) / 2) * DT;
  if (ds > hard) { ds = Math.max(0, hard); v1 = Math.max(0, Math.min(v1, (2 * ds) / DT - vNow)); }
  // the last bit of the stop: exactly there, exactly still
  if (toEnd - ds < 0.03 && v1 < 0.35 && hard >= toEnd - 0.03) { ds = toEnd; v1 = 0; }
  if (v1 < 0.03 && vT < 0.06) { v1 = 0; acc = 0; }
  d.a = v1 === 0 ? 0 : acc;
  d.s = Math.min(tr.len, d.s + ds);
  v.spd = v1;
  place(w, v, tr, d.s, hint);
  if (v1 === 0 && d.s < tr.len - 0.001) { d.w += DT; d.why = why || d.why || 'waiting'; } else { d.w = 0; d.why = undefined; }
  if (d.s >= tr.len - 0.001 && v1 === 0) { arrive(w, v); return; }
  // stuck behind a parked car: go round it, or another way, or stop here if this is close enough
  if (d.w > 2.5 && why === 'parked car' && ld.o && (s.tick + v.id) % 5 === 0) unblock(w, v, tr, ld.o);
  // never wait for ever behind a parked car (one it cannot go round, half way through a turn): give up the drive
  if (d.w > 30 && why === 'parked car' && (s.tick + v.id) % 10 === 0) stopShort(w, v, bodyCentre(poseAt(tr, tr.len), sp), true);
  // a crossing that stays blocked: another way (one car at a time)
  // (a car parked just past the crossing will not move: look for another way sooner)
  if (((d.w > 12 && (why === 'way out blocked' || why === 'crossing')) || (d.w > 4 && why === 'way out parked')) && (s.tick + v.id) % 20 === 0) {
    if ((d.rr ?? 0) < 5) reroute(w, v, tr); else stopShort(w, v, bodyCentre(poseAt(tr, tr.len), sp));
  }
}

function place(w: World, v: Vehicle, tr: Track, sDist: number, hint: { i: number }) {
  const p = poseAt(tr, sDist, hint);
  const c = bodyCentre(p, specOf(v));
  v.x = c.x; v.y = c.y; v.hd = p.h; v.face = angleFace(p.h);
  for (const id of v.seats) { const u = w.anyUnit(id); if (u) { u.x = v.x; u.y = v.y; } }
}

function arrive(w: World, v: Vehicle) {
  const h = v.hd ?? 0;
  v.path = [];
  w.tracks.delete(v.id);
  delete v.drv;
  v.spd = 0;
  v.park = { x: v.x, y: v.y, h };
  v.at = v.dest;
  w.arrived(v);
}

/**
 * Stuck behind a parked car (or a row of them): pass on the other lane if the street is straight there and that
 * lane is clear; if the stop lies past them, pull straight into it. Otherwise another road, or (close to the goal)
 * stop here. Oncoming traffic just means waiting a little longer.
 */
function unblock(w: World, v: Vehicle, tr: Track, o: Vehicle) {
  const sp = specOf(v);
  const d = v.drv!;
  const h = v.hd ?? 0;
  const ax = Math.round(Math.cos(h)), ay = Math.round(Math.sin(h));
  const along = (p: Pt) => (p.x - v.x) * ax + (p.y - v.y) * ay;
  const lat = (p: Pt) => (p.x - v.x) * -ay + (p.y - v.y) * ax;
  if (Math.abs(Math.cos(h) - ax) > 0.02 || Math.abs(Math.sin(h) - ay) > 0.02) return;
  // the whole row of parked cars ahead in this lane
  const farOf = (x: Vehicle) => Math.max(...corners({ x: x.x, y: x.y }, x.hd ?? faceAngle(x.face), specOf(x)).map(along));
  let far = farOf(o);
  for (let grew = true; grew;) {
    grew = false;
    for (const x of w.s.vehicles) {
      if (x === v || x.dead || !parked(x) || Math.abs(lat(x)) > 0.6) continue;
      const near0 = Math.min(...corners({ x: x.x, y: x.y }, x.hd ?? faceAngle(x.face), specOf(x)).map(along));
      if (near0 > 0 && near0 < far + 1.2 && farOf(x) > far) { far = farOf(x); grew = true; }
    }
  }
  const end = bodyCentre(poseAt(tr, tr.len), sp);
  const endA = along(end), endLat = lat(end);
  const clearOf = far + sp.len / 2 + 0.5; // the body's middle once its rear is past the row
  let pts: Pt[] | null = null;
  const lx = Math.sin(h), ly = -Math.cos(h);
  const P = (k: number, lane: number) => ({ x: v.x + ax * k + lx * lane, y: v.y + ay * k + ly * lane });
  let span: number;
  // a crossing right after the row: stay on the other side through it and pull back in beyond it
  // (the crossing itself is taken like any other: the car asks for it at the stop line)
  let back = clearOf;
  for (let k = 0; k <= clearOf + 1.6; k += 0.25) {
    const c = P(k, 1);
    if (w.pf.junction(Math.floor(c.x), Math.floor(c.y))) { let e = k; while (w.pf.junction(Math.floor(P(e, 1).x), Math.floor(P(e, 1).y)) && e < k + 4) e += 0.25; back = Math.max(back, e + 0.3); break; }
  }
  // where it pulls back in must be free: a car parked there belongs to the row (it can never be passed by
  // swinging in behind it), and then the row goes on (at most twice: a longer pass is not worth it)
  for (let n = 0; n < 2; n++) {
    let next = -1;
    for (const x of w.s.vehicles) {
      if (x === v || x.dead || !parked(x) || Math.abs(lat(x)) > 0.6) continue;
      const near0 = Math.min(...corners({ x: x.x, y: x.y }, x.hd ?? faceAngle(x.face), specOf(x)).map(along));
      if (near0 > far && near0 < back + 1.5 + sp.len / 2 + 0.6) next = Math.max(next, farOf(x));
    }
    if (next < 0) break;
    far = next;
    back = Math.max(back, far + sp.len / 2 + 0.5);
  }
  // the route goes on along this lane past the row (to a stop further on, or round a later corner)
  const at = (k: number) => bodyCentre(poseAt(tr, Math.min(tr.len, d.s + k)), sp);
  const goesOn = tr.len - d.s > back + 2 && Math.abs(lat(at(back + 1.5))) < 0.3 && Math.abs(along(at(back + 1.5)) - (back + 1.5)) < 0.3;
  if ((endA > back + 1.6 && Math.abs(endLat) < 0.3) || goesOn) {
    span = back + 1.5;
    const idx = v.path.findIndex((q) => along(q) > span + 0.2);
    pts = [P(0.5, 0), P(1.9, 1), P(back, 1), P(span, 0), ...(idx >= 0 ? v.path.slice(idx) : [end])];
  } else if (endA > far + sp.len / 2 + 2.2 && Math.abs(endLat) < 0.3) {
    // (only with room to swing back in and stand straight; closer than that, find another spot)
    // the stop is just past the row: pull in to it
    span = endA;
    pts = [P(0.5, 0), P(1.9, 1), P(Math.max(2, endA - 1.5), 1), end];
  } else {
    // the stop is behind the parked cars: find another spot
    const g = v.dest !== undefined ? w.s.buildings[v.dest]?.door : v.goal;
    if (g && (d.rr ?? 0) < 5) { d.rr = (d.rr ?? 0) + 1; planDrive(w, v, g, v.dest); return; }
    stopShort(w, v, end);
    return;
  }
  // the pass must be straight and clear of crossings, the other lane road and empty
  // (the rear may still be leaving a crossing: it is out before the car swings across)
  const geomOk = !tr.bends.some((b) => b.r < 3 && b.s0 < d.s + span && b.s1 > d.s + 0.5);
  let laneOk = geomOk;
  let traffic = false;
  if (geomOk) for (let k = 0; k <= span + 6 && laneOk; k += 0.5) {
    const c = P(k, 1);
    const tx = Math.floor(c.x), ty = Math.floor(c.y);
    if (k <= span && (w.map.tiles[ty * w.map.w + tx] !== TILE_ROAD || !w.pf.tileOpen(tx, ty))) { laneOk = false; break; }
    for (const x of w.s.vehicles) if (x !== v && !x.dead && !parked(x) && overlap(c, h, sp, { x: x.x, y: x.y }, x.hd ?? faceAngle(x.face), specOf(x), 0.1)) { laneOk = false; traffic = true; break; }
  }
  if (laneOk && pts) { v.path = pts; return; }
  if (traffic) return; // wait for the other lane to clear
  if ((d.rr ?? 0) < 5) { d.rr = (d.rr ?? 0) + 1; reroute(w, v, tr, o); return; }
  stopShort(w, v, end);
}

/**
 * No way on: if close to the goal and standing in a proper place, stop here; otherwise take the nearest free kerb
 * spot ahead on this street (short of the crossing) and stop there. A car that could not get to its building does
 * not count as parked for it.
 */
function stopShort(w: World, v: Vehicle, goal: Pt, last = false) {
  const sp = specOf(v);
  const h = v.hd ?? 0;
  const close = Math.hypot(goal.x - v.x, goal.y - v.y) <= 5;
  if (close && bodyOnStreet(w, { x: v.x, y: v.y }, h, sp, 0.2)) {
    w.toast(v.fam, `${v.name}: the street is blocked, stopping here.`, v);
    v.dest = undefined;
    arrive(w, v);
    return;
  }
  const ahead = { x: v.x + Math.cos(h) * 2, y: v.y + Math.sin(h) * 2 };
  const spot = kerbSpot(w, v, [ahead], { x: v.x, y: v.y }, 3);
  if (!spot) {
    // nothing at all: the goal cannot be reached for now. Give up the drive where it stands (never in a crossing)
    // (after a long wait it stops even with its tail in a crossing: better than standing there for ever)
    const ct = { x: Math.floor(v.x), y: Math.floor(v.y) };
    const square = Math.abs(Math.sin(2 * h)) < 0.05;
    if (last || bodyOnStreet(w, { x: v.x, y: v.y }, h, sp, 0) || ((v.drv?.w ?? 0) > 15 && square && !w.pf.junction(ct.x, ct.y))) {
      w.toast(v.fam, `${v.name}: cannot get through, the road is blocked.`, v);
      v.dest = undefined;
      arrive(w, v);
    }
    return;
  }
  w.toast(v.fam, `${v.name}: could not get through, pulling in here.`, v);
  v.dest = undefined;
  v.park = { x: spot.c.x, y: spot.c.y, h: spot.h };
  v.path = [spot.c];
}

function reroute(w: World, v: Vehicle, tr: Track, o?: Vehicle) {
  const goal = v.path[v.path.length - 1];
  if (!goal) return;
  const avoid = new Set<number>();
  if (o) for (const q of corners({ x: o.x, y: o.y }, o.hd ?? faceAngle(o.face), specOf(o))) avoid.add(Math.floor(q.y) * w.map.w + Math.floor(q.x));
  else {
    // a crossing whose way out stays blocked: keep off the blocked lane beyond it (turning in the crossing is fine)
    const z = tr.zones.find((x) => x.sOut > v.drv!.s);
    if (z) {
      const out = bodyAt(tr, z.sOut + 0.25, specOf(v), { i: 0 });
      const blocker = w.s.vehicles.find((x) => x !== v && !x.dead && overlap(out.c, out.h, specOf(v), { x: x.x, y: x.y }, x.hd ?? faceAngle(x.face), specOf(x), 0.05));
      const pts = blocker ? corners({ x: blocker.x, y: blocker.y }, blocker.hd ?? faceAngle(blocker.face), specOf(blocker)) : corners(out.c, out.h, specOf(v));
      for (const q of pts) avoid.add(Math.floor(q.y) * w.map.w + Math.floor(q.x));
    }
  }
  const rr = v.drv?.rr ?? 0;
  // the same goal another way: a fresh kerb spot on whichever street that way ends in
  const before = v.path;
  const dest = v.dest;
  if (!planDrive(w, v, v.goal ?? goal, dest, avoid) && v.path !== before && v.path.length) { v.drv!.rr = rr + 1; return; }
  // no other road: if the goal is close, this is near enough
  stopShort(w, v, goal);
}

/** Where someone getting out stands: on the kerb side, beside the body, spread along it. */
export function exitSpot(w: World, v: Vehicle, k: number): Pt {
  const sp = specOf(v);
  const h = v.hd ?? faceAngle(v.face);
  const rx = -Math.sin(h), ry = Math.cos(h), ax = Math.cos(h), ay = Math.sin(h);
  const along = (k % 3 - 1) * 0.35;
  for (const side of [1, -1]) {
    const p = { x: v.x + rx * side * (sp.wid / 2 + 0.28) + ax * along, y: v.y + ry * side * (sp.wid / 2 + 0.28) + ay * along };
    if (w.pf.isWalk(Math.floor(p.x), Math.floor(p.y))) return p;
  }
  return w.pf.nearestWalkable({ x: v.x, y: v.y });
}
