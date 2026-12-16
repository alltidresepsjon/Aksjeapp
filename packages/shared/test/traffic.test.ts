import { describe, expect, it } from 'vitest';
import { CHAPTERS, DT, buildChapterWorld, carAhead, mustYield, newCampaign } from '../src';

describe('traffic', () => {
  it('sees a car straight ahead in its lane, not one in the other lane or behind', () => {
    expect(carAhead({ x: 0, y: 0 }, 0, { x: 1.5, y: 0.1 })).toBe(true);
    expect(carAhead({ x: 0, y: 0 }, 0, { x: 1.5, y: 1 })).toBe(false);
    expect(carAhead({ x: 0, y: 0 }, 0, { x: -1.5, y: 0 })).toBe(false);
    expect(carAhead({ x: 0, y: 0 }, 3, { x: 0, y: -1.2 })).toBe(true);
  });
  it('lets only one of two cars that block each other go', () => {
    const a = { id: 1, x: 0, y: 0 }, b = { id: 2, x: 0.3, y: 1.2 };
    // a heads +x, b heads -y: each has the other in its box
    expect(carAhead(a, 0, { x: 1, y: 0 })).toBe(true);
    const ya = mustYield(a, 0, { id: 2, x: 1, y: 0.2 }, 2, true);
    const yb = mustYield({ id: 2, x: 1, y: 0.2 }, 2, a, 0, true);
    expect(ya !== yb).toBe(true);
    void b;
  });
  it('a car following another along the same street keeps its distance', () => {
    const save = newCampaign(9);
    const w = buildChapterWorld(CHAPTERS[0], save, save.roster.map((r) => r.id), 9);
    const nico = w.s.units.find((u) => u.fam === 'P')!;
    // two driven cars on the same lane, the second right behind the first
    // a long straight street: the first map row that is road for 20 tiles in a row
    const { w: mw, h: mh, tiles } = w.map;
    let row = -1, x0 = 0;
    for (let y = 0; y < mh && row < 0; y++) for (let x = 0; x + 20 < mw; x++) {
      let ok = true;
      for (let k = 0; k < 20; k++) if (tiles[y * mw + x + k] !== 0 || tiles[(y + 1) * mw + x + k] !== 0) { ok = false; break; }
      if (ok) { row = y; x0 = x; break; }
    }
    expect(row).toBeGreaterThanOrEqual(0);
    const goal = { x: x0 + 19.5, y: row + 1.5 };
    // two driven cars in the same lane, the second right behind the first, both heading the same way
    const lead = w.addVehicle('P', 'sedan', { x: x0 + 4.5, y: row + 1.5 });
    const back = w.addVehicle('P', 'sedan', { x: x0 + 2.5, y: row + 1.5 });
    const helper = w.s.units.find((u) => u.fam === 'P' && u.id !== nico.id) ?? nico;
    lead.seats = [nico.id]; back.seats = [helper.id];
    for (const u of [nico, helper]) u.loc = 'car';
    expect(w.driveTo(lead, goal)).toBeNull();
    expect(w.driveTo(back, goal)).toBeNull();
    expect(lead.path.length).toBeGreaterThan(0);
    // the lead car brakes hard halfway and stands for a while; the one behind must stop behind it
    let min = Infinity;
    for (let i = 0; i < 14 / DT; i++) {
      if (i > 15 && i < 60 && lead.drv) { lead.drv.n = 0; lead.spd = 0; }
      w.tick();
      min = Math.min(min, Math.hypot(lead.x - back.x, lead.y - back.y));
    }
    expect(min).toBeGreaterThan(1.5);

  });
});
