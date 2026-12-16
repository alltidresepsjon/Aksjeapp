import { describe, expect, it } from 'vitest';
import {
  BTYPES, CHAPTERS, DISTRICTS, DT, HOUR, activateChapter, citySave, cityLayout, currentChapter, loadCity, newCity, perDay, scheduleAt,
  settleChapter, toBriefing, toSafehouse, type World, newCampaign, migrateV1, canAdvance, takeAdvance, campaignDays, dailyBooks,
} from '../src';

const run = (w: World, seconds: number) => { for (let i = 0; i < seconds / DT; i++) { w.tick(); if (w.s.result) break; } };
/** Finishes the current chapter the way a won chapter ends (through the real settle code). */
const winChapter = (w: World) => { w.win('P', 'test'); return settleChapter(w); };
const next = (w: World) => { toSafehouse(w); toBriefing(w); return activateChapter(w); };
const bakery = (w: World) => w.byTag('foundry.hq')[0];

describe('one Port Halloran', () => {
  it('has every chapter building once, with unique durable keys', () => {
    const w = newCity(1);
    const keys = w.s.buildings.map((b) => b.key);
    expect(new Set(keys).size).toBe(keys.length);
    // one family home only
    expect(w.s.buildings.filter((b) => b.type === 'hq' && b.owner === 'P').length).toBe(1);
    expect(bakery(w).name).toBe('Corrado Bakery');
    for (const id of ['orchard.dhq', 'heights.khq', 'bank.bank', 'larkin.heron', 'mercer.ezio', 'docks.pier9']) expect(w.byTag(id).length, id).toBe(1);
    // chapter 1's Doyle group is exactly its two buildings
    expect(w.byTag('foundry.doyle').map((b) => b.tag).sort()).toEqual(['foundry.doyle1', 'foundry.doyle2']);
    expect(w.byTag('orchard.dwh').length).toBe(2);
  });

  it('keeps locked districts out of reach and opens a road to each new one from the bakery', () => {
    const w = newCity(2);
    const home = bakery(w).door;
    const mercer = w.byTag('mercer.ezio')[0].door;
    expect(w.pf.find(home, mercer).length).toBe(0);
    expect(w.canAct(w.s.units[0], w.byTag('mercer.ezio')[0], 'extort')).toMatch(/not open/);
    let opened = 1;
    for (let i = 0; i < CHAPTERS.length; i++) {
      if (i > 0) { winChapter(w); next(w); opened++; } else activateChapter(w);
      expect(DISTRICTS.filter((_, d) => w.districtOpen(d)).length).toBe(opened);
      // every open district: walk there and back, drive there
      for (let d = 0; d < DISTRICTS.length; d++) {
        if (!w.districtOpen(d)) continue;
        const b = w.s.buildings.find((x) => x.district === d && BTYPES[x.type].business && x.type !== 'hq')!;
        const there = w.pf.find(home, b.door), back = w.pf.find(b.door, home);
        expect(there.length, `walk to ${DISTRICTS[d].name}`).toBeGreaterThan(0);
        expect(back.length, `walk back from ${DISTRICTS[d].name}`).toBeGreaterThan(0);
        expect(w.pf.findRoad(home, b.door).length, `drive to ${DISTRICTS[d].name}`).toBeGreaterThan(0);
        // a route never crosses a locked tile
        for (const p of there) expect(w.pf.tileOpen(Math.floor(p.x), Math.floor(p.y))).toBe(true);
      }
    }
  });

  it('schedules a late chapter\'s night events at night, never at once', () => {
    // chapter 1 at its own start keeps its times exactly
    expect(scheduleAt(8, 8, 1, 19)).toEqual({ day: 1, hour: 19 });
    expect(scheduleAt(8, 8, 2, 0.5)).toEqual({ day: 2, hour: 0.5 });
    // started on day 9 at 15:00: a "day 1, 22:00" raid comes that night, a "day 2, 23:00" raid the night after
    const now = 8 * 24 + 15;
    expect(scheduleAt(now, 9, 1, 22)).toEqual({ day: 9, hour: 22 });
    const t = scheduleAt(now, 8, 2, 23);
    expect(t.hour).toBe(23);
    expect((t.day - 1) * 24 + t.hour).toBeGreaterThan(now + 1);
  });

  it('carries the grocery, its money, Rosie and the car from Foundry Street into Mercer Street', () => {
    const w = newCity(3);
    activateChapter(w);
    const rosie = w.s.units.find((u) => u.name === 'Rosie Ricci')!;
    const shop = w.s.buildings.find((b) => b.district === 0 && b.type === 'grocer' && !b.owner)!;
    shop.owner = 'P'; shop.how = 'extort';
    const v = w.addVehicle('P', 'sedan', w.pf.nearestWalkable(shop.door));
    const doyleShop = w.byTag('foundry.doyle2')[0];
    doyleShop.owner = 'P';
    run(w, HOUR * 3);
    const cash = w.s.families.P.money;
    const rep = winChapter(w);
    expect(rep.reward).toBe(CHAPTERS[0].reward);
    expect(w.s.families.P.money).toBe(cash + CHAPTERS[0].reward);
    // a second settle pays nothing more
    settleChapter(w);
    expect(w.s.families.P.money).toBe(cash + CHAPTERS[0].reward);
    const saved = JSON.parse(JSON.stringify(citySave(w)));
    const w2 = loadCity(saved);
    next(w2);
    expect(currentChapter(w2)?.id).toBe('c2');
    expect(w2.s.buildings[shop.id].owner).toBe('P');
    expect(w2.s.buildings[doyleShop.id].owner).toBe('P');
    expect(w2.s.units.find((u) => u.id === rosie.id)?.name).toBe('Rosie Ricci');
    expect(w2.s.vehicles.find((x) => x.id === v.id)?.x).toBeCloseTo(v.x);
    // the old car counts for "Get a car"
    run(w2, 2);
    expect(w2.s.objectives.find((o) => o.id === 'c2.o1')!.done).toBe(true);
    // the grocery still earns
    const m0 = w2.s.families.P.money;
    run(w2, HOUR * 4);
    expect(w2.s.families.P.money).not.toBe(m0);
    expect(perDay(w2)).toBeGreaterThan(0);
    // and Nico can walk from Mercer back to the shop
    const ezio = w2.byTag('mercer.ezio')[0];
    expect(w2.pf.find(ezio.door, shop.door).length).toBeGreaterThan(0);
  });

  it('measures "during this chapter" goals from the chapter start', () => {
    const w = newCity(4);
    activateChapter(w); winChapter(w); next(w); winChapter(w);
    w.s.families.P.delivered = 25; // old deliveries
    w.s.flags['income:P'] = 9000;
    next(w);
    expect(currentChapter(w)?.id).toBe('c3');
    run(w, 2);
    expect(w.s.objectives.find((o) => o.id === 'c3.o3')!.done).toBe(false);
    expect(w.s.objectives.find((o) => o.id === 'c3.o4')!.done).toBe(false);
  });

  it('levels a recruit the same way as everyone else', () => {
    const w = newCity(5);
    activateChapter(w);
    const ad = w.s.ads[0];
    w.s.families.P.money = 5000;
    expect(w.command('P', { c: 'hire', ad: ad.id })).toBeNull();
    const u = w.s.units[w.s.units.length - 1];
    u.xp = 80; u.level = 1;
    const rep = winChapter(w);
    expect(u.level).toBe(2);
    expect(u.xp).toBe(20);
    expect(rep.hired).toContain(u.name);
  });

  it('builds the same city every time', () => {
    expect(JSON.stringify(cityLayout())).toBe(JSON.stringify(cityLayout()));
  });
  it('moves an old campaign save into the city without inventing anything', () => {
    const old = newCampaign(11, 'hard', 'Tony', 'Bruno');
    old.cash = 1234; old.chapter = 2; old.completed = ['c1', 'c2']; old.cars = ['sedan'];
    old.roster[0].level = 3; old.roster[0].xp = 10;
    const { world: w, notes } = migrateV1(old);
    expect(w.difficulty).toBe('hard');
    expect(w.s.families.P.money).toBe(1234);
    expect(w.s.camp!.phase).toBe('safehouse');
    expect(currentChapter(w)?.id).toBe('c3');
    expect(w.s.open! & 0b11).toBe(0b11);
    expect(w.s.units.filter((u) => u.fam === 'P' && u.loc !== 'dead').map((u) => u.name)).toEqual(old.roster.map((r) => r.name));
    expect(w.s.units.find((u) => u.hero)!.level).toBe(3);
    expect(w.s.vehicles.filter((v) => v.fam === 'P').length).toBe(1);
    expect(notes.length).toBeGreaterThan(0);
    // and it survives a save and a load
    const w2 = loadCity(JSON.parse(JSON.stringify(citySave(w))));
    expect(w2.s.families.P.money).toBe(1234);
    next(w2);
    expect(currentChapter(w2)?.id).toBe('c3');
  });

  it('offers a recovery advance once per chapter, and it is booked as a cost', () => {
    const w = newCity(7);
    activateChapter(w);
    expect(canAdvance(w)).toBe(0);
    w.s.families.P.money = 100;
    const offer = canAdvance(w);
    expect(offer).toBeGreaterThan(0);
    expect(takeAdvance(w)).toBe(offer);
    expect(w.s.families.P.money).toBe(100 + offer);
    w.s.families.P.money = 50;
    expect(canAdvance(w)).toBe(0);
    // the chapter's reward pays the advance back
    const rep = winChapter(w);
    expect(rep.repaid).toBe(offer);
  });

  it('never lets a rival HQ fall before its own chapter', () => {
    const w = newCity(2);
    activateChapter(w);
    const s = w.s;
    for (const f of Object.values(s.families)) {
      if (f.human) continue;
      const hq = s.buildings[f.hq];
      // a rival HQ lies in a district that is locked at the start
      expect((s.open! >> (hq.district ?? 0)) & 1).toBe(0);
      expect(w.pf.find(bakery(w).door, hq.door).length).toBe(0);
    }
  });
  it('points every goal of every chapter at something that is really there', () => {
    const w = newCity(4);
    for (let i = 0; i < CHAPTERS.length; i++) {
      if (i) next(w); else activateChapter(w);
      for (const o of w.s.objectives) {
        const d = o.def as { k: string; tag?: string };
        if (!d.tag) continue;
        if (['kidnap', 'interrogate', 'kill', 'free'].includes(d.k)) expect(w.s.units.some((u) => u.tag === d.tag), `${o.id} ${d.tag}`).toBe(true);
        else expect(w.byTag(d.tag).length, `${o.id} ${d.tag}`).toBeGreaterThan(0);
      }
      winChapter(w);
    }
  });
  it('counts days by the city clock: six chapters settled on day 1 are one day, a night later is two', () => {
    const w = newCity(6);
    activateChapter(w);
    for (let i = 0; i < 6; i++) { if (i) next(w); winChapter(w); }
    expect(w.s.day).toBe(1);
    expect(w.s.camp!.stats.days).toBe(1);
    // the next chapter starts after midnight
    next(w);
    while (w.s.day === 1) w.tick();
    winChapter(w);
    expect(w.s.camp!.stats.days).toBe(2);
    expect(campaignDays(w)).toBe(2);
  });

  it('keeps the old days of a campaign moved in from a v1 save', () => {
    const old = newCampaign(3); old.chapter = 1; old.completed = ['c1']; old.stats = { days: 4, kills: 0, lost: 0, earned: 0 };
    const { world: w } = migrateV1(old);
    expect(campaignDays(w)).toBe(4);
    next(w); while (w.s.day < 2) w.tick(); winChapter(w);
    expect(w.s.camp!.stats.days).toBe(5);
  });

  it('shows the same daily books in the chapter report and in Businesses', () => {
    const w = newCity(8);
    activateChapter(w);
    const shop = w.s.buildings.find((b) => b.district === 0 && b.type === 'grocer' && !b.owner)!;
    shop.owner = 'P';
    const rep = winChapter(w);
    const books = dailyBooks({ buildings: w.s.buildings, units: w.s.units, open: w.s.open });
    expect(books.places).toBe(2); // the bakery and the grocery
    expect(rep.businesses).toBe(books.places);
    expect(rep.perDay).toBe(books.gross);
    expect(rep.wages).toBe(books.wages);
    expect(rep.net).toBe(books.gross - books.wages);
  });

  it('measures the chapter 3 war chest as growth of the till, not counting an advance', () => {
    const w = newCity(9);
    activateChapter(w); winChapter(w); next(w); winChapter(w); next(w);
    expect(currentChapter(w)!.id).toBe('c3');
    const o = w.s.objectives.find((x) => x.id === 'c3.o4')!;
    expect(o.def.k).toBe('cash');
    const start = w.s.flags.startMoney!;
    w.s.families.P.money = start + 2400; run(w, 1);
    expect(o.done).toBe(false);
    w.s.families.P.money = start + 2600; run(w, 1);
    expect(o.done).toBe(true);
  });
  it('drives crates from Canal Docks to a Foundry speakeasy, saved and loaded halfway, and books them once', () => {
    let w = newCity(12, 'normal', 'Nico', 'Corrado', 1); // the original chapter 3 goals (rules 1)
    activateChapter(w); winChapter(w); next(w); winChapter(w); next(w);
    expect(currentChapter(w)!.id).toBe('c3');
    const s0 = w.s;
    const pier = s0.buildings.find((b) => b.type === 'pier' && b.district === 2 && !b.owner)!;
    expect(pier).toBeTruthy();
    // a speakeasy behind the grocery next to the bakery, on Foundry Street (district 0)
    const front = s0.buildings.find((b) => b.district === 0 && BTYPES[b.type].front && !b.owner)!;
    front.owner = 'P'; front.racket = 'speakeasy'; front.stock = 0;
    front.manager = { name: 'Sal Moretti', skill: 2, wage: 10, fee: 0 };
    // the chapter's truck, a driver, loaded at the pier after dark
    const truck = s0.vehicles.find((v) => v.fam === 'P' && v.model === 'truck' && !v.dead)!;
    expect(truck).toBeTruthy();
    const p0 = w.pf.nearestWalkable(pier.door);
    truck.x = p0.x; truck.y = p0.y; truck.path = [];
    const driver = s0.units.find((u) => u.fam === 'P' && !u.hero && w.active(u))!;
    driver.loc = 'street'; driver.x = truck.x; driver.y = truck.y;
    expect(w.command('P', { c: 'board', units: [driver.id], v: truck.id })).toBeNull();
    run(w, 1);
    while (!w.night()) w.tick();
    s0.families.P.money = Math.max(s0.families.P.money, 500);
    expect(w.command('P', { c: 'cargo', v: truck.id, b: pier.id, op: 'load' })).toBeNull();
    run(w, 1);
    const crates = truck.cargo;
    expect(crates).toBeGreaterThan(0);
    const delivered0 = s0.families.P.delivered;
    const obj = () => w.s.objectives.find((o) => o.id === 'c3.o3')!;
    // off to Foundry Street
    expect(w.command('P', { c: 'cargo', v: truck.id, b: front.id, op: 'unload' })).toBeNull();
    const open = w.s.open!;
    const onOpen = (x: number, y: number) => { const i = Math.floor(y) * w.map.w + Math.floor(x); const m = w.map.dmask[i]; return !m || (m & open) !== 0; };
    const startDist = Math.hypot(truck.x - front.door.x, truck.y - front.door.y);
    expect(startDist).toBeGreaterThan(20);
    let t = 0;
    while (Math.hypot(truck.x - front.door.x, truck.y - front.door.y) > startDist / 2 && t++ < 20000) { w.tick(); expect(onOpen(truck.x, truck.y)).toBe(true); }
    expect(w.vehicle(truck.id)!.cargo).toBe(crates);
    // save while it drives, load, and carry on in the loaded city
    const saved = JSON.parse(JSON.stringify(citySave(w)));
    w = loadCity(saved);
    const v2 = w.vehicle(truck.id)!;
    expect(v2.cargo).toBe(crates);
    expect(v2.path.length).toBeGreaterThan(0);
    t = 0;
    while (v2.cargo > 0 && t++ < 20000) { w.tick(); expect(onOpen(v2.x, v2.y)).toBe(true); }
    expect(v2.cargo).toBe(0);
    expect(w.s.families.P.delivered - delivered0).toBe(crates);
    expect(w.s.buildings[front.id].stock).toBe(crates);
    // nothing is booked twice afterwards
    run(w, HOUR);
    expect(w.s.families.P.delivered - delivered0).toBe(crates);
    expect(obj().progress).toBe(`${Math.min(10, crates)}/10`);
  });
});
