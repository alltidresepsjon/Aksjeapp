// End-of-chapter events: an objective that also wins the chapter must still run its own script reaction
// (the news at least), exactly once, and never spawn new people onto a board that has just stopped.
import { describe, expect, it } from 'vitest';
import {
  CHAPTERS, DT, activateChapter, citySave, loadCity, newCity, settleChapter, toBriefing, toSafehouse, type World,
} from '../src';

const ticks = (w: World, n: number) => { for (let i = 0; i < n; i++) { w.tick(); if (w.s.result) break; } };
/** Brings a fresh city to the start of the chapter with this id (earlier chapters won through the real settle code). */
function at(id: string, seed = 3): World {
  const w = newCity(seed);
  activateChapter(w);
  while (CHAPTERS[w.s.camp!.chapter].id !== id) {
    w.win('P', 'test'); settleChapter(w); toSafehouse(w); toBriefing(w); activateChapter(w);
  }
  return w;
}
const hero = (w: World) => w.s.units.find((u) => u.hero)!;
const newsLike = (w: World, re: RegExp) => w.s.news.filter((n) => re.test(n.text));
const person = (w: World, tag: string) => w.s.units.find((u) => u.tag === tag)!;
const reload = (w: World) => loadCity(JSON.parse(JSON.stringify(citySave(w))));
const famUnits = (w: World, f: string) => w.s.units.filter((u) => u.fam === f && u.loc !== 'dead').length;

/** Robs the bank through the real safecracking code. */
function rob(w: World, amount: number) {
  const bank = w.byTag('bank.bank')[0];
  bank.safe = amount;
  const u = hero(w);
  u.spec = 'safecracker';
  (w as unknown as { night: () => boolean }).night = () => true;
  u.x = bank.door.x; u.y = bank.door.y; u.loc = 'street';
  u.order = { k: 'goto', b: bank.id, act: 'crack' } as never;
  u.task = { k: 'crack', t: 1e6, total: 1, b: bank.id };
  w.doAct(u, bank, 'crack');
}
const victory = (w: World) => { ticks(w, 10); expect(w.s.result?.winner).toBe('P'); };

describe('chapter endings', () => {
  it('c4: killing Mick wins the chapter and his news is told once, in the report too, without a new raid', () => {
    for (const heron of [false, true]) {
      const w = at('c4');
      if (heron) for (const b of w.byTag('larkin.heron')) b.owner = 'P';
      const doyles = famUnits(w, 'D');
      w.kill(person(w, 'mick'), hero(w));
      victory(w);
      expect(newsLike(w, /MICK DOYLE/).length, `heron ${heron}`).toBe(1);
      // the raid that would have followed is not put on the frozen map, but recorded as called off
      expect(famUnits(w, 'D')).toBeLessThanOrEqual(doyles);
      const fired = w.s.script.find((t) => t.on === 'c4.o1')!;
      expect(fired.fired).toBe(true);
      const money = w.s.families.P.money;
      const r = settleChapter(w);
      expect(r.headlines?.some((h) => /MICK DOYLE/.test(h))).toBe(true);
      expect(r.skipped?.length).toBe(1);
      // a reload after the payout, and a second look at the report, pay nothing more
      const w2 = reload(w);
      const r2 = settleChapter(w2);
      expect(r2).toEqual(r);
      expect(w2.s.families.P.money).toBe(w.s.families.P.money);
      expect(w.s.families.P.money).toBe(money + CHAPTERS[3].reward);
    }
  });

  it('c4: a save just before the last goal, loaded, still ends with one story', () => {
    const w0 = at('c4');
    const w = reload(w0);
    w.kill(person(w, 'mick'), hero(w));
    victory(w);
    expect(newsLike(w, /MICK DOYLE/).length).toBe(1);
    expect(settleChapter(w).headlines?.length).toBe(1);
  });

  it('c6: the robbery and the jailbreak in either order, or in the same tick, end with one bank story', () => {
    for (const order of ['free-first', 'rob-first', 'same-tick'] as const) {
      const w = at('c6');
      const kBefore = famUnits(w, 'K');
      if (order === 'free-first') { w.s.flags['freed:dot'] = 1; ticks(w, 5); expect(w.s.result).toBeNull(); rob(w, 4100); }
      if (order === 'rob-first') {
        rob(w, 4100);
        ticks(w, 10);
        // the chapter goes on: the Kessler answer comes onto the street now, once
        expect(w.s.result).toBeNull();
        expect(famUnits(w, 'K')).toBeGreaterThan(kBefore);
        const k = famUnits(w, 'K');
        ticks(w, 20);
        expect(famUnits(w, 'K')).toBeLessThanOrEqual(k);
        w.s.flags['freed:dot'] = 1;
      }
      if (order === 'same-tick') { w.s.flags['freed:dot'] = 1; rob(w, 4100); }
      victory(w);
      const bank = newsLike(w, /VAULT/);
      expect(bank.length, order).toBe(1);
      const r = settleChapter(w);
      if (order !== 'rob-first') expect(r.headlines?.some((h) => /VAULT/.test(h)), order).toBe(true);
      else expect(r.headlines ?? []).toEqual([]);
    }
  });

  it('c7: Victor and the manor in either order, or together, give one story of his death', () => {
    for (const order of ['victor-last', 'manor-last', 'same-tick'] as const) {
      const w = at('c7');
      const manor = () => { for (const b of w.byTag('heights.khq')) w.capture(b, 'P', [hero(w)]); };
      const victor = () => w.kill(person(w, 'victor'), hero(w));
      if (order === 'victor-last') { manor(); ticks(w, 5); expect(w.s.result).toBeNull(); victor(); }
      if (order === 'manor-last') { victor(); ticks(w, 5); expect(w.s.result).toBeNull(); manor(); }
      if (order === 'same-tick') { victor(); manor(); }
      victory(w);
      expect(newsLike(w, /VICTOR KESSLER/).length, order).toBe(1);
      const r = settleChapter(w);
      expect(r.headlines?.some((h) => /VICTOR KESSLER/.test(h)) ?? false, order).toBe(order !== 'manor-last');
    }
  });

  it('c2: an event while the mission goes on happens once (control)', () => {
    const w = at('c2');
    const doyles = famUnits(w, 'D');
    w.s.flags['held:runner'] = 1;
    ticks(w, 10);
    expect(w.s.result).toBeNull();
    expect(newsLike(w, /collector vanishes/).length).toBe(1);
    const after = famUnits(w, 'D');
    expect(after).toBeGreaterThan(doyles);
    ticks(w, 50);
    expect(newsLike(w, /collector vanishes/).length).toBe(1);
    expect(famUnits(w, 'D')).toBeLessThanOrEqual(after);
  });

  it('a loss in the same pass beats the win', () => {
    // Mick dies in the same moment the last free man is taken away and the till is empty
    const w = at('c4');
    const mick = person(w, 'mick');
    for (const u of w.s.units) if (u.fam === 'P' && u.loc !== 'dead') { u.loc = 'jail'; u.bail = 5000; }
    w.s.families.P.money = 0;
    w.kill(mick, null);
    ticks(w, 10);
    expect(w.s.result).not.toBeNull();
    expect(w.s.result!.winner).toBeNull();
  });
  it('c5: taking the hall and its safe in the same pass wins at once, with one story of the Doyles\' end', () => {
    const w = at('c5');
    for (const b of w.byTag('orchard.dhq')) w.capture(b, 'P', [hero(w)]);
    w.s.flags['cracked:orchard.dhq'] = 1;
    ticks(w, 5);
    expect(w.s.result?.winner).toBe('P');
    expect(newsLike(w, /DOYLE.*FINISHED/).length).toBe(1);
    expect(settleChapter(w).headlines?.some((h) => /HALL FALLS/.test(h))).toBe(true);
  });

  it('c7: the timed Kessler raid still comes at its hour, once', () => {
    const w = at('c7');
    const t = w.s.script.find((x) => x.at)!;
    const due = (t.at!.day - 1) * 24 + t.at!.hour;
    const k0 = famUnits(w, 'K');
    while (w.absHour() < due - 0.05) { w.tick(); if (w.s.result) break; }
    expect(t.fired).toBe(false);
    ticks(w, 10);
    expect(t.fired).toBe(true);
    expect(newsLike(w, /Kessler cars seen massing/).length).toBe(1);
    expect(famUnits(w, 'K')).toBeGreaterThan(k0);
  });
});
