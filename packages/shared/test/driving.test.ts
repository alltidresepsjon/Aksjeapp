// Car driving (brief 04): lanes, bends, queues, crossings, kerb parking, whole-trip orders, save/load.
import { describe, expect, it } from 'vitest';
import { DT, activateChapter, citySave, loadCity, newCity, type Vehicle } from '../src';
import { anyOverlap, car, city, crew, crossing, laneIn, laneOut, onRoad, run } from './driveHelpers';

describe('driving', () => {
  it('01 · a straight street: sets off from zero, holds speed over the waypoints, stops to exactly zero, no creep', () => {
    const w = city();
    const j = crossing(w);
    const a = laneIn(w, j, 0, 6), b = laneOut(w, j, 0, 6);
    const v = car(w, 'sedan', a.x, a.y, 0);
    expect(w.driveTo(v, b)).toBeNull();
    let maxV = 0, dips = 0, last = 0, stoppedAt = -1, creep = 0;
    run(w, 12, () => {
      const s = v.spd ?? 0;
      maxV = Math.max(maxV, s);
      if (s < last - 0.4 && Math.hypot(v.x - b.x, v.y - b.y) > 3) dips++;
      if (stoppedAt < 0 && s === 0 && maxV > 1) stoppedAt = w.s.tick;
      if (stoppedAt >= 0 && w.s.tick > stoppedAt && (v.spd ?? 0) > 0) creep++;
      last = s;
    });
    expect(maxV).toBeGreaterThan(3.5);
    expect(dips).toBe(0);
    expect(stoppedAt).toBeGreaterThan(0);
    expect(creep).toBe(0);
    expect(v.spd).toBe(0);
    expect(Math.hypot(v.x - b.x, v.y - b.y)).toBeLessThan(0.8);
  });

  for (const model of ['roadster', 'truck'] as const) {
    it(`02 · every right and left turn at a crossing keeps the whole ${model} on the road and in lane`, () => {
      for (let d = 0; d < 4; d++) for (const turn of [1, 3]) {
        const w = city();
        const j = crossing(w);
        const out = (d + turn) % 4;
        const a = laneIn(w, j, d, 6), b = laneOut(w, j, out, 6);
        const v = car(w, model, a.x, a.y, d * Math.PI / 2);
        expect(w.driveTo(v, b), `d${d} t${turn}`).toBeNull();
        let off = 0, jumps = 0, lastH = v.hd!;
        run(w, 14, () => {
          if (!onRoad(w, v)) off++;
          const dh = Math.abs(Math.atan2(Math.sin(v.hd! - lastH), Math.cos(v.hd! - lastH)));
          if (dh > 0.5) jumps++;
          lastH = v.hd!;
        });
        expect(off, `${model} from ${d} turning ${turn === 1 ? 'right' : 'left'}: ticks off the road`).toBe(0);
        expect(jumps, 'heading jumps').toBe(0);
        expect(v.spd).toBe(0);
        expect(Math.hypot(v.x - b.x, v.y - b.y), `${model} d${d} t${turn} arrives`).toBeLessThan(1.2);
        // it ends up driving the exit's way, in that lane
        expect(Math.abs(Math.atan2(Math.sin(v.hd! - out * Math.PI / 2), Math.cos(v.hd! - out * Math.PI / 2)))).toBeLessThan(0.1);
      }
    });
  }

  it('04 · a new order behind the car: no turning on the spot, it goes on and comes round', () => {
    const w = city();
    const j = crossing(w);
    const a = laneIn(w, j, 0, 6), b = laneOut(w, j, 0, 6);
    const v = car(w, 'sedan', a.x, a.y, 0);
    w.driveTo(v, b);
    run(w, 1.2);
    expect(v.spd).toBeGreaterThan(1);
    const back = laneIn(w, j, 2, -8);
    expect(w.driveTo(v, back)).toBeNull();
    let maxTurn = 0, standTurn = 0, lastH = v.hd!;
    run(w, 30, () => {
      const dh = Math.abs(Math.atan2(Math.sin(v.hd! - lastH), Math.cos(v.hd! - lastH)));
      maxTurn = Math.max(maxTurn, dh);
      if ((v.spd ?? 0) < 0.05 && dh > 1e-3) standTurn++;
      lastH = v.hd!;
    });
    expect(maxTurn).toBeLessThan(0.5);
    expect(standTurn).toBe(0);
    expect(Math.hypot(v.x - back.x, v.y - back.y)).toBeLessThan(3.3);
  });

  it('05 · a queue of five: the first stops for five seconds, the rest wait at a distance and go on in the same order', () => {
    const w = city();
    const j = crossing(w);
    const ids = crew(w).map((u) => u.id);
    expect(ids.length).toBeGreaterThanOrEqual(5);
    const cars: Vehicle[] = [];
    // bumper to bumper beyond the crossing and over the next one (skipping its box), the truck in front
    const at = [12.1, 10.2, 6.0, 4.1, 2.2];
    for (let i = 0; i < 5; i++) {
      const p = laneOut(w, j, 0, at[i]);
      cars.push(car(w, i === 0 ? 'truck' : 'sedan', p.x, p.y, 0, ids[i]));
    }
    // each to its own stop further down the street, the first one furthest (nobody has to pass anybody)
    const goal = laneOut(w, j, 0, 22);
    cars.forEach((c, i) => expect(w.driveTo(c, laneOut(w, j, 0, 22 - i * 1.9))).toBeNull());
    let clash: number[] | null = null, minGap = Infinity, order: number[] = [];
    for (let i = 0; i < 40 / DT; i++) {
      if (i === 80) order = cars.map((c) => c.x);
      // the first car brakes and stands for five seconds
      if (i > 10 && i < 60 && cars[0].drv) { cars[0].spd = Math.max(0, (cars[0].spd ?? 0) - 1); cars[0].drv.n = 0; }
      w.tick();
      clash = clash ?? anyOverlap(w);
      if (i < 150) for (let k = 1; k < 5; k++) minGap = Math.min(minGap, Math.hypot(cars[k].x - cars[k - 1].x, cars[k].y - cars[k - 1].y));
    }
    expect(clash).toBeNull();
    expect(minGap).toBeGreaterThan(1.5);
    // order kept along the street while they queue and set off again (x grows the way they drive);
    // at the end each takes its own kerb spot near the goal
    const xs = order;
    for (let k = 1; k < 5; k++) expect(xs[k]).toBeLessThan(xs[k - 1]);
    for (const c of cars) { expect(onRoad(w, c)).toBe(true); expect(c.spd).toBe(0); }
    // everybody got moving again and parked: nobody stands in the lane forever
    for (const c of cars) expect(c.path.length, `car ${c.id} done`).toBe(0);
  });

  it('06 · four cars arrive at a crossing at once: all get through, no driving through each other', () => {
    const w = city();
    const j = crossing(w);
    const ids = crew(w).map((u) => u.id);
    const cars: Vehicle[] = [];
    const goals: { x: number; y: number }[] = [];
    for (let d = 0; d < 4; d++) {
      const a = laneIn(w, j, d, 4);
      cars.push(car(w, 'sedan', a.x, a.y, d * Math.PI / 2, ids[d]));
      // two straight on, one turning left across oncoming traffic, one turning right
      const out = d === 2 ? (d + 3) % 4 : d === 3 ? (d + 1) % 4 : d;
      goals.push(laneOut(w, j, out, 6));
    }
    cars.forEach((c, i) => expect(w.driveTo(c, goals[i])).toBeNull());
    let clash: number[] | null = null;
    run(w, 30, () => { clash = clash ?? anyOverlap(w); });
    expect(clash).toBeNull();
    cars.forEach((c, i) => expect(Math.hypot(c.x - goals[i].x, c.y - goals[i].y), `car ${i}`).toBeLessThan(3.3));
  });

  it('07 · a parked car in the lane stays solid: the driven car passes it or finds another way, never through it', () => {
    const w = city();
    const j = crossing(w);
    const a = laneIn(w, j, 0, 6), b = laneOut(w, j, 0, 6);
    const parked = w.addVehicle('P', 'sedan', laneIn(w, j, 0, 3));
    parked.hd = 0;
    const v = car(w, 'sedan', a.x, a.y, 0);
    expect(w.driveTo(v, b)).toBeNull();
    let clash: number[] | null = null;
    run(w, 30, () => { clash = clash ?? anyOverlap(w); });
    expect(clash).toBeNull();
    expect(v.spd).toBe(0);
    expect(Math.hypot(v.x - b.x, v.y - b.y)).toBeLessThan(4);
    expect(v.path.length).toBe(0);
  });

  it('08 · two cars for the same shop take different kerb spots, and the riders walk to the door', () => {
    const w = city();
    const home = w.byTag('foundry.hq')[0];
    const shop = w.s.buildings.filter((b) => b.district === 0 && b.type !== 'hq' && !b.owner && Math.hypot(b.door.x - home.door.x, b.door.y - home.door.y) > 10)
      .sort((a, z) => Math.hypot(a.door.x - home.door.x, a.door.y - home.door.y) - Math.hypot(z.door.x - home.door.x, z.door.y - home.door.y))[0];
    const ids = crew(w).map((u) => u.id);
    const s0 = w.pf.nearestWalkable({ x: home.door.x + 1, y: home.door.y });
    const v1 = car(w, 'sedan', s0.x, s0.y, w.streetHeading(s0), ids[0]);
    const s1 = w.pf.nearestWalkable({ x: home.door.x - 2, y: home.door.y });
    const v2 = car(w, 'roadster', s1.x, s1.y, w.streetHeading(s1), ids[1]);
    expect(w.driveTo(v1, shop.door, shop.id)).toBeNull();
    expect(w.driveTo(v2, shop.door, shop.id)).toBeNull();
    expect(v1.park && v2.park).toBeTruthy();
    expect(Math.hypot(v1.park!.x - v2.park!.x, v1.park!.y - v2.park!.y)).toBeGreaterThan(1.4);
    let clash: number[] | null = null;
    run(w, 40, () => { clash = clash ?? anyOverlap(w); });
    expect(clash).toBeNull();
    for (const v of [v1, v2]) { expect(v.at).toBe(shop.id); expect(onRoad(w, v)).toBe(true); }
  });

  it('09 · the whole trip is one order: by car to the kerb, out on the pavement, then the job at the door', () => {
    const w = city();
    const home = w.byTag('foundry.hq')[0];
    // a business a few blocks off (close by, the crew would simply walk)
    const shop = w.s.buildings.filter((b) => b.district === 0 && !b.owner && ['grocer', 'diner', 'barber', 'laundry', 'tailor', 'bakery'].includes(b.type) && Math.hypot(b.door.x - home.door.x, b.door.y - home.door.y) > 9)
      .sort((a, z) => Math.hypot(a.door.x - home.door.x, a.door.y - home.door.y) - Math.hypot(z.door.x - home.door.x, z.door.y - home.door.y))[0];
    const team = crew(w).slice(0, 3);
    const s0 = w.pf.nearestWalkable({ x: home.door.x + 1, y: home.door.y });
    const v = car(w, 'sedan', s0.x, s0.y, w.streetHeading(s0), team[0].id);
    for (const u of team.slice(1)) w.board(u, v);
    expect(v.seats.length).toBe(3);
    // a full car says so, and nobody is left half-boarded
    const extra = crew(w).filter((u) => u.loc === 'street').slice(0, 3);
    if (extra.length >= 2) {
      const r = w.command('P', { c: 'board', units: extra.map((u) => u.id), v: v.id });
      expect(typeof r === 'string' || r === null).toBe(true);
      expect(v.seats.length).toBeLessThanOrEqual(4);
    }
    expect(w.command('P', { c: 'act', units: team.map((u) => u.id), b: shop.id, act: 'extort' })).toBeNull();
    expect(v.trip).toBeTruthy();
    let out = -1;
    for (let i = 0; i < 60 / DT && out < 0; i++) { w.tick(); if (team.every((u) => u.loc !== 'car')) out = w.s.tick; }
    expect(out).toBeGreaterThan(0);
    expect(v.trip).toBeUndefined();
    expect(v.spd).toBe(0);
    // the riders are on the street, on their way to (or at) the shop's door, each once
    for (const u of team) {
      expect(u.loc).not.toBe('car');
      expect(Math.hypot(u.x - shop.door.x, u.y - shop.door.y)).toBeLessThan(6);
    }
    expect(new Set(w.s.units.map((u) => u.id)).size).toBe(w.s.units.length);
  });

  it('10 · four crates: saved mid-bend and loaded, the trip ends exactly as without the break', () => {
    const play = (breakAt: number | null) => {
      let w = city(7);
      const j = crossing(w);
      const a = laneIn(w, j, 0, 6), b = laneOut(w, j, 1, 6);
      const v = car(w, 'truck', a.x, a.y, 0);
      v.cargo = 4;
      w.driveTo(v, b);
      const id = v.id;
      for (let i = 0; i < 25 / DT; i++) {
        if (breakAt !== null && i === breakAt) w = loadCity(JSON.parse(JSON.stringify(citySave(w))));
        w.tick();
      }
      const u = w.vehicle(id)!;
      return { x: u.x, y: u.y, h: u.hd, c: u.cargo, t: w.s.tick };
    };
    const clean = play(null);
    // find a tick inside the bend: the truck's heading is between two axes
    const w = city(7);
    const j = crossing(w);
    const a = laneIn(w, j, 0, 6), b = laneOut(w, j, 1, 6);
    const v = car(w, 'truck', a.x, a.y, 0);
    w.driveTo(v, b);
    let mid = -1;
    for (let i = 0; i < 25 / DT && mid < 0; i++) { w.tick(); const f = (v.hd! / (Math.PI / 2)) % 1; if (f > 0.3 && f < 0.7) mid = i + 1; }
    expect(mid).toBeGreaterThan(0);
    const broken = play(mid);
    expect(broken).toEqual(clean);
    expect(broken.c).toBe(4);
  });

  it('11 · no road into a locked district: the car is told so and does not move', () => {
    const w = city();
    const open = w.s.open!;
    let shut = -1;
    for (let i = 0; i < w.map.tiles.length && shut < 0; i++) if (w.map.tiles[i] === 0 && w.map.dmask[i] && (w.map.dmask[i] & open) === 0) shut = i;
    expect(shut).toBeGreaterThanOrEqual(0);
    const home = w.byTag('foundry.hq')[0];
    const s0 = w.pf.nearestWalkable({ x: home.door.x + 1, y: home.door.y });
    const v = car(w, 'sedan', s0.x, s0.y, w.streetHeading(s0));
    const x0 = v.x, y0 = v.y;
    expect(w.driveTo(v, { x: (shut % w.map.w) + 0.5, y: Math.floor(shut / w.map.w) + 0.5 })).toBe('No road goes there.');
    run(w, 3);
    expect(v.x).toBe(x0); expect(v.y).toBe(y0);
  });

  it('12 · the same orders give the same drive however the frames fall (the simulation runs in fixed ticks)', () => {
    const go = () => {
      const w = city(11);
      const j = crossing(w);
      const ids = crew(w).map((u) => u.id);
      const cs = [0, 1, 2].map((d) => { const a = laneIn(w, j, d, 5); return car(w, d === 1 ? 'truck' : 'sedan', a.x, a.y, d * Math.PI / 2, ids[d]); });
      cs.forEach((c, i) => w.driveTo(c, laneOut(w, j, (i + 1) % 4, 6)));
      run(w, 20);
      return cs.map((c) => [c.x, c.y, c.hd, c.spd]);
    };
    expect(go()).toEqual(go());
  });

  it('16 · three sedans to the Police Precinct on Kettle St (seed 123): every one parks straight or stops with a reason, none waits for ever', () => {
    const w = newCity(123);
    activateChapter(w);
    w.s.vehicles = [];
    const door = (id: number) => w.s.buildings[id].door;
    const road = (p: { x: number; y: number }) => {
      for (let r = 0; r < 5; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
        const x = Math.floor(p.x) + dx, y = Math.floor(p.y) + dy;
        if (w.map.tiles[y * w.map.w + x] === 0 && !w.pf.junction(x, y)) return { x: x + 0.5, y: y + 0.5 };
      }
      return p;
    };
    const cars = [330, 334, 338].map((b) => { const v = w.addVehicle('P', 'sedan', road(door(b))); v.seats.push(-1); return v; });
    const toasts: string[] = [];
    const t0 = w.toast.bind(w);
    w.toast = (f, text, ...rest) => { toasts.push(text); return t0(f, text, ...rest); };
    for (const v of cars) expect(w.driveTo(v, door(327), 327)).toBeNull();
    let clash: unknown = null;
    run(w, 90, () => { clash = clash ?? anyOverlap(w); });
    expect(clash).toBeNull();
    for (const v of cars) {
      // done: parked, not waiting
      expect(v.path.length, `car ${v.id} still driving: ${v.drv?.why}`).toBe(0);
      if (v.at === 327) {
        expect(Math.abs(Math.sin(2 * (v.hd ?? 0))), `car ${v.id} parks straight`).toBeLessThan(0.17);
        expect(Math.hypot(v.x - door(327).x, v.y - door(327).y)).toBeLessThan(9.5);
      }
    }
    // a car that did not get its building said why
    expect(toasts.length).toBeGreaterThanOrEqual(cars.filter((v) => v.at !== 327).length);
  });
});
