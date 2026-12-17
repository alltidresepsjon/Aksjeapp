// Parking at the same goal (04b, intern test, not part of the game). Run: npx tsx bench/park.ts [sweep|three|real]
// Seed 123, first district.
//  sweep: one car at a time from Gino's Garage to every reachable door, four buyable models.
//  three: three sedans from the door points of buildings 330, 334 and 338 to the same target, 180 sim-seconds each.
//  real:  the same three, starting from the kerb spots the game itself gives them at those buildings.
import { DT, activateChapter, newCity, corners, overlap, type Vehicle, type World } from '../src';
import { specOf } from '../src/sim/drive';

const MODELS: Vehicle['model'][] = ['roadster', 'sedan', 'truck', 'armored'];
function fresh() {
  const w = newCity(123);
  activateChapter(w);
  w.s.vehicles = [];
  for (const u of w.s.units) if (u.fam !== 'P') u.loc = 'dead';
  return w;
}
const tile = (w: World, x: number, y: number) => w.map.tiles[Math.floor(y) * w.map.w + Math.floor(x)];
const onRoad = (w: World, v: Vehicle) => corners({ x: v.x, y: v.y }, v.hd ?? 0, specOf(v), -0.02).every((c) => tile(w, c.x, c.y) === 0);
/** Buildings whose door a car can reach in the open part of the city. */
const district0 = (w: World) => {
  const from = laneNear(w, { x: 83.5, y: 56.5 });
  return w.s.buildings.filter((b) => !b.dead && w.pf.findRoad(from, b.door).length > 0);
};

/** A road point in a lane, in front of a door (not in a crossing). */
function laneNear(w: World, p: { x: number; y: number }) {
  let best: { x: number; y: number } | null = null, bd = Infinity;
  for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
    const tx = Math.floor(p.x) + dx, ty = Math.floor(p.y) + dy;
    if (tile(w, tx, ty) !== 0 || w.pf.junction(tx, ty)) continue;
    const d = Math.hypot(tx + 0.5 - p.x, ty + 0.5 - p.y);
    if (d < bd) { bd = d; best = { x: tx + 0.5, y: ty + 0.5 }; }
  }
  return best!;
}
/** A sedan with a driver standing at pt. */
function carAt(w: World, model: Vehicle['model'], at: { x: number; y: number }, h?: number) {
  const v = w.addVehicle('P', model, at);
  if (h !== undefined) { v.hd = h; v.face = ((Math.round(h / (Math.PI / 2)) % 4) + 4) % 4; }
  const u = w.s.units.find((x) => x.fam === 'P' && x.loc === 'street' && x.car === undefined);
  if (u) w.board(u, v);
  else v.seats.push(-1);
  return v;
}

type Res = 'arrived' | 'stopped short' | 'no route' | 'waiting';
function drive(w: World, cars: Vehicle[], dest: number, secs: number) {
  const door = w.s.buildings[dest].door;
  const out = cars.map((v) => ({ res: 'waiting' as Res, t: secs, dist: 0, why: '' as string | undefined, msg: w.driveTo(v, door, dest) }));
  out.forEach((o) => { if (o.msg) o.res = 'no route'; });
  let offTicks = 0, overlapTicks = 0, crooked = 0;
  for (let i = 1; i <= secs / DT; i++) {
    w.tick();
    cars.forEach((v, k) => {
      if (out[k].res !== 'waiting' || v.path.length) return;
      out[k].t = +(i * DT).toFixed(1);
      out[k].dist = +Math.hypot(v.x - door.x, v.y - door.y).toFixed(2);
      out[k].res = v.at === dest ? 'arrived' : 'stopped short';
      (out[k] as { h?: number }).h = +(v.hd ?? 0).toFixed(2);
      if (out[k].res === 'arrived' && Math.abs(Math.sin(2 * (v.hd ?? 0))) > 0.17) crooked++;
    });
    for (const v of cars) if (!onRoad(w, v)) offTicks++;
    for (let a = 0; a < cars.length; a++) for (let b = a + 1; b < cars.length; b++) {
      const A = cars[a], B = cars[b];
      if (Math.hypot(A.x - B.x, A.y - B.y) < 3 && overlap({ x: A.x, y: A.y }, A.hd ?? 0, specOf(A), { x: B.x, y: B.y }, B.hd ?? 0, specOf(B), -0.02)) overlapTicks++;
    }
    if (out.every((o) => o.res !== 'waiting')) break;
  }
  cars.forEach((v, k) => { if (out[k].res === 'waiting') out[k].why = v.drv?.why; });
  return { out, offTicks, overlapTicks, crooked };
}

const mode = process.argv[2] ?? 'all';
const tally = (rs: Res[]) => rs.reduce((m, r) => ((m[r] = (m[r] ?? 0) + 1), m), {} as Record<string, number>);

if (mode === 'sweep' || mode === 'all') {
  const w0 = fresh();
  const garage = { x: 83.5, y: 56.5 };
  const ids = district0(w0).map((b) => b.id);
  for (const model of MODELS) {
    const res: Res[] = [], times: number[] = [], far: number[] = [];
    let off = 0, reach = 0, crook = 0;
    for (const id of ids) {
      const w = fresh();
      const v = carAt(w, model, laneNear(w, garage));
      const r = drive(w, [v], id, 180);
      if (r.out[0].res === 'no route') continue;
      reach++;
      res.push(r.out[0].res); off += r.offTicks; crook += r.crooked;
      if (r.out[0].res === 'arrived') { times.push(r.out[0].t); far.push(r.out[0].dist); }
    }
    times.sort((a, b) => a - b);
    console.log(JSON.stringify({ test: 'sweep', model, reachable: reach, ...tally(res), crookedParks: crook, offRoadTicks: off, medianTime: times[times.length >> 1], maxDoorDist: Math.max(...far) }));
  }
}

function threeCars(w: World, real: boolean) {
  const cars: Vehicle[] = [];
  for (const from of [330, 334, 338]) {
    const b = w.s.buildings[from];
    if (real) {
      // where the game parks a sedan for this building
      const probe = carAt(w, 'sedan', laneNear(w, b.door));
      w.driveTo(probe, b.door, from);
      const p = probe.park;
      w.s.vehicles = w.s.vehicles.filter((x) => x !== probe);
      for (const u of w.s.units) if (u.car === probe.id) { u.car = undefined; u.loc = 'street'; }
      cars.push(carAt(w, 'sedan', p ? { x: p.x, y: p.y } : laneNear(w, b.door), p?.h));
      const c = cars[cars.length - 1]; c.park = { x: c.x, y: c.y, h: c.hd ?? 0 }; c.at = from;
    } else cars.push(carAt(w, 'sedan', laneNear(w, b.door)));
  }
  return cars;
}
function three(real: boolean, only?: number) {
  const w0 = fresh();
  const ids = only !== undefined ? [only] : district0(w0).map((b) => b.id).filter((id) => ![330, 334, 338].includes(id));
  const all: Res[] = [];
  const bad: unknown[] = [];
  let off = 0, ov = 0, tries = 0, crook = 0;
  for (const id of ids) {
    const w = fresh();
    const cars = threeCars(w, real);
    const r = drive(w, cars, id, 180);
    if (r.out.every((o) => o.res === 'no route')) continue;
    tries++;
    off += r.offTicks; ov += r.overlapTicks; crook += r.crooked;
    for (const o of r.out) { all.push(o.res); if (o.res !== 'arrived' || Math.abs(Math.sin(2 * ((o as { h?: number }).h ?? 0))) > 0.17) bad.push({ id, ...o }); }
  }
  console.log(JSON.stringify({ test: real ? 'three from kerb spots' : 'three from door points', targets: tries, cars: all.length, ...tally(all), crookedParks: crook, offRoadTicks: off, overlapTicks: ov }));
  if (process.env.VERBOSE) for (const b of bad) console.log('  ', JSON.stringify(b));
}
if (mode === '327') three(false, 327);
if (mode === 'trace') {
  const w = fresh();
  const id = +(process.argv[3] ?? 327);
  const cars = threeCars(w, process.argv[4] === 'real');
  const door = w.s.buildings[id].door;
  cars.forEach((v) => w.driveTo(v, door, id));
  const every = +(process.env.EVERY ?? 10);
  console.log('door', door, 'start', cars.map((v) => [v.id, v.x.toFixed(2), v.y.toFixed(2), (v.hd ?? 0).toFixed(2), v.park && [v.park.x.toFixed(2), v.park.y.toFixed(2)]]));
  for (let i = 1; i <= 1800; i++) {
    w.tick();
    if (i % every === 0) console.log((i * DT).toFixed(1), cars.map((v) => `${v.id}:${v.x.toFixed(2)},${v.y.toFixed(2)} h${(v.hd ?? 0).toFixed(2)} sp${(v.spd ?? 0).toFixed(1)} n${v.path.length} ${v.drv?.why ?? ''} w${(v.drv?.w ?? 0).toFixed(0)} rr${v.drv?.rr ?? 0} park${v.park ? v.park.x.toFixed(1) + ',' + v.park.y.toFixed(1) : '-'}`).join(' | '));
  }
}
if (mode === 'three' || mode === 'all') three(false);
if (mode === 'real' || mode === 'all') three(true);
