// Driving: how a real car (one in the simulation) moves along the streets.
//
// A route is a list of lane points (pathfind.findRoad). From it and the car's pose when the route was given,
// a drivable track is built: straight pieces joined by circular arcs whose ends meet the straights' direction
// (the arc is cut back from each corner by r·tan(θ/2); two corners close together share the room between them,
// so a tight S never crosses itself). The car's rear axle runs along the track; its heading is the track's
// direction there, so the body never turns on the spot. Distance along the track (s) is what the car moves:
// equal steps at equal speed give equal distance, through a bend too.
//
// Speed comes from the lowest of: the car's top speed (damage, load), the next bends (v = √(aSide·r), braking
// back to them), a car ahead (safe following speed), a crossing it may not enter yet (stop line) and the stop.
// Acceleration builds up gently (limited jerk) unless it must brake hard. Positions are integrated with the
// mean of the old and new speed and never pass the free distance.
//
// Crossings: each pass through a crossing reserves the quarter-tiles its body sweeps. Requests are settled for
// all cars together each step (cars already inside keep theirs; then longest wait, earliest arrival, lowest id);
// a car only enters if its way out is clear. One-lane stretches are reserved whole, one way at a time.
//
// Saved per car: heading (hd), the track's origin pose and distance along it (drv), its reservation and stop.
// The track itself is rebuilt from those in the same order after loading.

import { TILE_ROAD } from '../constants';
import type { PathFinder } from '../map/pathfind';
import type { Pt, Vehicle, VModel } from '../types';

export interface CarSpec {
  /** body length and width on the ground (tiles), bumper to bumper, wheel to wheel */
  len: number;
  wid: number;
  /** rear axle to the middle of the body */
  rc: number;
  /** seconds from 0 to 90 % of top speed, normal stop from top speed */
  t90: number;
  tStop: number;
  /** sideways grip in bends (tiles/s²), smallest turning radius of the rear axle (tiles) */
  aSide: number;
  rMin: number;
}

/**
 * Footprints measured on the art (every model is drawn about 1.5 tiles long, 0.6 wide); the handling follows the
 * brief: a truck needs more time to get going and to stop, and takes bends slower.
 */
export const CAR_SPEC: Record<VModel | 'taxi', CarSpec> = {
  roadster: { len: 1.42, wid: 0.56, rc: 0.4, t90: 1.2, tStop: 0.9, aSide: 9, rMin: 0.7 },
  sedan: { len: 1.5, wid: 0.6, rc: 0.44, t90: 1.6, tStop: 1.1, aSide: 8, rMin: 0.8 },
  taxi: { len: 1.5, wid: 0.6, rc: 0.44, t90: 1.7, tStop: 1.2, aSide: 7.6, rMin: 0.8 },
  truck: { len: 1.56, wid: 0.64, rc: 0.5, t90: 2.5, tStop: 1.6, aSide: 5.2, rMin: 0.88 },
  armored: { len: 1.56, wid: 0.62, rc: 0.48, t90: 2.1, tStop: 1.4, aSide: 6.2, rMin: 0.86 },
};
/** Radius of a left turn (the far lane leaves room for a wide arc). */
export const LEFT_R = 1.4;
/** Gap kept to the car ahead when stopped (share of own length) and time headway when moving. */
export const GAP = 0.15;
export const HEADWAY = 0.55;
/** Front of a car waiting for a crossing stays this far from the crossing. */
export const STOP_LINE = 1.0;

/** Unit heading of a face 0..3 (+x, +y, -x, -y) as an angle. */
/**
 * Top speed through a bend of rear-axle radius r: the sideways grip limit √(aSide·r), and no more than
 * 2.35·r so a tight corner is driven slowly enough to read as a turn (it never looks like a skid).
 */
export const curveSpeed = (spec: CarSpec, r: number) => Math.min(Math.sqrt(spec.aSide * r), 2.35 * r);

export const faceAngle = (f: number) => (((f % 4) + 4) % 4) * (Math.PI / 2);
/** The face (0..3) nearest an angle. */
export const angleFace = (a: number) => ((Math.round(a / (Math.PI / 2)) % 4) + 4) % 4;
export const wrapAngle = (a: number) => { a %= Math.PI * 2; if (a < 0) a += Math.PI * 2; return a; };

export interface Pose { x: number; y: number; h: number }

// ---------- the track ----------
type Seg =
  | { k: 0; x: number; y: number; dx: number; dy: number; len: number }
  | { k: 1; cx: number; cy: number; r: number; a0: number; da: number; len: number };

export interface Zone {
  /** 'j:x,y' for a crossing (top-left tile), 'n:x,y' for a one-lane stretch */
  key: string;
  mask: number;
  /** track distance (rear axle) where the front reaches the zone less the stop line, and where the rear leaves it */
  sIn: number;
  sOut: number;
}

export interface Track {
  segs: Seg[];
  cum: number[];
  len: number;
  /** the route list this was built for (identity) */
  src: Pt[];
  zones: Zone[];
  /** arcs: start, end and radius, for the speed limits */
  bends: { s0: number; s1: number; r: number }[];
}

function addLine(segs: Seg[], a: Pt, b: Pt) {
  const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy);
  if (len > 1e-6) segs.push({ k: 0, x: a.x, y: a.y, dx: dx / len, dy: dy / len, len });
}

const leftCache = new Map<CarSpec, { R: number; dx: number }>();
/**
 * The rear-axle radius of a left turn across a crossing, and how far inside the exit lane the turn ends (it drifts
 * back into the lane on the straight after). A left turn swings the front outer corner wide: towards the far kerb
 * corner and over the exit lane's kerb. Picks the radius (from LEFT_R up) and inset that keep the whole outline on
 * the road with ~0.05 to spare and the inner side off the near kerb corner. Our streets: one-tile lanes, lane lines
 * 0.5 off the kerb, a 2×2 crossing.
 */
export function leftRadius(spec: CarSpec): { R: number; dx: number } {
  const c = leftCache.get(spec);
  if (c) return c;
  const f = spec.rc + spec.len / 2, hw = spec.wid / 2;
  let best = { R: Math.max(spec.rMin, LEFT_R), dx: 0 }, bestScore = Infinity;
  for (let R = Math.max(spec.rMin, LEFT_R); R < 3.2; R += 0.05) {
    const outer = Math.hypot(R + hw, f);
    const dx = Math.max(0, outer - R - 0.45);
    if (dx > 0.5) continue;
    const far = Math.hypot(R + dx + 0.5, R - 1.5), near = Math.hypot(Math.max(0, R + dx - 1.5), Math.max(0, R - 1.5));
    if (outer + 0.08 > far || near + 0.05 > R - hw) continue;
    // a tight turn with a small inset reads best
    const score = R + dx * 2;
    if (score < bestScore) { bestScore = score; best = { R, dx }; }
  }
  leftCache.set(spec, best);
  return best;
}

/**
 * Builds the track for a car at pose `o` (rear axle) given its route points (in body-centre terms: the last point
 * is where the middle of the car stops). `rc` moves the stop back to the rear axle.
 */
export function buildTrack(o: Pose, pts: Pt[], spec: CarSpec, pf?: PathFinder): Track {
  const hx = Math.cos(o.h), hy = Math.sin(o.h);
  const P: Pt[] = [{ x: o.x, y: o.y }];
  const raw = pts.map((p) => ({ x: p.x, y: p.y }));
  // the stop: the rear axle sits rc behind the middle, along the last leg
  if (raw.length) {
    const last = raw[raw.length - 1];
    const before = raw.length > 1 ? raw[raw.length - 2] : { x: o.x, y: o.y };
    const l = Math.hypot(last.x - before.x, last.y - before.y);
    if (l > 1e-6) raw[raw.length - 1] = { x: last.x - ((last.x - before.x) / l) * spec.rc, y: last.y - ((last.y - before.y) / l) * spec.rc };
  }
  // leave along the car's own heading: a short straight first if the route bends away at once
  if (raw.length) {
    const f = raw[0];
    const fx = f.x - o.x, fy = f.y - o.y, fl = Math.hypot(fx, fy);
    if (fl > 1e-6) {
      const cos = (fx * hx + fy * hy) / fl;
      if (cos < 0.9995) {
        const k = Math.min(0.9, Math.max(0.25, fl * 0.35));
        P.push({ x: o.x + hx * k, y: o.y + hy * k });
      }
    }
  }
  for (const p of raw) {
    const l = P[P.length - 1];
    if (Math.hypot(p.x - l.x, p.y - l.y) > 1e-4) P.push(p);
  }
  // drop points on a straight line: they must not slow the car
  for (let i = P.length - 2; i >= 1; i--) {
    const a = P[i - 1], b = P[i], c = P[i + 1];
    const ux = b.x - a.x, uy = b.y - a.y, wx = c.x - b.x, wy = c.y - b.y;
    const cross = ux * wy - uy * wx, dot = ux * wx + uy * wy;
    if (Math.abs(cross) < 1e-6 * Math.hypot(ux, uy) * Math.hypot(wx, wy) && dot > 0) P.splice(i, 1);
  }
  // a square left turn ends a little inside the exit lane (the front swings wide), then drifts back on the straight
  for (let i = 1; i < P.length - 1; i++) {
    const a = P[i - 1], b = P[i], c = P[i + 1];
    const ux = b.x - a.x, uy = b.y - a.y, wx = c.x - b.x, wy = c.y - b.y;
    const lu = Math.hypot(ux, uy), lw = Math.hypot(wx, wy);
    const cr = (ux * wy - uy * wx) / (lu * lw), dt = (ux * wx + uy * wy) / (lu * lw);
    if (cr > -0.95 || Math.abs(dt) > 0.1 || lw < 2.5) continue;
    const { dx } = leftRadius(spec);
    if (dx <= 0) continue;
    // left of the exit direction (map y points down: right of +x is +y)
    const nb = { x: b.x + (wy / lw) * dx, y: b.y - (wx / lw) * dx };
    // square out of the turn on the inset line, then drift back over the rest of the leg
    P.splice(i, 1, nb, { x: nb.x + (wx / lw) * 1.2, y: nb.y + (wy / lw) * 1.2 });
    i++;
  }
  // corner cut-backs: t = r·tan(θ/2); neighbours on one leg share its length
  const n = P.length;
  const t = new Array<number>(n).fill(0), th = new Array<number>(n).fill(0), turnSign = new Array<number>(n).fill(0);
  for (let i = 1; i < n - 1; i++) {
    const a = P[i - 1], b = P[i], c = P[i + 1];
    const u = Math.atan2(b.y - a.y, b.x - a.x), w = Math.atan2(c.y - b.y, c.x - b.x);
    let d = w - u;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    th[i] = Math.abs(d); turnSign[i] = Math.sign(d);
    if (th[i] < 1e-4) continue;
    // a right turn (clockwise on the map: +x to +y is d > 0) hugs the kerb; a left one can swing wide
    let r = d > 0 ? Math.max(spec.rMin, 0.8) : leftRadius(spec).R;
    // a shallow bend (a lane change, easing in to the kerb) is a long gentle curve, not a corner to brake for
    if (th[i] < Math.PI / 4) {
      const room = 0.45 * Math.min(Math.hypot(b.x - a.x, b.y - a.y), Math.hypot(c.x - b.x, c.y - b.y));
      r = Math.max(r, Math.min(8, room / Math.tan(th[i] / 2)));
    }
    t[i] = th[i] > Math.PI * 0.97 ? 0 : r * Math.tan(th[i] / 2);
  }
  for (let i = 0; i < n - 1; i++) {
    const L = Math.hypot(P[i + 1].x - P[i].x, P[i + 1].y - P[i].y);
    const need = t[i] + t[i + 1];
    if (need > L && need > 0) { const k = L / need; t[i] *= k; t[i + 1] *= k; }
  }
  const segs: Seg[] = [];
  let cur: Pt = P[0];
  for (let i = 1; i < n; i++) {
    const b = P[i];
    if (i === n - 1 || t[i] < 1e-5) { addLine(segs, cur, b); cur = b; continue; }
    const a = P[i - 1], c = P[i + 1];
    const la = Math.hypot(b.x - a.x, b.y - a.y), lc = Math.hypot(c.x - b.x, c.y - b.y);
    const ux = (b.x - a.x) / la, uy = (b.y - a.y) / la, wx = (c.x - b.x) / lc, wy = (c.y - b.y) / lc;
    const p0 = { x: b.x - ux * t[i], y: b.y - uy * t[i] };
    const p1 = { x: b.x + wx * t[i], y: b.y + wy * t[i] };
    addLine(segs, cur, p0);
    const r = t[i] / Math.tan(th[i] / 2);
    const sg = turnSign[i];
    // centre: to the turning side of the incoming direction
    const cx = p0.x - uy * sg * r, cy = p0.y + ux * sg * r;
    const a0 = Math.atan2(p0.y - cy, p0.x - cx);
    segs.push({ k: 1, cx, cy, r, a0, da: sg * th[i], len: r * th[i] });
    cur = p1;
  }
  const cum: number[] = [];
  let len = 0;
  for (const sg of segs) { cum.push(len); len += sg.len; }
  const bends: Track['bends'] = [];
  segs.forEach((sg, i) => { if (sg.k === 1) bends.push({ s0: cum[i], s1: cum[i] + sg.len, r: sg.r }); });
  const tr: Track = { segs, cum, len, src: pts, zones: [], bends };
  if (pf) tr.zones = findZones(tr, spec, pf);
  return tr;
}

/** Rear-axle pose at distance s along the track (clamped to its ends). */
export function poseAt(tr: Track, s: number, hint = { i: 0 }): Pose {
  if (!tr.segs.length) return { x: 0, y: 0, h: 0 };
  s = Math.max(0, Math.min(tr.len, s));
  let i = Math.min(hint.i, tr.segs.length - 1);
  if (tr.cum[i] > s) i = 0;
  while (i < tr.segs.length - 1 && tr.cum[i + 1] <= s) i++;
  hint.i = i;
  const sg = tr.segs[i], u = s - tr.cum[i];
  if (sg.k === 0) return { x: sg.x + sg.dx * u, y: sg.y + sg.dy * u, h: Math.atan2(sg.dy, sg.dx) };
  const a = sg.a0 + sg.da * (u / sg.len);
  return { x: sg.cx + Math.cos(a) * sg.r, y: sg.cy + Math.sin(a) * sg.r, h: a + Math.sign(sg.da) * (Math.PI / 2) };
}

/** Middle of the body for a rear-axle pose. */
export function bodyCentre(p: Pose, spec: CarSpec): Pt {
  return { x: p.x + Math.cos(p.h) * spec.rc, y: p.y + Math.sin(p.h) * spec.rc };
}

/** The four corners of a body (centre c, heading h), grown by `m` all round. */
export function corners(c: Pt, h: number, spec: CarSpec, m = 0): Pt[] {
  const ax = Math.cos(h), ay = Math.sin(h);
  const hl = spec.len / 2 + m, hw = spec.wid / 2 + m;
  return [
    { x: c.x + ax * hl - ay * hw, y: c.y + ay * hl + ax * hw },
    { x: c.x + ax * hl + ay * hw, y: c.y + ay * hl - ax * hw },
    { x: c.x - ax * hl + ay * hw, y: c.y - ay * hl - ax * hw },
    { x: c.x - ax * hl - ay * hw, y: c.y - ay * hl + ax * hw },
  ];
}

/** Separating-axis test of two bodies. */
export function overlap(a: Pt, ah: number, as: CarSpec, b: Pt, bh: number, bs: CarSpec, m = 0): boolean {
  const A = corners(a, ah, as, m), B = corners(b, bh, bs, 0);
  for (const h of [ah, ah + Math.PI / 2, bh, bh + Math.PI / 2]) {
    const ax = Math.cos(h), ay = Math.sin(h);
    let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
    for (const p of A) { const d = p.x * ax + p.y * ay; if (d < a0) a0 = d; if (d > a1) a1 = d; }
    for (const p of B) { const d = p.x * ax + p.y * ay; if (d < b0) b0 = d; if (d > b1) b1 = d; }
    if (a1 < b0 || b1 < a0) return false;
  }
  return true;
}

/** The crossings and one-lane stretches the track passes, with the quarter-tiles the body sweeps in each. */
function findZones(tr: Track, spec: CarSpec, pf: PathFinder): Zone[] {
  const zones: Zone[] = [];
  const { w, h, tiles } = pf.map;
  const road = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && tiles[y * w + x] === TILE_ROAD;
  /** a crossing's top-left tile: crossings are 2×2 blocks of junction tiles */
  const boxOf = (tx: number, ty: number): string | null => {
    if (!pf.junction(tx, ty)) return null;
    const x0 = pf.junction(tx - 1, ty) ? tx - 1 : tx, y0 = pf.junction(tx, ty - 1) ? ty - 1 : ty;
    return `${x0},${y0}`;
  };
  const narrow = (tx: number, ty: number): string | null => {
    if (!road(tx, ty) || pf.junction(tx, ty)) return null;
    // a road tile with lots (or water) on both sides across the street
    const horizRun = road(tx - 1, ty) || road(tx + 1, ty);
    const a = horizRun ? road(tx, ty - 1) : road(tx - 1, ty), b = horizRun ? road(tx, ty + 1) : road(tx + 1, ty);
    if (a || b) return null;
    // the stretch is keyed by its first tile
    let x = tx, y = ty;
    if (horizRun) while (road(x - 1, y) && !pf.junction(x - 1, y) && !road(x - 1, y - 1) && !road(x - 1, y + 1)) x--;
    else while (road(x, y - 1) && !pf.junction(x, y - 1) && !road(x - 1, y - 1) && !road(x + 1, y - 1)) y--;
    return `${x},${y}`;
  };
  const step = 0.1;
  const hint = { i: 0 };
  let open: { key: string; mask: number; first: number; last: number } | null = null;
  const flush = () => {
    if (!open) return;
    zones.push({ key: open.key, mask: open.mask, sIn: Math.max(0, open.first), sOut: open.last });
    open = null;
  };
  for (let s = -spec.len; s <= tr.len + spec.len; s += step) {
    const p = poseAt(tr, Math.max(0, Math.min(tr.len, s)), hint);
    // the body at this rear-axle distance: beyond the track's ends it slides on along the end heading
    const ext = s < 0 ? s : s > tr.len ? s - tr.len : 0;
    const q = { x: p.x + Math.cos(p.h) * ext, y: p.y + Math.sin(p.h) * ext, h: p.h };
    const c = bodyCentre(q, spec);
    const cs = corners(c, q.h, spec);
    let hit: { key: string; mask: number } | null = null;
    // sample the body outline and middle for the tiles it covers
    const pts = [...cs, c, { x: (cs[0].x + cs[1].x) / 2, y: (cs[0].y + cs[1].y) / 2 }, { x: (cs[2].x + cs[3].x) / 2, y: (cs[2].y + cs[3].y) / 2 }];
    for (const pt of pts) {
      const tx = Math.floor(pt.x), ty = Math.floor(pt.y);
      const bx = boxOf(tx, ty);
      if (bx) {
        const [x0, y0] = bx.split(',').map(Number);
        const bit = 1 << ((ty - y0) * 2 + (tx - x0));
        if (!hit) hit = { key: 'j:' + bx, mask: 0 };
        if (hit.key === 'j:' + bx) hit.mask |= bit;
        continue;
      }
      const nk = narrow(tx, ty);
      // one way at a time: the mask says which way
      if (nk && !hit) hit = { key: 'n:' + nk, mask: Math.cos(q.h) + Math.sin(q.h) > 0 ? 16 : 32 };
    }
    if (hit) {
      // s here is the rear-axle distance at which the body first touches: the front reaches it
      if (open && open.key === hit.key) { open.mask |= hit.mask; open.last = s; }
      else { flush(); open = { key: hit.key, mask: hit.mask, first: s, last: s }; }
    } else if (open && s - open.last > 0.3) flush();
  }
  flush();
  return zones;
}

// ---------- the driving state ----------
export interface DriveState {
  /** origin pose of the track (rear axle) */
  o: Pose;
  /** distance travelled along the track (rear axle) */
  s: number;
  /** route length when the track was built (to recognise it after loading) */
  n: number;
  /** current acceleration */
  a: number;
  /** seconds waiting (stopped with somewhere to go) and why */
  w: number;
  why?: string;
  /** reserved zone (key) and its quarter-tiles, and the tick the car first asked for it */
  jx?: string;
  jm?: number;
  arr?: number;
  /** brake point for the debug view: where it starts slowing for the stop */
  bp?: number;
  /** times it has looked for another road on this drive */
  rr?: number;
}

export const specOf = (v: Vehicle): CarSpec => CAR_SPEC[v.model] ?? CAR_SPEC.sedan;
/** Rear-axle pose of a car from its body centre and heading. */
export function rearPose(v: Vehicle): Pose {
  const sp = specOf(v);
  const h = v.hd ?? faceAngle(v.face);
  return { x: v.x - Math.cos(h) * sp.rc, y: v.y - Math.sin(h) * sp.rc, h };
}
/** Acceleration from standstill and braking for a car's top speed. */
export function accelOf(spec: CarSpec, vmax: number) {
  // a = a0·(1 − (v/vmax)²) reaches 90 % after atanh(0.9)·vmax/a0
  return { a0: (1.4722 * vmax) / spec.t90, b: vmax / spec.tStop };
}
