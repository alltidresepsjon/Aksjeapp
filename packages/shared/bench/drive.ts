// Repeatable test drive (intern test, not part of the game). Run: npx tsx bench/drive.ts [out.json]
// Fixed city seed, fixed cars, fixed orders: logs travel time, stops, speeds, heading, side-slip, re-plans.
import { writeFileSync } from 'node:fs';
import { DT, VEHICLES, activateChapter, newCity, type Vehicle, type World } from '../src';

type Trip = { name: string; model: Vehicle['model']; from: string; to: (w: World) => { x: number; y: number }; traffic: number };

const bakery = (w: World) => w.byTag('foundry.hq')[0];
/** a shop two blocks away from the bakery that needs at least two turns */
const shop = (w: World) => {
  const b0 = bakery(w);
  const c = w.s.buildings.filter((b) => b.district === 0 && b.type !== 'hq' && b.door.y !== b0.door.y && b.door.x !== b0.door.x)
    .map((b) => ({ b, d: Math.abs(b.door.x - b0.door.x) + Math.abs(b.door.y - b0.door.y) }))
    .filter((x) => x.d > 12 && x.d < 22).sort((a, z) => a.d - z.d || a.b.id - z.b.id);
  return c[0].b;
};
const far = (w: World) => {
  const b0 = bakery(w);
  return w.s.buildings.filter((b) => b.district === 0 && b.type !== 'hq')
    .sort((a, z) => (Math.abs(z.door.x - b0.door.x) + Math.abs(z.door.y - b0.door.y)) - (Math.abs(a.door.x - b0.door.x) + Math.abs(a.door.y - b0.door.y)) || a.id - z.id)[0];
};

const TRIPS: Trip[] = [
  { name: 'sedan bakery→shop, empty street', model: 'sedan', from: 'bakery', to: (w) => shop(w).door, traffic: 0 },
  { name: 'sedan bakery→shop, traffic', model: 'sedan', from: 'bakery', to: (w) => shop(w).door, traffic: 4 },
  { name: 'truck bakery→far shop (delivery)', model: 'truck', from: 'bakery', to: (w) => far(w).door, traffic: 0 },
  { name: 'roadster short trip', model: 'roadster', from: 'bakery', to: (w) => { const d = bakery(w).door; return { x: d.x + 9, y: d.y }; }, traffic: 0 },
];

const heading = (v: Vehicle) => (v.hd !== undefined ? (v.hd * 180) / Math.PI : undefined) ?? [0, 90, 180, 270][((v.face % 4) + 4) % 4] ;

function run(t: Trip) {
  const w = newCity(5);
  activateChapter(w);
  w.s.vehicles = [];
  for (const u of w.s.units) if (u.fam !== 'P') u.loc = 'dead';
  const P = 'P';
  const crew = w.s.units.filter((u) => u.fam === P && u.loc === 'street');
  const b0 = bakery(w);
  const start = w.pf.nearestWalkable({ x: b0.door.x + 1, y: b0.door.y });
  const v = w.addVehicle(P, t.model, start);
  w.board(crew[0], v);
  // the car points the way its route starts (a fair comparison with the old cars, which could turn on the spot)
  { const g = t.to(w); const r = w.pf.findRoad(start, g); const f = r[0]; if (f) { const a = Math.atan2(f.y - start.y, f.x - start.x); v.hd = Math.abs(f.x - start.x) + Math.abs(f.y - start.y) < 0.05 ? 0 : Math.round(a / (Math.PI / 2)) * (Math.PI / 2); v.face = ((Math.round(v.hd / (Math.PI / 2)) % 4) + 4) % 4; } }
  let plans = 0;
  const orig = w.pf.findRoad.bind(w.pf);
  w.pf.findRoad = (...a: Parameters<typeof orig>) => { plans++; return orig(...a); };
  // traffic: slower trucks ahead on the same route (a queue to follow) and one car across the first junction
  const goal = t.to(w);
  const others: Vehicle[] = [];
  const route = w.pf.findRoad(start, goal);
  const along = (dd: number) => {
    let p = { x: start.x, y: start.y };
    for (const q of route) { const l = Math.hypot(q.x - p.x, q.y - p.y); if (dd <= l) return { x: p.x + ((q.x - p.x) / l) * dd, y: p.y + ((q.y - p.y) / l) * dd }; dd -= l; p = q; }
    return p;
  };
  for (let i = 0; i < t.traffic; i++) {
    const roadNear = (p: { x: number; y: number }) => { for (let r = 0; r < 6; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) { const x = Math.floor(p.x) + dx, y = Math.floor(p.y) + dy; if (w.map.tiles[y * w.map.w + x] === 0 && !w.pf.junction(x, y)) return { x: x + 0.5, y: y + 0.5 }; } return p; };
    const at = i < t.traffic - 1 ? along(4 + i * 3.5) : roadNear({ x: route[0].x + 6, y: route[0].y - 6 });
    const o = w.addVehicle(P, i < t.traffic - 1 ? 'truck' : 'sedan', at);
    // the queue points the same way as the route there; the crossing car runs along +y
    if (i < t.traffic - 1) { let p0 = { x: start.x, y: start.y }, rem = 4 + i * 3.5; for (const q of route) { const l = Math.hypot(q.x - p0.x, q.y - p0.y); if (rem <= l) { o.hd = Math.round(Math.atan2(q.y - p0.y, q.x - p0.x) / (Math.PI / 2)) * (Math.PI / 2); break; } rem -= l; p0 = q; } }
    else o.hd = Math.PI / 2;
    if (crew[i + 1]) w.board(crew[i + 1], o); else o.seats = [crew[0].id];
    others.push(o);
  }
  w.command(P, { c: 'drive', v: v.id, x: goal.x, y: goal.y });
  if (process.env.DBG) console.log('PLAN me0', JSON.stringify(v.park), JSON.stringify(v.path));
  others.forEach((o, i) => { const g = i < t.traffic - 1 ? goal : { x: route[0].x + 6, y: route[0].y + 10 }; const e = w.command(P, { c: 'drive', v: o.id, x: g.x, y: g.y }); if (process.env.DBG) console.log('PLAN', o.id, e, JSON.stringify(o.park), JSON.stringify(o.path), o.x.toFixed(2), o.y.toFixed(2)); });
  if (process.env.DBG) console.log('PLAN me', JSON.stringify(v.park), JSON.stringify(v.path));
  plans = 0;
  const log: { t: number; x: number; y: number; spd: number; h: number }[] = [];
  let stops = 0, moving = false, maxSpd = 0, slips = 0, faceChanges = 0, maxTurn = 0, overlaps = 0, crawl = 0;
  let last = { x: v.x, y: v.y, h: heading(v), rx: v.x, ry: v.y };
  let arrivedAt = -1;
  const L = 1.2;
  for (let i = 0; i < 120 / DT; i++) {
    w.tick();
    const spd = v.spd ?? 0, h = heading(v);
    // side-slip is measured at the rear axle (the body pivots about it in a bend)
    const rc = (v as unknown as { hd?: number }).hd === undefined ? 0 : 0.44;
    const rx = v.x - Math.cos((h * Math.PI) / 180) * rc, ry = v.y - Math.sin((h * Math.PI) / 180) * rc;
    const dx = rx - last.rx, dy = ry - last.ry, d = Math.hypot(dx, dy);
    if (d > 1e-3) {
      const ang = (Math.atan2(dy, dx) * 180) / Math.PI;
      let off = Math.abs(((ang - h + 540) % 360) - 180);
      if (off > 90) off = 180 - off; // reversing counts as along the body
      if (off > 30) slips++;
    }
    const turn = Math.abs(((h - last.h + 540) % 360) - 180);
    if (turn > 0.01) faceChanges++;
    maxTurn = Math.max(maxTurn, turn);
    if (v.path.length && spd > 0.3) moving = true;
    if (moving && v.path.length && spd < 0.05) { stops++; moving = false; }
    if (!v.path.length && arrivedAt < 0 && i > 2) arrivedAt = i;
    if (arrivedAt >= 0 && i > arrivedAt && d > 1e-4) crawl++;
    for (const o of others) if (Math.hypot(o.x - v.x, o.y - v.y) < L * 0.8) overlaps++;
    maxSpd = Math.max(maxSpd, spd);
    log.push({ t: +(i * DT).toFixed(1), x: +v.x.toFixed(3), y: +v.y.toFixed(3), spd: +spd.toFixed(3), h: +h.toFixed(1) });
    last = { x: v.x, y: v.y, h, rx, ry };
    if (process.env.DBG && t.traffic && i % 5 === 0) console.log(i, v.x.toFixed(2), v.y.toFixed(2), spd.toFixed(2), v.drv?.why, v.drv?.w?.toFixed(1), v.path.length, others.map((o) => `${o.id}:rr${o.drv?.rr}w${o.drv?.w?.toFixed(0)}p${o.path.length}:${o.x.toFixed(1)},${o.y.toFixed(1)},${(o.spd ?? 0).toFixed(1)},${o.drv?.why ?? ''}`).join(' '));
    if (arrivedAt >= 0 && i > arrivedAt + 30) break;
  }
  if (arrivedAt < 0 && process.env.DBG2) console.log("STUCK", v.x.toFixed(2), v.y.toFixed(2), v.drv?.why, v.drv?.w.toFixed(1), JSON.stringify(v.path), JSON.stringify(v.park), others.map((o) => `${o.model} ${o.x.toFixed(1)},${o.y.toFixed(1)} ${o.drv?.why ?? ""} ${o.path.length}`));
  return {
    name: t.name, model: t.model, topSpeed: VEHICLES[t.model].speed,
    travelTime: arrivedAt < 0 ? null : +(arrivedAt * DT).toFixed(1),
    endDist: +Math.hypot(v.x - goal.x, v.y - goal.y).toFixed(2),
    stopsOnTheWay: stops, maxSpeed: +maxSpd.toFixed(2), sideSlipTicks: slips, headingChanges: faceChanges, maxHeadingJumpDeg: +maxTurn.toFixed(1),
    replans: plans, overlapTicks: overlaps, crawlAfterStop: crawl, log,
  };
}

const out = TRIPS.map(run);
for (const r of out) { const { log, ...rest } = r; console.log(JSON.stringify(rest)); void log; }
if (process.argv[2]) writeFileSync(process.argv[2], JSON.stringify(out, null, 1));
