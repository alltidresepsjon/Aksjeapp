// Chapter objectives, scripted triggers and win/lose checks.

import { BTYPES } from '../data/buildings';
import { VEHICLES } from '../data/vehicles';
import type { GameEvent, Objective, ScriptAction } from '../types';
import { BUYERS, CONTRACT_CRATES, deal, pickupOk, serviceStatus, witnesses, workingBars } from './deal';
import { soldierInit } from './units';
import type { World } from './world';

const PLAYER = 'P';

function reached(w: World, day: number, hour: number) {
  return w.s.day > day || (w.s.day === day && w.s.hour >= hour);
}

function evaluate(w: World, o: Objective): boolean {
  const s = w.s;
  const fam = s.families[PLAYER];
  const d = o.def;
  const owned = s.buildings.filter((b) => b.owner === PLAYER);
  // "during this chapter" goals count from the chapter's start (the persistent city keeps the old totals)
  const base = s.camp?.base;
  switch (d.k) {
    case 'control': {
      const n = owned.filter((b) => b.type !== 'hq' && BTYPES[b.type].business && (d.district === undefined || b.district === d.district)).length;
      o.progress = `${Math.min(n, d.n)}/${d.n}`;
      return n >= d.n;
    }
    case 'defend': {
      const bs = w.byTag(d.tag).filter((b) => b.tag === d.tag);
      if (bs.some((b) => b.owner !== PLAYER)) { o.failed = true; return false; }
      o.progress = `until day ${d.untilDay}, ${String(Math.floor(d.untilHour)).padStart(2, '0')}:00`;
      return reached(w, d.untilDay, d.untilHour);
    }
    case 'kidnap': case 'interrogate': {
      const done = !!s.flags[(d.k === 'kidnap' ? 'held:' : 'interrogated:') + d.tag];
      // a dead man tells no tales: fail the chapter instead of leaving the player stuck
      if (!done && s.flags['killed:' + d.tag]) o.failed = true;
      return done;
    }
    case 'kill': return !!s.flags['killed:' + d.tag];
    case 'racket': {
      const n = owned.filter((b) => b.racket === d.kind).length;
      o.progress = `${Math.min(n, d.n)}/${d.n}`;
      return n >= d.n;
    }
    case 'deliver': {
      const n = fam.delivered - (base?.delivered ?? 0);
      o.progress = `${Math.min(n, d.n)}/${d.n}`;
      return n >= d.n;
    }
    case 'cash': {
      // growth of the till since the chapter began; an advance from Uncle Tommaso is borrowed, not earned
      const earned = Math.max(0, fam.money - (s.flags.startMoney ?? 0) - (s.camp?.advance ?? 0));
      o.progress = `$${Math.round(earned).toLocaleString('en-US')} / $${d.n.toLocaleString('en-US')}`;
      return earned >= d.n;
    }
    case 'income': {
      const got = (s.flags['income:' + PLAYER] ?? 0) - (base?.income ?? 0);
      o.progress = `$${Math.round(got).toLocaleString('en-US')} / $${d.n.toLocaleString('en-US')}`;
      return got >= d.n;
    }
    case 'destroy': {
      const bs = w.byTag(d.tag);
      o.progress = `${bs.filter((b) => b.burned).length}/${bs.length}`;
      return bs.length > 0 && bs.every((b) => b.burned);
    }
    case 'capture': {
      const bs = w.byTag(d.tag);
      o.progress = bs.length > 1 ? `${bs.filter((b) => b.owner === PLAYER).length}/${bs.length}` : '';
      return bs.length > 0 && bs.every((b) => b.owner === PLAYER);
    }
    case 'crack': return !!s.flags['cracked:' + d.tag];
    case 'free': return !!s.flags['freed:' + d.tag];
    case 'rob': {
      const got = fam.robbed - (base?.robbed ?? 0);
      o.progress = `$${got.toLocaleString('en-US')} / $${d.n.toLocaleString('en-US')}`;
      return got >= d.n;
    }
    case 'car': return s.vehicles.some((v) => !v.dead && v.fam === PLAYER);
    case 'bar': {
      const bars = workingBars(w);
      o.progress = bars.length ? '' : 'needs a manager';
      return bars.length > 0;
    }
    case 'order': {
      const dl = deal(w);
      if (!dl) return false;
      // one bar to choose from: it is chosen for the player
      if (!pickupOk(w, dl.pickup)) { const bars = workingBars(w); if (bars.length === 1) dl.pickup = bars[0].id; }
      const bar = dl.pickup !== undefined ? s.buildings[dl.pickup] : null;
      o.progress = dl.customer ? `${BUYERS[dl.customer].name}${bar ? ` · ${bar.name}` : ' · choose the bar'}` : 'read the slips';
      return !!dl.customer && (pickupOk(w, dl.pickup) || dl.credited >= CONTRACT_CRATES);
    }
    case 'contract': {
      const dl = deal(w);
      if (!dl) return false;
      const bar = dl.pickup !== undefined ? s.buildings[dl.pickup] : null;
      const lost = !pickupOk(w, dl.pickup) && dl.credited < d.n;
      o.progress = `${Math.min(dl.credited, d.n)}/${d.n}${lost ? ' · choose a new bar' : bar ? ` · ${bar.name}` : ''}`;
      return dl.credited >= d.n;
    }
    case 'service': {
      const st = serviceStatus(w);
      const dl = deal(w);
      const best = Math.max(st.n, 0);
      o.progress = `${Math.min(best, d.n)}/${d.n} · next sale ${String(st.next).padStart(2, '0')}:00`;
      return (dl?.served ?? 0) >= d.n;
    }
    case 'mick': {
      const dl = deal(w);
      if (s.flags['killed:mick'] && dl && !dl.mick) dl.mick = 'killed';
      o.progress = `witnesses ${witnesses(w)}/2`;
      return !!s.flags['killed:mick'] || !!s.flags['left:mick'];
    }
  }
  return false;
}

const d0 = (o: Objective) => o.def.k;

export function checkObjectives(w: World) {
  const s = w.s;
  if (s.result) return;
  if (s.mode === 'turf') { checkTurf(w); return; }
  const fam = s.families[PLAYER];
  if (!fam) return;
  // every goal that is open now, with the "after" rules as they stand, until nothing more changes: a goal that unlocks
  // another in the same moment (take the hall, then its safe) is seen in the same pass
  const fresh: Objective[] = [];
  let failed: Objective | null = null;
  for (let changed = true; changed;) {
    changed = false;
    for (const o of s.objectives) {
      if (o.done || o.failed) continue;
      if (o.after && !s.objectives.find((x) => x.id === o.after)?.done) continue;
      if (evaluate(w, o)) {
        o.done = true;
        w.toast(PLAYER, `Objective complete: ${o.text}`);
        s.flags['obj:' + o.id] = 1;
        fresh.push(o);
        changed = true;
      } else if (o.failed && !o.optional && !failed) failed = o;
    }
  }
  // a loss in the same pass comes before any win
  if (failed) {
    if (d0(failed) === 'kidnap' || d0(failed) === 'interrogate') w.lose('He is dead, and dead men do not talk. Keep him alive next time: weaken him, then grab him (and tell the driver to hold fire).');
    else w.lose(`You failed: ${failed.text.toLowerCase()}. Without it the family's name means nothing on these streets.`);
    return;
  }
  // out of people and money
  const crew = s.units.filter((u) => u.fam === PLAYER && !u.cop);
  const active = crew.filter((u) => w.active(u));
  if (!active.length) {
    const bailable = crew.some((u) => u.loc === 'jail' && u.bail <= fam.money);
    if (!bailable && fam.money < 100) { w.lose('No crew, no cash, no friends. The Corrado name fades into the city\'s long memory.'); return; }
  }
  const required = s.objectives.filter((o) => !o.optional);
  const won = required.length > 0 && required.every((o) => o.done);
  // the goals just reached set off their own script reactions now, before the chapter can end, each exactly once
  if (fresh.length) runScript(w, { only: new Set(fresh.map((o) => o.id)), ending: won });
  if (won) w.win(PLAYER, 'All objectives complete.');
}

function checkTurf(w: World) {
  const s = w.s;
  const alive = Object.values(s.families).filter((f) => !f.eliminated);
  const humansAlive = alive.filter((f) => f.human);
  if (alive.length === 1) { w.win(alive[0].id, `${alive[0].name} rules Port Halloran.`); return; }
  if (!humansAlive.length) { w.win(alive[0]?.id ?? '', 'The machines of the underworld have won.'); return; }
  if (s.timeLimitDay && s.day > s.timeLimitDay) {
    let best = alive[0], bestWorth = -1e9;
    for (const f of alive) {
      const worth = f.money + s.buildings.filter((b) => b.owner === f.id).reduce((a, b) => a + (BTYPES[b.type].income * 8 + (b.racket ? 600 : 0)), 0);
      if (worth > bestWorth) { bestWorth = worth; best = f; }
    }
    w.win(best.id, `Time is up. ${best.name} is the richest family in town ($${Math.round(bestWorth).toLocaleString('en-US')} in cash and property).`);
  }
}

/**
 * Fires the chapter's due script triggers: timed ones when their hour comes, goal ones when their goal is done.
 * `only`: just the triggers of these goals. `ending`: the goal has just ended the chapter, so the news is printed and
 * kept for the report, and a reaction that would put new people on the street is called off (and recorded as such).
 */
export function runScript(w: World, opt: { only?: Set<string>; ending?: boolean } = {}) {
  const s = w.s;
  for (const t of s.script) {
    if (t.fired) continue;
    // one of two endings of the same goal: the other trigger stays unfired
    if (t.if && !s.flags[t.if]) continue;
    let go = false;
    if (opt.only) go = !!t.on && opt.only.has(t.on);
    else {
      if (t.at && reached(w, t.at.day, t.at.hour)) go = true;
      if (t.on && s.flags['obj:' + t.on]) go = true;
    }
    if (!go) continue;
    t.fired = true;
    for (const a of t.do) fire(w, a, !!opt.ending);
  }
}

function fire(w: World, a: ScriptAction, ending: boolean) {
  const s = w.s;
  const c = s.camp;
  if (a.k === 'news') {
    w.news(a.text, !!a.big, undefined, a.topic);
    if (ending && c) (c.endNews ??= []).push(a.text);
  } else if (a.k === 'toast') w.toast(PLAYER, a.text, undefined, true);
  else if (a.k === 'flag') s.flags[a.name] = 1;
  else if (a.k === 'wave') {
    const fam = s.families[a.fam];
    if (!fam || fam.eliminated || fam.dormant) return;
    const tgt = w.byTag(a.tag)[0];
    if (ending) {
      // the chapter is over: nobody new comes onto a stopped map. The papers still say what was coming.
      if (c) (c.endSkipped ??= []).push(`${fam.short} gunmen sent after ${tgt ? tgt.name : 'you'} never arrived`);
      return;
    }
    // in the city a family with an open headquarters sends its men from there; others come in from the edge of the open streets
    const home = s.camp ? w.hqOf(a.fam) : null;
    const at = home ? w.pf.nearestWalkable(home.door) : w.edgePoint(a.edge);
    const units = [];
    const n = Math.max(1, a.n + (w.difficulty === 'easy' ? -1 : w.difficulty === 'hard' ? 1 : 0));
    for (let i = 0; i < n; i++) {
      const u = w.addUnit(soldierInit(w.rng, a.fam, fam.statLo, fam.statHi, a.weapon), w.jitter(at, 1));
      u.behavior = { k: 'raid', tag: a.tag };
      u.stance = 'aggressive';
      u.retreat = false;
      units.push(u);
    }
    if (a.car) {
      let left = units.slice();
      while (left.length) {
        const v = w.addVehicle(a.fam, 'sedan', w.pf.nearestWalkable(w.jitter(at, 1)));
        const group = left.slice(0, VEHICLES.sedan.seats);
        left = left.slice(VEHICLES.sedan.seats);
        for (const u of group) w.board(u, v);
        if (tgt) v.path = w.pf.findRoad(v, tgt.door);
        s.flags['autoexit:' + v.id] = 1;
      }
    }
    if (tgt) w.ev({ k: 'toast', text: `${fam.short} gunmen spotted heading for ${tgt.name}!`, fam: PLAYER, x: at.x, y: at.y, urgent: true } as GameEvent);
  }
}
