// Campaign rules 2: one decision that lasts from Canal Docks to Larkin Avenue (see sim/deal.ts).
import { describe, expect, it } from 'vitest';
import {
  BTYPES, CHAPTERS, CONTRACT_CRATES, DT, HERON_PAY, activateChapter, chapterRules, citySave, loadCity, newCity, settleChapter, toBriefing,
  toSafehouse, type Building, type Buyer, type World,
} from '../src';

const ticks = (w: World, n: number) => { for (let i = 0; i < n; i++) { w.tick(); if (w.s.result) break; } };
const reload = (w: World) => loadCity(JSON.parse(JSON.stringify(citySave(w))));
function at(id: string, seed = 5, rules = 2): World {
  const w = newCity(seed, 'normal', 'Nico', 'Corrado', rules);
  activateChapter(w);
  while (CHAPTERS[w.s.camp!.chapter].id !== id) { w.win('P', 'test'); settleChapter(w); toSafehouse(w); toBriefing(w); activateChapter(w); }
  return w;
}
/** A working speakeasy of the family's in Canal Docks (or the given district), with a manager of this skill. */
function bar(w: World, district = 2, skill = 3, stock = 0, skip = 0): Building {
  const b = w.s.buildings.filter((x) => x.district === district && BTYPES[x.type].front && !x.owner && x.type !== 'hq')[skip];
  b.owner = 'P'; b.racket = 'speakeasy'; b.stock = stock; b.shut = 0; b.burned = false;
  b.manager = { name: 'Gus Lane', skill, wage: 10, fee: 0 };
  return b;
}
/** Keeps the rival families off the board, so a test bar is not taken while the clock runs for hours. */
const quiet = (w: World) => { for (const f of Object.values(w.s.families)) if (!f.human) f.dormant = true; };
const truck = (w: World) => w.s.vehicles.find((v) => v.fam === 'P' && v.model === 'truck' && !v.dead)!;
const unload = (w: World, b: Building, n: number) => { const v = truck(w); v.cargo = n; w.cargoOp(v, b, 'unload'); return v; };
const deal = (w: World) => w.s.camp!.deal!;
const obj = (w: World, id: string) => w.s.objectives.find((o) => o.id === id)!;
const check = (w: World) => ticks(w, 5);
/** Runs the clock to the start of this hour of the day (the next time it comes). */
function toHour(w: World, h: number) {
  const target = Math.floor(w.absHour()) + ((h - Math.floor(w.s.hour) + 24) % 24 || 24);
  while (w.absHour() < target) { w.tick(); if (w.s.result) break; }
}
function order(w: World, customer: Buyer, b: Building) {
  expect(w.command('P', { c: 'deal', customer, pickup: b.id })).toBeNull();
}

describe('chapter 3: the order on the bakery counter', () => {
  it('is set out for a new campaign and not for an old one; the old goals stay for the old campaign', () => {
    const v2 = at('c3'), v1 = at('c3', 5, 1);
    expect(v2.s.camp!.rules).toBe(2);
    expect(deal(v2)).toMatchObject({ credited: 0, sources: [] });
    expect(v2.s.objectives.map((o) => o.id)).toEqual(['c3.o2', 'c3.o5', 'c3.o3', 'c3.o6', 'c3.o1', 'c3.o4']);
    expect(obj(v2, 'c3.o1').optional && obj(v2, 'c3.o4').optional).toBe(true);
    expect(v1.s.camp!.deal).toBeUndefined();
    expect(v1.s.objectives.map((o) => o.def.k)).toEqual(['racket', 'racket', 'deliver', 'cash']);
    // same starting point: the same city, money and truck gift either way
    expect(v1.s.families.P.money).toBe(v2.s.families.P.money);
    expect(v1.s.vehicles.filter((v) => v.fam === 'P').length).toBe(v2.s.vehicles.filter((v) => v.fam === 'P').length);
    expect(CHAPTERS[2].reward).toBe(500);
  });

  it('14 crates into a bar with one crate already and an empty order: 4 to the buyer, 11 in stock, 0 in the truck', () => {
    const w = at('c3');
    const b = bar(w, 2, 3, 1);
    check(w);
    order(w, 'dock', b);
    const d0 = w.s.families.P.delivered;
    const v = unload(w, b, 14);
    expect(deal(w).credited).toBe(4);
    expect(b.stock).toBe(11);
    expect(v.cargo).toBe(0);
    expect(w.s.families.P.delivered - d0).toBe(14);
    expect(deal(w).receipt?.customer).toBe('dock');
    expect(deal(w).sources).toEqual(['dock']);
    // one line in the chapter report, the same when the report is opened again
    w.win('P', 'test');
    const r = settleChapter(w);
    expect(r.notes).toEqual([expect.stringMatching(/^Receipt: 4 crates for the Dock Club/)]);
    expect(settleChapter(reload(w)).notes).toEqual(r.notes);
  });

  it('counts nothing before a buyer is chosen, nothing from an empty truck, nothing at another bar', () => {
    const w = at('c3');
    const b = bar(w), other = bar(w, 2, 2, 0, 1);
    check(w);
    unload(w, b, 3);
    expect(deal(w).credited).toBe(0);
    expect(b.stock).toBe(3);
    order(w, 'heron', b);
    unload(w, b, 0);
    expect(deal(w).credited).toBe(0);
    expect(deal(w).locked).toBeFalsy();
    unload(w, other, 5);
    expect(deal(w).credited).toBe(0);
    expect(other.stock).toBe(5);
    // the stock that was already there never counts
    expect(b.stock).toBe(3);
  });

  it('2 + save + 2: one receipt, $180 paid once, even after loading again and again', () => {
    let w = at('c3');
    const b = bar(w);
    check(w);
    order(w, 'heron', b);
    unload(w, b, 2);
    expect(deal(w).credited).toBe(2);
    expect(deal(w).locked).toBe(true);
    // the buyer is locked after the first crate
    expect(w.command('P', { c: 'deal', customer: 'dock' })).toMatch(/deal stands/);
    w = reload(w);
    const money = w.s.families.P.money;
    unload(w, w.s.buildings[b.id], 2);
    expect(deal(w).credited).toBe(4);
    expect(w.s.families.P.money).toBe(money + HERON_PAY);
    for (let i = 0; i < 3; i++) { w = reload(w); unload(w, w.s.buildings[b.id], 3); check(w); }
    expect(w.s.families.P.money).toBe(money + HERON_PAY);
    expect(deal(w).credited).toBe(CONTRACT_CRATES);
    expect(deal(w).sources).toEqual([]);
    expect(w.s.buildings[b.id].stock).toBe(9);
  });

  it('the buyer and bar can change before the first crate; a lost bar can be replaced without losing crates', () => {
    const w = at('c3');
    const a = bar(w), b = bar(w, 2, 2, 0, 1);
    check(w);
    order(w, 'dock', a);
    order(w, 'heron', b);
    expect(deal(w)).toMatchObject({ customer: 'heron', pickup: b.id });
    unload(w, b, 3);
    expect(w.command('P', { c: 'deal', pickup: a.id })).toMatch(/already collects/);
    // the pick-up bar is lost (burned): another one may be chosen, the 3 crates stay credited
    b.burned = true;
    expect(w.command('P', { c: 'deal', pickup: a.id })).toBeNull();
    unload(w, a, 3);
    expect(deal(w).credited).toBe(4);
    expect(a.stock).toBe(2);
  });

  it('a supply route unloads through the same code path', () => {
    const w = at('c3');
    const b = bar(w);
    check(w);
    order(w, 'dock', b);
    const v = truck(w);
    const driver = w.s.units.find((u) => u.fam === 'P' && !u.hero && w.active(u))!;
    const p = w.pf.nearestWalkable(b.door);
    v.x = p.x; v.y = p.y; v.path = []; v.cargo = 6;
    driver.loc = 'street'; driver.x = v.x; driver.y = v.y;
    expect(w.command('P', { c: 'board', units: [driver.id], v: v.id })).toBeNull();
    ticks(w, 2);
    v.route = { from: b.id, to: b.id, stage: 1, wait: 0 };
    v.x = p.x; v.y = p.y; v.path = [];
    for (let i = 0; i < 200 && v.cargo; i++) w.tick();
    expect(v.cargo).toBe(0);
    expect(deal(w).credited).toBe(4);
    expect(b.stock).toBe(2);
  });

  it('keeps the books: a level 3 bar sells $290.16 from 4 crates and $322.40 from 5 (bar alone)', () => {
    for (const [crates, want] of [[4, 290.16], [5, 322.4]] as const) {
      const w = at('c3');
      const b = bar(w, 2, 3, crates);
      let sum = 0;
      for (const h of [20, 21, 22, 23, 0, 1, 2, 3]) sum += w.racketHour(b, h, 1 + 3 * 0.08, true).inc;
      expect(sum).toBeCloseTo(want, 2);
    }
  });

  /** A filled order on bar b, the clock just before 20:00 that night. */
  function filled(w: World, b: Building) {
    quiet(w);
    check(w);
    order(w, 'dock', b);
    unload(w, b, 4);
    expect(deal(w).receipt).toBeTruthy();
  }

  it('full service: four full hours 22–01 finish the chapter; midnight does not break the run', () => {
    const w = at('c3');
    const b = bar(w, 2, 3, 0);
    filled(w, b);
    toHour(w, 21);
    b.stock = 4; // crates arrive at 21:xx: the run starts at 22:00
    ticks(w, 2);
    toHour(w, 22);
    toHour(w, 23); toHour(w, 0);
    expect(deal(w).served).toBe(3);
    check(w);
    expect(obj(w, 'c3.o6').progress).toMatch(/^3\/4 · next sale 01:00/);
    toHour(w, 1); ticks(w, 10);
    expect(deal(w).served).toBe(4);
    expect(w.s.result?.winner).toBe('P');
  });

  it('one hour at the reduced rate in the middle breaks the run; two bars are never added together', () => {
    const w = at('c3');
    const a = bar(w, 2, 3, 0), b = bar(w, 2, 3, 0, 1);
    filled(w, a);
    toHour(w, 19);
    a.stock = 2; b.stock = 1; // a: full at 20, 21 (crate taken at 20), 22 takes the last → full; 23 empty
    toHour(w, 20); toHour(w, 21); toHour(w, 22); toHour(w, 23); ticks(w, 2);
    // a: 20, 21, 22 full (3), 23 reduced; b: 20, 21 full then reduced
    expect(deal(w).service[a.id]).toMatchObject({ n: 0 });
    expect(deal(w).served).toBe(3);
    a.stock = 6;
    toHour(w, 0); toHour(w, 1); toHour(w, 2);
    expect(deal(w).service[a.id].n).toBe(3);
    expect(w.s.result).toBeNull();
    toHour(w, 3); ticks(w, 10);
    expect(w.s.result?.winner).toBe('P');
  });

  it('a run is the same after loading in the same hour; a last delivery after 03:00 waits for the next night', () => {
    let w = at('c3');
    const b = bar(w, 2, 3, 0);
    quiet(w);
    check(w);
    order(w, 'dock', b);
    toHour(w, 3); ticks(w, 30);
    b.stock = 8;
    unload(w, b, 4); // the order is filled after the 03:00 sale
    toHour(w, 19);
    expect(deal(w).served).toBe(0);
    toHour(w, 20); toHour(w, 21);
    w = reload(w);
    expect(deal(w).service[b.id].n).toBe(2);
    toHour(w, 22); toHour(w, 23); ticks(w, 10);
    expect(w.s.result?.winner).toBe('P');
  });

  it('with no money, no income and no vehicle there is still a way: the uncle\'s advance, or the chapter checkpoint', () => {
    const w = at('c3');
    for (const v of w.s.vehicles) if (v.fam === 'P') v.dead = true;
    for (const b of w.s.buildings) if (b.owner === 'P' && b.type !== 'hq') b.owner = null;
    w.s.families.P.money = 0;
    check(w);
    expect(w.s.result).toBeNull();
    expect(w.advanceOffer()).toBeGreaterThan(0);
    // and the start of the chapter can always be loaded again: the order is fresh there
    const cp = JSON.parse(JSON.stringify(citySave(at('c3'))));
    expect(loadCity(cp).s.camp!.deal).toMatchObject({ credited: 0, sources: [] });
  });
});

describe('chapter 4: two ways to settle with Mick', () => {
  function c4(customer: Buyer, seed = 5): World {
    const w = at('c3', seed);
    const b = bar(w);
    check(w);
    order(w, customer, b);
    unload(w, b, 4);
    w.win('P', 'test'); settleChapter(w); toSafehouse(w); toBriefing(w); activateChapter(w);
    expect(CHAPTERS[w.s.camp!.chapter].id).toBe('c4');
    return w;
  }
  const witness = (w: World, tag: string) => {
    const b = w.byTag(tag)[0];
    const u = w.s.units.find((x) => x.hero)!;
    u.loc = 'street'; u.x = b.door.x; u.y = b.door.y;
    u.order = { k: 'goto', b: b.id, act: 'ask' } as never;
    expect(w.canAct(u, b, 'ask')).toBeNull();
    w.doAct(u, b, 'ask');
  };
  const doylesBefore = (w: World) => w.s.units.filter((u) => u.fam === 'D' && u.loc !== 'dead').length;

  for (const customer of ['dock', 'heron'] as const) for (const ending of ['kill', 'leave'] as const) {
    it(`${customer} + ${ending}: one way through to chapter 5`, () => {
      const w = c4(customer);
      const o = obj(w, 'c4.o1');
      check(w);
      expect(o.progress).toBe(customer === 'dock' ? 'witnesses 1/2' : 'witnesses 0/2');
      const heroXp = w.s.units.find((u) => u.hero)!.xp;
      if (ending === 'kill') {
        w.kill(w.s.units.find((u) => u.tag === 'mick')!, w.s.units.find((u) => u.hero)!);
        expect(w.command('P', { c: 'letMickGo' })).toMatch(/dead/);
      } else {
        expect(w.command('P', { c: 'letMickGo' })).toMatch(/two witnesses/);
        witness(w, 'mercer.ezio');
        witness(w, 'mercer.ezio'); // the same witness twice counts once
        if (customer === 'heron') { expect(w.command('P', { c: 'letMickGo' })).toMatch(/two witnesses/); witness(w, 'larkin.watch'); }
        expect(w.s.camp!.deal!.sources.length).toBe(2);
        expect(w.command('P', { c: 'letMickGo' })).toBeNull();
        expect(w.s.units.some((u) => u.tag === 'mick')).toBe(false);
        expect(w.s.flags['killed:mick']).toBeFalsy();
        expect(w.s.units.find((u) => u.hero)!.xp).toBe(heroXp);
      }
      ticks(w, 10);
      expect(w.s.result?.winner).toBe('P');
      expect(w.s.camp!.deal!.mick).toBe(ending === 'kill' ? 'killed' : 'left');
      const dead = w.s.news.filter((n) => /MICK DOYLE FOUND DEAD/.test(n.text)).length;
      const gone = w.s.news.filter((n) => /LEAVES TOWN/.test(n.text)).length;
      expect([dead, gone]).toEqual(ending === 'kill' ? [1, 0] : [0, 1]);
      const r = settleChapter(w);
      expect(r.headlines?.length).toBe(1);
      // the Heron's $180 is not paid again anywhere on the way
      const m = w.s.families.P.money;
      toSafehouse(w); toBriefing(w);
      const def = activateChapter(w);
      expect(def.id).toBe('c5');
      expect(w.s.families.P.money).toBe(m);
      expect(w.districtOpen(4)).toBe(true);
      // chapter 5 opens on what is true
      const brief = chapterRules(w, def).briefing[0];
      expect(brief).toMatch(ending === 'kill' ? /Mick died/ : /night train/);
      expect(w.s.news.some((n) => (ending === 'kill' ? /in mourning/ : /skips town/).test(n.text))).toBe(true);
      expect(w.s.news.some((n) => (ending === 'kill' ? /skips town/ : /in mourning/).test(n.text))).toBe(false);
      expect(r.notes?.[0]).toMatch(ending === 'kill' ? /is dead/ : /left town/);
    });
  }

  it('a witness whose place changed hands or burned can still be found there', () => {
    const w = c4('heron');
    for (const tag of ['mercer.ezio', 'larkin.watch']) { const b = w.byTag(tag)[0]; b.owner = 'D'; b.burned = tag === 'larkin.watch'; }
    witness(w, 'mercer.ezio');
    witness(w, 'larkin.watch');
    expect(w.s.camp!.deal!.sources).toEqual(['ezio', 'watch']);
  });

  it('restarting chapter 4 keeps the deal; restarting chapter 3 brings back the order unread', () => {
    const w = c4('dock');
    const cp = JSON.parse(JSON.stringify(citySave(w)));
    witness(w, 'mercer.ezio');
    const back = loadCity(cp);
    expect(back.s.camp!.deal).toMatchObject({ customer: 'dock', credited: 4, sources: ['dock'] });
    expect(back.s.camp!.deal!.mick).toBeUndefined();
  });

  it('the old campaign still has to kill Mick', () => {
    const w = at('c4', 5, 1);
    expect(w.s.objectives.map((o) => o.def.k)).toEqual(['kill', 'capture']);
    expect(w.command('P', { c: 'letMickGo' })).not.toBeNull();
  });
  void DT;
});
