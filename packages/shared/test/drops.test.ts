import { describe, expect, it } from 'vitest';
import { CHAPTERS, DROP_LIFE, DT, buildChapterWorld, makeSnapshot, newCampaign, type World } from '../src';

const run = (w: World, seconds: number) => { for (let i = 0; i < seconds / DT; i++) w.tick(); };

describe('dropped guns', () => {
  const setup = () => {
    const save = newCampaign(9);
    const w = buildChapterWorld(CHAPTERS[0], save, save.roster.map((r) => r.id), 9);
    const me = w.s.units.find((u) => u.fam === 'P' && u.loc === 'street')!;
    const foe = w.s.units.find((u) => u.fam !== 'P' && u.loc === 'street')!;
    foe.weapon = 'tommy';
    const spot = w.pf.nearestWalkable({ x: me.x + 2, y: me.y });
    foe.x = spot.x; foe.y = spot.y;
    w.kill(foe, me);
    return { w, me, foe };
  };
  it('a dead man drops his gun, and picking it up swaps guns', () => {
    const { w, me } = setup();
    expect(w.s.drops.length).toBe(1);
    const d = w.s.drops[0];
    expect(d.weapon).toBe('tommy');
    expect(w.s.events.some((e) => e.k === 'death' && e.drop === d.id)).toBe(true);
    me.weapon = 'revolver';
    expect(w.command('P', { c: 'pickup', units: [me.id], drop: d.id })).toBeNull();
    run(w, 6);
    expect(me.weapon).toBe('tommy');
    // the revolver is left where the tommy gun lay
    expect(w.s.drops.map((x) => x.weapon)).toEqual(['revolver']);
  });
  it('with bare hands the gun is simply taken off the street', () => {
    const { w, me } = setup();
    me.weapon = 'fists';
    w.command('P', { c: 'pickup', units: [me.id], drop: w.s.drops[0].id });
    run(w, 6);
    expect(me.weapon).toBe('tommy');
    expect(w.s.drops.length).toBe(0);
  });
  it('shows up in the snapshot and is gone after a while', () => {
    const { w } = setup();
    expect(makeSnapshot(w, 'P', 0, { speed: 1, paused: false, skipping: false }).drops.length).toBe(1);
    run(w, DROP_LIFE + 2);
    expect(w.s.drops.length).toBe(0);
  });
});
