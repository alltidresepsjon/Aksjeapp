// Automatic player: plays the whole campaign on every difficulty using only the
// player's Command interface (like a real player would), and reports where it gets stuck.
//
//   npm run autoplay                 all difficulties, all chapters
//   npm run autoplay -- normal c3    one difficulty, start at a chapter (earlier chapters are played first)
//   npm run autoplay -- --city --rules 1   the original chapter 3/4 goals (default: rules 2)
//   npm run autoplay -- --tries 3    attempts per chapter before giving up (default 2)

import {
  BTYPES, CHAPTERS, DIFFICULTY, VEHICLES, buildChapterWorld, newCity, activateChapter, settleChapter, toSafehouse, toBriefing, citySave, loadCity, finishChapter, newCampaign, hireFromAd, isOpen, workingBars, deal as dealOf,
  type Building, type CampaignSave, type ChapterDef, type Command, type Difficulty, type Unit, type World,
} from '../packages/shared/src/index';

const P = 'P';
const args = process.argv.slice(2);
const TRACE = args.includes('--trace');
const TRACE_FINE = args.includes('--fine');
const VERBOSE = args.includes('-v');
const RULES = args.includes('--rules') ? +args[args.indexOf('--rules') + 1] : 2;
const MAX_DAYS = +(process.env.MAX_DAYS ?? 12);
const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

interface Attempt {
  chapter: string; seed: number; result: 'won' | 'lost' | 'timeout'; text: string; day: number; hour: number;
  objectives: string[]; incomeBy: string; owned: number; money0: number; flow: string; dead: number; crew: number; money: number; errors: [string, number][];
}

class Bot {
  errors = new Map<string, number>();
  wanted = new Map<number, string>();
  started = false;
  constructor(readonly w: World) {}

  spend = new Map<string, number>();
  cmd(c: Command): boolean {
    const before = this.s.families[P].money;
    const e = this.w.command(P, c);
    const d = before - this.s.families[P].money;
    if (d) this.spend.set(c.c, (this.spend.get(c.c) ?? 0) + d);
    if (e && process.env.DBG && e.includes('not open')) console.log('LOCKED', JSON.stringify(c), (c as { b?: number }).b !== undefined ? this.s.buildings[(c as { b: number }).b].tag + ' d' + this.s.buildings[(c as { b: number }).b].district : '');
    if (e) { const k = `${c.c}: ${e}`; this.errors.set(k, (this.errors.get(k) ?? 0) + 1); }
    return !e;
  }

  get s() { return this.w.s; }
  /** A cash goal is open: only spend what is needed. */
  get saving() { return this.s.objectives.some((o) => !o.done && o.def.k === 'cash'); }
  get reserve() {
    const needCar = this.s.objectives.some((o) => !o.done && (o.def.k === 'car' || o.def.k === 'kidnap')) && !this.s.vehicles.some((v) => !v.dead && v.fam === P && v.model !== 'truck');
    // a war chest is counted from the chapter start, less any advance from the bank
    const chest = this.saving ? (this.s.flags.startMoney ?? 0) + (this.s.camp?.advance ?? 0) + 2500 : 0;
    return chest + (needCar ? 650 : 0);
  }
  get fam() { return this.s.families[P]; }
  get hq() { return this.w.hqOf(P); }
  crew(): Unit[] {
    return this.s.units.filter((u) => u.fam === P && this.w.active(u) && !u.guard && !u.cop && !(u.heldBy && u.heldBy !== P));
  }
  /** People who can be sent on errands: everyone but the hero, unless he is all we have. */
  hands(busy: Set<number>): Unit[] {
    const c = this.crew().filter((u) => !busy.has(u.id));
    return c.filter((u) => !u.hero);
  }
  /** Gives a unit an order only when it is not already doing that. */
  give(u: Unit, key: string, c: Command) {
    if (this.wanted.get(u.id) === key && u.order.k !== 'idle') return;
    if (this.cmd(c)) this.wanted.set(u.id, key);
  }
  businessFree(b: Building) { return !b.owner && !b.burned && BTYPES[b.type].business && b.type !== 'hq' && this.w.isOpenB(b); }

  think() {
    const w = this.w, s = this.s;
    const crew = this.crew();
    if (!this.started) {
      this.started = true;
      this.cmd({ c: 'retreat', units: crew.map((u) => u.id), on: true });
    }
    this.hostages();
    this.jail();
    this.hire();

    const busy = new Set<number>();
    const goals = s.objectives.filter((o) => !o.done && !o.failed && !o.optional && (!o.after || s.objectives.find((x) => x.id === o.after)?.done));

    if (w.advanceOffer() > 0) this.cmd({ c: 'advance' });
    // keep a car around when a goal needs one
    for (const o of goals) {
      if (o.def.k === 'car' || o.def.k === 'kidnap') this.ensureCar();
    }
    // optional fires first: an arsonist with an escort torches what the briefing says to burn
    for (const o of s.objectives.filter((x) => x.optional && !x.done && !x.failed && x.def.k === 'destroy')) {
      const d = o.def as { k: 'destroy'; tag: string };
      const arso = this.hands(busy).find((u) => u.spec === 'arsonist' && u.hp > u.maxHp * 0.5);
      if (!arso) break;
      const t = w.byTag(d.tag).filter((b) => !b.burned).sort((a, c) => dist(a.door, w.pos(arso)) - dist(c.door, w.pos(arso)))[0];
      if (!t) break;
      const going = arso.order.k === 'goto' && arso.order.b === t.id;
      const esc = this.hands(busy).filter((u) => u !== arso && !u.hero && u.hp > u.maxHp * (going ? 0.4 : 0.75)).sort((a, c) => dist(w.pos(a), t.door) - dist(w.pos(c), t.door)).slice(0, 4);
      if (!going && esc.length < 3) break; // not without a proper escort
      const team = [arso, ...esc];
      team.forEach((u) => busy.add(u.id));
      this.cmd({ c: 'stance', units: team.map((u) => u.id), stance: 'aggressive' });
      this.give(arso, 'torch' + t.id, { c: 'act', units: [arso.id], b: t.id, act: 'torch' });
      // the escort clears the guards at the door first
      const near = s.units.filter((x) => x.fam === t.owner && x.loc === 'street' && dist(x, t.door) < 6);
      for (const u of team.slice(1)) {
        const foe = near.sort((a, c) => dist(a, w.pos(u)) - dist(c, w.pos(u)))[0];
        if (foe) this.give(u, 'atk' + foe.id, { c: 'attack', units: [u.id], target: foe.id });
        else this.give(u, 'esc' + t.id, { c: 'move', units: [u.id], x: t.door.x, y: t.door.y });
      }
    }
    for (const o of goals) {
      const d = o.def;
      const free = () => this.hands(busy);
      switch (d.k) {
        case 'defend': {
          const near = (s.day === d.untilDay - 1 && s.hour >= 19) || (s.day === d.untilDay && s.hour < d.untilHour) || (s.day === d.untilDay && d.untilHour > 12 && s.hour >= d.untilHour - 6);
          if (!near) break;
          const b = w.byTag(d.tag)[0];
          for (const u of this.crew().filter((x) => !busy.has(x.id))) { busy.add(u.id); if (u.loc !== 'inside' || u.bld !== b.id) this.give(u, 'enter' + b.id, { c: 'act', units: [u.id], b: b.id, act: 'enter' }); }
          break;
        }
        case 'kill': {
          const t = s.units.find((u) => u.tag === d.tag && u.loc !== 'dead');
          if (!t) break;
          const squad = free();
          squad.forEach((u) => busy.add(u.id));
          if (t.loc === 'inside') { const b = s.buildings[t.bld]; if (!this.ready(squad, b)) { squad.forEach((u) => busy.delete(u.id)); break; } this.assault(squad, b); }
          else if (t.loc === 'street' || t.loc === 'car') {
            this.cmd({ c: 'stance', units: squad.map((u) => u.id), stance: 'aggressive' });
            for (const u of squad) this.give(u, 'atk' + t.id, { c: 'attack', units: [u.id], target: t.id });
          }
          break;
        }
        case 'capture': {
          const b = w.byTag(d.tag).filter((x) => x.owner !== P).sort((a, c) => dist(a.door, this.hq?.door ?? a.door) - dist(c.door, this.hq?.door ?? c.door))[0];
          if (!b) break;
          const squad = free();
          if (!this.ready(squad, b)) break; // too strong yet: grow the crew and bleed them first
          squad.forEach((u) => busy.add(u.id));
          this.assault(squad, b);
          break;
        }
        case 'kidnap': this.kidnap(d.tag, free(), busy); break;
        case 'racket': this.racket(d.kind); break;
        case 'deliver': case 'contract': case 'service': break; // the truck keeps crates flowing (deliver())
        case 'bar': this.racket('speakeasy'); break;
        case 'order': {
          const bar = workingBars(w)[0];
          if (!bar) { this.racket('speakeasy'); break; }
          const d = dealOf(w);
          if (!d?.customer || d.pickup === undefined || !workingBars(w).some((b) => b.id === d.pickup)) this.cmd({ c: 'deal', customer: d?.customer ?? 'dock', pickup: bar.id });
          break;
        }
        case 'mick': { // the bot takes the old road: find Mick and kill him
          const t = s.units.find((u) => u.tag === 'mick' && u.loc !== 'dead');
          if (!t) break;
          const squad = free();
          squad.forEach((u) => busy.add(u.id));
          if (t.loc === 'inside') { const b = s.buildings[t.bld]; if (!this.ready(squad, b)) { squad.forEach((u) => busy.delete(u.id)); break; } this.assault(squad, b); }
          else { this.cmd({ c: 'stance', units: squad.map((u) => u.id), stance: 'aggressive' }); for (const u of squad) this.give(u, 'atk' + t.id, { c: 'attack', units: [u.id], target: t.id }); }
          break;
        }
        case 'crack': this.crack(w.byTag(d.tag)[0], busy); break;
        case 'rob': this.rob(busy); break;
        default: break; // control, cash, car, free, interrogate: handled by the economy, hiring, jail and hostages
      }
    }
    this.defend(busy);
    this.guards();
    // the hero stays home unless everyone is needed
    const hero = this.crew().find((u) => u.hero && !busy.has(u.id));
    if (hero && this.hq && this.crew().length > 1) {
      busy.add(hero.id);
      if (hero.loc !== 'inside') this.give(hero, 'home', { c: 'act', units: [hero.id], b: this.hq.id, act: 'enter' });
    }
    this.deliver(busy);
    this.rackets();
    this.economy(this.crew().filter((u) => !busy.has(u.id)));
    this.arm();
  }

  /** Rivals at one of our doors: everyone healthy nearby goes to fight them. */
  defend(busy: Set<number>) {
    const s = this.s, w = this.w;
    const foes = s.units.filter((t) => t.fam !== P && !t.cop && t.loc === 'street' && w.active(t));
    for (const b of s.buildings) {
      if (b.owner !== P) continue;
      const att = foes.filter((t) => dist(t, b.door) < 5);
      const prog = Object.entries(b.prog).some(([f, v]) => f !== P && v > 2);
      if (!att.length && !prog) continue;
      const pool = this.hands(busy).filter((u) => u.hp > u.maxHp * 0.45 && dist(w.pos(u), b.door) < 22)
        .sort((a, c) => dist(w.pos(a), b.door) - dist(w.pos(c), b.door)).slice(0, att.length + 2);
      if (!pool.length) continue;
      this.cmd({ c: 'stance', units: pool.map((u) => u.id), stance: 'aggressive' });
      for (const u of pool) {
        busy.add(u.id);
        const t = att.sort((a, c) => dist(a, w.pos(u)) - dist(c, w.pos(u)))[0];
        if (t) this.give(u, 'atk' + t.id, { c: 'attack', units: [u.id], target: t.id });
        else this.give(u, 'enter' + b.id, { c: 'act', units: [u.id], b: b.id, act: 'enter' });
      }
    }
  }

  /** Paid guards in the places that earn the most. */
  guards() {
    const s = this.s;
    if (this.fam.money < 450 + this.reserve * 0.5 || s.tick % 50) return;
    const worth = (b: Building) => (b.racket ? 3 : 0) + (b.type === 'hq' ? 2 : 0) + BTYPES[b.type].income / 60;
    const b = s.buildings.filter((x) => x.owner === P && !x.burned && (x.racket || x.type === 'hq'))
      .filter((x) => s.units.filter((u) => u.guard && u.bld === x.id && u.loc === 'inside').length < (x.type === 'hq' ? 2 : 1))
      .sort((a, c) => worth(c) - worth(a))[0];
    if (b) this.cmd({ c: 'hireGuard', b: b.id });
  }

  /** Like a player peeking in: storm only with clearly more guns than are inside (or once already at it). */
  ready(squad: Unit[], b: Building) {
    if (b.type !== 'hq') return true;
    if (squad.some((u) => u.order.k === 'goto' && u.order.b === b.id)) return true;
    const inside = this.s.units.filter((x) => x.fam === b.owner && x.loc === 'inside' && x.bld === b.id).length;
    const fit = squad.filter((u) => u.hp > u.maxHp * 0.8).length;
    return fit >= Math.ceil(inside * 1.25) + 1;
  }

  /** Everyone takes over a building together, fighting what comes out. */
  assault(squad: Unit[], b: Building) {
    if (!squad.length) return;
    // wait for the wounded and gather a few before going in
    // a headquarters is only stormed by the whole crew at full strength; once in, they stay in
    const hq = b.type === 'hq';
    const going = squad.filter((u) => u.order.k === 'goto' && u.order.b === b.id);
    const fit = squad.filter((u) => u.hp > u.maxHp * (hq && !going.length ? 0.8 : 0.5));
    if (fit.length < Math.min(hq ? 5 : 3, squad.length)) {
      if (hq && this.hq) for (const u of squad) if (!going.includes(u) && !(u.loc === 'inside' && u.bld === this.hq.id)) this.give(u, 'home', { c: 'act', units: [u.id], b: this.hq.id, act: 'enter' });
      if (!going.length) return;
    }
    this.cmd({ c: 'stance', units: fit.map((u) => u.id), stance: 'aggressive' });
    for (const u of fit) this.give(u, 'take' + b.id, { c: 'act', units: [u.id], b: b.id, act: 'takeover' });
  }

  economy(all: Unit[]) {
    const s = this.s, home = this.hq?.door ?? { x: 0, y: 0 };
    // the wounded go home to heal
    const hurt = all.filter((u) => u.hp < u.maxHp * 0.5);
    for (const u of hurt) if (this.hq && !(u.loc === 'inside' && u.bld === this.hq.id)) this.give(u, 'home', { c: 'act', units: [u.id], b: this.hq.id, act: 'enter' });
    const free = all.filter((u) => !hurt.includes(u) && !(u.loc === 'inside' && u.hp < u.maxHp * 0.85));
    const open = isOpen(s.hour);
    const targets = s.buildings.filter((b) => this.businessFree(b)).sort((a, b) => dist(a.door, home) - dist(b.door, home));
    let i = 0;
    const G = free.length >= 6 ? 3 : free.length;
    for (let k = 0; k < free.length; k += G) {
      const pair = free.slice(k, k + G);
      const b = targets[i++ % Math.max(1, Math.min(targets.length, 2))];
      if (!b) {
        // nothing left to extort: hit the weakest rival business
        const r = s.buildings.filter((x) => x.owner && x.owner !== P && this.w.isOpenB(x) && BTYPES[x.type].business && x.type !== 'hq' && !x.burned)
          .sort((a, c) => dist(a.door, home) - dist(c.door, home))[0];
        const held = r ? this.s.units.filter((x) => x.fam === r.owner && x.loc === 'inside' && x.bld === r.id).length : 0;
        if (r && free.filter((u) => u.hp > u.maxHp * 0.7).length >= Math.max(4, held * 2 + 2)) this.assault(free, r);
        else if (this.hq) for (const u of free) if (u.loc !== 'inside') this.give(u, 'home', { c: 'act', units: [u.id], b: this.hq.id, act: 'enter' });
        return;
      }
      const act = open ? 'extort' : 'takeover';
      if (!open && free.length < 3) { for (const u of free) if (this.hq && u.loc !== 'inside') this.give(u, 'home', { c: 'act', units: [u.id], b: this.hq.id, act: 'enter' }); return; }
      for (const u of pair) this.give(u, act + b.id, { c: 'act', units: [u.id], b: b.id, act });
    }
    // buy businesses with spare cash in the day
    if (open && this.fam.money > 2500 && targets[0] && BTYPES[targets[0].type].price && free[0]) {
      this.cmd({ c: 'act', units: [free[0].id], b: targets[0].id, act: 'buy' });
    }
  }

  ensureCar() {
    const s = this.s;
    if (s.vehicles.some((v) => !v.dead && v.fam === P && v.model !== 'truck')) return;
    const g = s.buildings.filter((b) => b.type === 'garage' && (!b.owner || b.owner === P) && this.w.isOpenB(b)).sort((a, b) => dist(a.door, this.hq!.door) - dist(b.door, this.hq!.door))[0];
    if (g) this.cmd({ c: 'buyCar', b: g.id, model: 'sedan' });
  }

  kidnap(tag: string, free: Unit[], busy: Set<number>) {
    const s = this.s;
    const t = s.units.find((u) => u.tag === tag);
    if (!t || t.loc === 'dead') return;
    const car = s.vehicles.find((v) => !v.dead && v.fam === P && v.model !== 'truck');
    if (!car) return;
    // he is in our car: drive home
    if (t.loc === 'car' && t.heldBy === P) {
      const v = this.w.vehicle(t.car);
      if (v && v.seats.some((id) => this.w.anyUnit(id)?.fam === P)) {
        if (!v.path.length && dist(v, this.hq!.door) > 1.5) this.cmd({ c: 'drive', v: v.id, x: this.hq!.door.x, y: this.hq!.door.y });
      } else if (v) {
        const d = free[0]; if (d) { busy.add(d.id); this.give(d, 'board' + v.id, { c: 'board', units: [d.id], v: v.id }); }
      }
      return;
    }
    if (t.loc === 'inside') {
      // he is hiding: wait at the door (storming in would get him shot)
      const b = s.buildings[t.bld];
      const wait = free.filter((x) => !x.hero).slice(0, 3);
      if (wait.length) this.cmd({ c: 'stance', units: wait.map((u) => u.id), stance: 'defensive' });
      for (const u of wait) { busy.add(u.id); this.give(u, "wait" + b.id, { c: "move", units: [u.id], ...this.w.pf.nearestWalkable({ x: b.door.x + 5, y: b.door.y + 5 }) }); }
      return;
    }
    if (t.loc !== 'street') return;
    // a driver keeps the car close to the target
    let driver = car.seats.map((id) => this.w.anyUnit(id)).find((u) => u && u.fam === P);
    if (!driver) {
      const d = free.sort((a, b) => dist(this.w.pos(a), car) - dist(this.w.pos(b), car))[0];
      if (d) { busy.add(d.id); this.cmd({ c: 'stance', units: [d.id], stance: 'passive' }); this.give(d, 'board' + car.id, { c: 'board', units: [d.id], v: car.id }); }
    } else {
      busy.add(driver.id);
      if (dist(car, t) > 3.5 && (!car.path.length || dist(car.path[car.path.length - 1], t) > 3)) this.cmd({ c: 'drive', v: car.id, x: t.x, y: t.y });
    }
    const grabbers = free.filter((u) => !busy.has(u.id) && u.id !== driver?.id);
    if (grabbers.length < 2) return;
    grabbers.forEach((u) => busy.add(u.id));
    this.cmd({ c: 'stance', units: grabbers.map((u) => u.id), stance: 'aggressive' });
    for (const u of grabbers) this.give(u, 'kid' + t.id, { c: 'kidnap', units: [u.id], target: t.id });
  }

  hostages() {
    for (const u of this.s.units) {
      if (u.loc !== 'held' || u.heldBy !== P) continue;
      if (this.s.flags['talked:' + u.id]) this.cmd({ c: 'hostage', unit: u.id, what: 'ransom' });
      else this.cmd({ c: 'hostage', unit: u.id, what: 'interrogate' });
    }
  }

  jail() {
    const s = this.s;
    for (const u of s.units) {
      if (u.fam !== P || u.loc !== 'jail' || u.trial?.releaseDay) continue;
      const fixer = s.units.some((x) => x.fam === P && x.spec === 'fixer' && this.w.active(x));
      const cost = Math.round(u.bail * (fixer ? 0.5 : 1));
      const matters = u.hero || !!u.tag || this.needSpec().includes(u.spec);
      if (this.fam.money >= cost + (matters ? 150 : 1200 + this.reserve)) { this.cmd({ c: 'bail', unit: u.id }); continue; }
      // a judge sets everyone free
      const court = s.buildings.find((b) => b.type === 'courthouse' && this.w.isOpenB(b));
      const crew = this.crew();
      if (court && crew[0] && this.fam.money >= this.w.bribeCost(court, crew[0]) + 100 && isOpen(s.hour)) {
        this.give(crew[0], 'bribe' + court.id, { c: 'act', units: [crew[0].id], b: court.id, act: 'bribe' });
      }
    }
  }

  needSpec(): string[] {
    const need: string[] = [];
    for (const o of this.s.objectives) {
      if (o.done) continue;
      if (o.def.k === 'crack' || o.def.k === 'rob') need.push('safecracker');
      if (o.def.k === 'destroy' && !o.failed) need.push('arsonist');
    }
    return need;
  }

  hire() {
    const s = this.s, f = this.fam;
    const crew = this.crew();
    for (const spec of this.needSpec()) {
      if (crew.some((u) => u.spec === spec)) continue;
      const ad = s.ads.find((a) => a.spec === spec && a.fee <= f.money);
      if (ad) { this.cmd({ c: 'hire', ad: ad.id }); return; }
    }
    if (crew.length < 9 && s.ads.length) {
      const best = [...s.ads].sort((a, b) => (b.stats.muscle + b.stats.aim) - (a.stats.muscle + a.stats.aim))[0];
      if (f.money > best.fee + (crew.length < 6 ? 250 : 900) + (crew.length < 6 ? 0 : this.reserve)) this.cmd({ c: 'hire', ad: best.id });
    }
  }

  arm() {
    const s = this.s, f = this.fam;
    if (f.money < 1800 + this.reserve || !isOpen(s.hour) || s.tick % 50) return;
    const pawn = s.buildings.find((b) => b.type === 'pawn' && (!b.owner || b.owner === P));
    if (!pawn) return;
    const u = this.crew().find((x) => x.weapon === 'revolver' || x.weapon === 'fists');
    if (u && u.loc !== 'car') this.give(u, 'arm' + pawn.id, { c: 'act', units: [u.id], b: pawn.id, act: 'arm', arg: 'tommy' });
  }

  racket(kind: 'still' | 'speakeasy' | string) {
    const s = this.s;
    if (s.buildings.some((b) => b.owner === P && b.racket === kind)) return;
    const front = s.buildings.filter((b) => b.owner === P && BTYPES[b.type].front && !b.racket && !b.burned)
      .sort((a, b) => (b.manager ? 1 : 0) - (a.manager ? 1 : 0))[0];
    if (!front) return; // the economy will win one
    if (!front.manager) { if (front.candidates.length) this.cmd({ c: 'manager', b: front.id, idx: 0 }); return; }
    this.cmd({ c: 'racket', b: front.id, kind: kind as never });
  }

  /** Spare fronts get a gambling den: it needs no supplies. */
  rackets() {
    const s = this.s;
    if (this.fam.money < 900 + this.reserve || s.tick % 100) return;
    const front = s.buildings.find((b) => b.owner === P && BTYPES[b.type].front && !b.racket && !b.burned);
    if (!front) return;
    if (!front.manager) { if (front.candidates.length) this.cmd({ c: 'manager', b: front.id, idx: 0 }); return; }
    // keep one clean front free for a still or speakeasy if a goal still asks for one
    if (s.objectives.some((o) => !o.done && o.def.k === 'racket')) return;
    this.cmd({ c: 'racket', b: front.id, kind: 'gambling' });
  }

  deliver(busy: Set<number>) {
    const s = this.s;
    const speak = s.buildings.find((b) => b.owner === P && b.racket === 'speakeasy');
    if (!speak) return;
    const truck = s.vehicles.find((v) => !v.dead && v.fam === P && VEHICLES[v.model].cargo > 0);
    if (!truck) return;
    const driver = truck.seats.map((id) => this.w.anyUnit(id)).find((u) => u && u.fam === P);
    if (!driver) {
      const d = this.hands(busy).filter((u) => u.loc !== 'car').sort((a, b) => dist(this.w.pos(a), truck) - dist(this.w.pos(b), truck))[0];
      if (d) { busy.add(d.id); this.give(d, 'board' + truck.id, { c: 'board', units: [d.id], v: truck.id }); }
      return;
    }
    busy.add(driver.id);
    if (truck.route) return;
    const still = s.buildings.find((b) => b.owner === P && b.racket === 'still');
    const pier = s.buildings.filter((b) => b.type === 'pier' && this.w.isOpenB(b) && (!b.owner || b.owner === P)).sort((a, b) => dist(a.door, speak.door) - dist(b.door, speak.door))[0];
    const from = pier && this.fam.money > 400 ? pier : still;
    if (from) this.cmd({ c: 'route', v: truck.id, from: from.id, to: speak.id });
  }

  crack(b: Building | undefined, busy: Set<number>) {
    if (!b) return;
    const sc = this.crew().find((u) => u.spec === 'safecracker');
    if (!sc) return;
    busy.add(sc.id);
    if (!sc.task) this.give(sc, 'crack' + b.id, { c: 'act', units: [sc.id], b: b.id, act: 'crack' });
  }

  rob(busy: Set<number>) {
    const s = this.s;
    const bank = s.buildings.find((b) => b.type === 'bank');
    const sc = this.crew().find((u) => u.spec === 'safecracker');
    if (!bank || !sc) return;
    busy.add(sc.id);
    if (!this.w.night() || bank.safe <= 0) {
      if (dist(this.w.pos(sc), bank.door) > 4 && s.hour > 17) this.give(sc, 'wait' + bank.id, { c: 'move', units: [sc.id], x: bank.door.x + 2, y: bank.door.y + 2 });
      return;
    }
    if (!sc.task) this.give(sc, 'crack' + bank.id, { c: 'act', units: [sc.id], b: bank.id, act: 'crack' });
    // two guards stand with him
    const guards = this.crew().filter((u) => !busy.has(u.id) && u.id !== sc.id).slice(0, 2);
    for (const g of guards) { busy.add(g.id); this.give(g, 'guard' + bank.id, { c: 'move', units: [g.id], x: bank.door.x + 0.8, y: bank.door.y + 0.8 }); }
  }
}

function playChapter(def: ChapterDef, save: CampaignSave, seed: number): { a: Attempt; w: World } {
  const crewIds = pickCrew(save, def.slots);
  return playWorld(def, buildChapterWorld(def, save, crewIds, seed), seed);
}

function playWorld(def: ChapterDef, w: World, seed: number): { a: Attempt; w: World } {
  const day0 = w.s.day;
  const bot = new Bot(w);
  (w as unknown as { wanted: Map<number, string> }).wanted = bot.wanted;
  const books: Record<string, number> = {};
  const book = w.book.bind(w);
  const byWhat: Record<string, number> = {};
  w.book = (f, k, amount, what) => { if (f === P) { books[k] = (books[k] ?? 0) + amount; if (k === 'income') { const b = w.s.buildings.find((x) => x.name === what); const key = b ? (b.racket ?? b.type) : String(what); byWhat[key] = (byWhat[key] ?? 0) + amount; } } book(f, k, amount, what); };
  if (TRACE_FINE) { const k = w.kill.bind(w); w.kill = (t, by) => { if (t.tag || t.fam === P) console.log(`   d${w.s.day} ${w.s.hour.toFixed(1)} ` + `   KILL ${t.name} [${t.order.k}${(t.order as { act?: string }).act ?? ''} ${w.wanted?.get?.(t.id) ?? ''}] at ${w.nearestStreet(t)} by ${by ? `${by.name} (${by.fam}) order ${by.order.k} loc ${by.loc}` : 'nobody'}`); k(t, by); }; }
  const startCrew = w.s.units.filter((u) => u.fam === P).length;
  const doneAt: Record<string, string> = {};
  while (!w.s.result && w.s.day - day0 < MAX_DAYS) {
    if (w.s.tick % 10 === 0) { bot.think(); for (const o of w.s.objectives) if (o.done && !doneAt[o.id]) doneAt[o.id] = `d${w.s.day} ${Math.floor(w.s.hour)}h`; }
    if (TRACE_FINE) { const r = w.s.units.find((u) => u.tag === 'runner'); if (r && (r as { _l?: string })._l !== r.loc + r.heldBy) { console.log(`   runner -> ${r.loc} held:${r.heldBy} hp ${Math.round(r.hp)} t${w.s.tick} killed:${w.s.flags['killed:runner'] ?? 0}`); (r as { _l?: string })._l = r.loc + r.heldBy; } }
    if (TRACE && w.s.tick % (TRACE_FINE ? 20 : 100) === 0) {
      const c = w.s.units.filter((u) => u.fam === P && u.loc !== 'dead');
      for (const o of w.s.obits.slice(0, 3)) if (!(o as { seen?: 1 }).seen) { (o as { seen?: 1 }).seen = 1; console.log(`   † ${o.name} (${o.fam}) by ${o.by} on ${o.where}`); }
      const tg = w.s.units.filter((u) => u.tag && u.fam !== P).map((u) => `[${u.tag}:${u.loc}${Math.round(u.hp)}]`).join('');
      console.log(`d${w.s.day} ${w.s.hour.toFixed(1)} $${Math.round(w.s.families[P].money)} ${tg} [rivals ${Object.values(w.s.families).filter((f) => !f.human).map((f) => { const h = w.hqOf(f.id); return `${f.id}:${w.s.units.filter((u) => u.fam === f.id && w.active(u)).length}/$${Math.round(f.money)}${h ? ' hq' + w.s.units.filter((u) => u.loc === 'inside' && u.bld === h.id).length : ''} biz${w.s.buildings.filter((b) => b.owner === f.id).length}`; }).join(' ')} me:biz${w.s.buildings.filter((b) => b.owner === P).length}] ` + c.map((u) => `${u.name.split(' ')[0]}:${u.loc[0]}${Math.round(u.hp)}${u.order.k[0]}${(u.order as { act?: string }).act?.slice(0, 3) ?? ''}`).join(' '));
    }
    w.tick();
  }
  const s = w.s;
  const result = s.result ? (s.result.winner === P ? 'won' : 'lost') : 'timeout';
  return {
    w,
    a: {
      chapter: def.id, seed, result, text: s.result?.text ?? '', day: s.day, hour: Math.floor(s.hour),
      objectives: s.objectives.map((o) => `${o.done ? '✔' : o.failed ? '✘' : '·'} ${o.optional ? '(opt) ' : ''}${o.text}${o.progress ? ` [${o.progress}]` : ''}${doneAt[o.id] ? ` (${doneAt[o.id]})` : ''}`),
      dead: s.units.filter((u) => u.fam === P && u.loc === 'dead').length, crew: startCrew,
      money: Math.round(s.families[P].money),
      incomeBy: Object.entries(byWhat).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} $${Math.round(v)}`).join(', '),
      owned: w.s.buildings.filter((b) => b.owner === P).length,
      money0: Math.round(w.s.flags.startMoney ?? 0),
      flow: [...Object.entries(books).map(([k, v]) => `${k} ${k === 'income' ? '+' : '-'}$${Math.round(v)}`), ...[...bot.spend.entries()].filter(([k]) => !!process.env.FLOW || !['manager', 'racket', 'buyCar'].includes(k)).map(([k, v]) => `${k} -$${Math.round(v)}`)].join(', '),
      errors: [...bot.errors.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6),
    },
  };
}

function pickCrew(save: CampaignSave, slots: number): string[] {
  const score = (r: CampaignSave['roster'][number]) => r.level * 3 + r.stats.muscle + r.stats.aim + (r.spec === 'safecracker' || r.spec === 'arsonist' ? 6 : 0);
  return [...save.roster].filter((r) => !r.hero).sort((a, b) => score(b) - score(a)).slice(0, slots - 1).map((r) => r.id);
}

/** Between chapters: spend skill points, hire from the papers, keep a cash buffer. */
function safehouse(save: CampaignSave, def: ChapterDef) {
  for (const r of save.roster) while (r.sp > 0) { r.sp--; const k = r.stats.aim <= r.stats.muscle ? 'aim' : 'muscle'; r.stats[k]++; }
  const wantSafe = ['c5', 'c6'].includes(def.id) && !save.roster.some((r) => r.spec === 'safecracker');
  for (const ad of [...save.ads].sort((a, b) => (b.spec === 'safecracker' ? 1 : 0) - (a.spec === 'safecracker' ? 1 : 0))) {
    if (save.roster.length >= def.slots + 1 && !(wantSafe && ad.spec === 'safecracker')) continue;
    if (save.cash - ad.fee < 500) continue;
    hireFromAd(save, ad.id);
  }
}

function runCampaign(diff: Difficulty, tries: number, seed0: number) {
  const save = newCampaign(seed0, diff);
  const log: Attempt[] = [];
  for (const def of CHAPTERS) {
    safehouse(save, def);
    let won = false;
    for (let t = 0; t < tries && !won; t++) {
      const seed = seed0 * 31 + def.num * 1000 + t;
      const { a, w } = playChapter(def, save, seed);
      log.push(a);
      if (a.result === 'won') { finishChapter(save, w, def); won = true; }
    }
    if (!won) break;
  }
  return { save, log };
}

/** The whole campaign in one persistent city, the way a player plays it now: a lost chapter goes back to its checkpoint. */
function runCity(diff: Difficulty, tries: number, seed0: number) {
  let w: World = newCity(seed0, diff, undefined, undefined, RULES);
  const log: Attempt[] = [];
  let done = 0;
  for (const def of CHAPTERS) {
    toBriefing(w);
    // between chapters: spend skill points and hire a specialist when the chapter wants one
    for (const u of w.s.units.filter((x) => x.fam === P && x.loc !== 'dead')) while (u.sp > 0) { const k = u.stats.aim <= u.stats.muscle ? 'aim' : 'muscle'; if (w.command(P, { c: 'skill', unit: u.id, stat: k })) break; }
    const want = ['c5', 'c6'].includes(def.id) ? 'safecracker' : def.objectives.some((o) => o.def.k === 'destroy') ? 'arsonist' : '';
    for (const ad of [...w.s.ads].sort((a, b) => (b.spec === want ? 1 : 0) - (a.spec === want ? 1 : 0))) {
      const crew = w.s.units.filter((u) => u.fam === P && u.loc !== 'dead').length;
      const have = w.s.units.some((u) => u.fam === P && u.loc !== 'dead' && u.spec === want);
      if (crew >= def.slots + 1 && !(want && ad.spec === want && !have)) continue;
      const carGoal = def.objectives.some((o) => o.def.k === 'car' || o.def.k === 'kidnap') && !w.s.vehicles.some((v) => !v.dead && v.fam === P && v.model !== 'truck');
      if (w.s.families[P].money - ad.fee < (carGoal ? 1000 : 400)) continue;
      w.command(P, { c: 'hire', ad: ad.id });
    }
    activateChapter(w);
    const cp = JSON.stringify(citySave(w));
    let won = false;
    for (let t = 0; t < tries && !won; t++) {
      if (t > 0) { w = loadCity(JSON.parse(cp)); (w as unknown as { rng: { s: number } }).rng.s = (seed0 * 7919 + t * 104729) >>> 0; }
      const { a } = playWorld(def, w, seed0 * 31 + def.num * 1000 + t);
      log.push(a);
      if (a.result === 'won') { settleChapter(w); toSafehouse(w); won = true; done++; }
    }
    if (!won) break;
  }
  return { done, log, w };
}

/** A save as a player who got this far might have it: a full crew of the right level and the chapter's minimum cash. */
function synthSave(diff: Difficulty, def: ChapterDef, seed: number): CampaignSave {
  const save = newCampaign(seed, diff);
  const idx = CHAPTERS.indexOf(def);
  save.chapter = idx;
  save.completed = CHAPTERS.slice(0, idx).map((c) => c.id);
  save.cash = def.minCash + idx * 300;
  const lvl = 1 + idx;
  let n = 0;
  const add = (spec: string, role: string, stats: CampaignSave['roster'][number]['stats'], weapon: CampaignSave['roster'][number]['weapon']) =>
    save.roster.push({ id: 'x' + n++, name: `${role} ${n}`, role, spec: spec as never, stats, level: lvl, xp: 0, sp: 0, weapon, wage: 14, hero: false, kills: 0, chapters: idx });
  if (idx >= 4) add('safecracker', 'Safecracker', { muscle: 2, aim: 2, charm: 2, stealth: 5 }, 'revolver');
  if (idx >= 3) add('hitman', 'Hitman', { muscle: 3, aim: 6, charm: 1, stealth: 5 }, 'rifle');
  while (save.roster.length < def.slots + 1) add('none', 'Gunman', { muscle: 3 + Math.floor(idx / 2), aim: 4 + Math.floor(idx / 2), charm: 2, stealth: 2 }, idx >= 4 ? 'tommy' : 'shotgun');
  if (def.objectives.some((o) => o.def.k === 'destroy')) { add('arsonist', 'Arsonist', { muscle: 3, aim: 3, charm: 1, stealth: 5 }, 'revolver'); }
  for (const r of save.roster) { r.level = Math.max(r.level, lvl); for (const k of ['muscle', 'aim'] as const) r.stats[k] = Math.max(r.stats[k], 2 + Math.floor(idx / 2)); }
  if (idx >= 2) save.cars = ['sedan'];
  return save;
}

// ---------- main ----------

const triesArg = args.indexOf('--tries');
const tries = triesArg >= 0 ? +args[triesArg + 1] : 2;
const diffs = (['easy', 'normal', 'hard'] as Difficulty[]).filter((d) => !args.some((a) => a in DIFFICULTY) || args.includes(d));
const t0 = Date.now();
const summary: string[] = [];
const each = args.includes('--each') || args.includes('--only');
const onlyArg = args.indexOf('--only');
const only = onlyArg >= 0 ? args[onlyArg + 1].split(',') : null;
for (const diff of diffs) {
  if (each) {
    // every chapter on its own, from a fitting save, so a wall early on does not hide what comes after
    console.log(`\n=== ${diff.toUpperCase()} (each chapter alone) ===`);
    const line: string[] = [];
    for (const def of CHAPTERS.filter((c) => !only || only.includes(c.id))) {
      let won = 0; const days: number[] = [];
      for (let t = 0; t < tries; t++) {
        const { a } = playChapter(def, synthSave(diff, def, 11 + t), 5000 + def.num * 100 + t);
        if (a.result === 'won') { won++; days.push(a.day); }
        else if (t === 0 || VERBOSE) {
          console.log(`\n${a.chapter} try ${t + 1}: ${a.result.toUpperCase()} on day ${a.day} ${String(a.hour).padStart(2, '0')}:00, ${a.dead}/${a.crew} dead${a.text ? ` — ${a.text}` : ''}`);
          for (const o of a.objectives) console.log('   ' + o);
        }
      }
      line.push(`${def.id} ${won}/${tries}${days.length ? ` (day ${Math.min(...days)}–${Math.max(...days)})` : ''}`);
    }
    summary.push(`${diff}: ` + line.join(', '));
    continue;
  }
  if (args.includes('--city')) {
    const { done, log, w } = runCity(diff, tries, args.includes('--seed') ? +args[args.indexOf('--seed') + 1] : 7);
    console.log(`\n=== ${diff.toUpperCase()} (one city) ===`);
    for (const a of log) {
      console.log(`\n${a.chapter}: ${a.result.toUpperCase()} on day ${a.day} ${String(a.hour).padStart(2, '0')}:00, money $${a.money}, ${a.dead}/${a.crew} dead, owns ${a.owned}${a.text ? ` — ${a.text}` : ''}`);
      for (const o of a.objectives) console.log('   ' + o);
      if (a.result !== 'won' || process.env.FLOW) console.log(`   money: start $${a.money0}, ${a.flow}\n   refused: ` + a.errors.map(([e, n]) => `${e} (${n}×)`).join('; '));
    }
    summary.push(`${diff} (city): ${done}/${CHAPTERS.length} chapters` + (done < CHAPTERS.length ? `, stuck on ${CHAPTERS[done].id} ${CHAPTERS[done].title}` : `, campaign finished, save ${(JSON.stringify(citySave(w)).length / 1024).toFixed(0)} KB`));
    continue;
  }
  const { save, log } = runCampaign(diff, tries, 7);
  console.log(`\n=== ${diff.toUpperCase()} ===`);
  for (const a of log) {
    console.log(`\n${a.chapter} (seed ${a.seed}): ${a.result.toUpperCase()} on day ${a.day} ${String(a.hour).padStart(2, '0')}:00, money $${a.money}, ${a.dead}/${a.crew} of the crew dead${a.text ? ` — ${a.text}` : ''}`);
    for (const o of a.objectives) console.log('   ' + o);
    if (a.result !== 'won') console.log(`   money: start $${a.money0}, ${a.flow}\n   income by source: ${a.incomeBy}; buildings owned at the end: ${a.owned}`);
    if (a.result !== 'won' && a.errors.length) console.log('   most refused orders: ' + a.errors.map(([e, n]) => `${e} (${n}×)`).join('; '));
  }
  summary.push(`${diff}: ${save.completed.length}/${CHAPTERS.length} chapters` + (save.completed.length < CHAPTERS.length ? `, stuck on ${CHAPTERS[save.chapter].id} ${CHAPTERS[save.chapter].title}` : ', campaign finished'));
}
console.log('\n' + summary.join('\n') + `\n(${((Date.now() - t0) / 1000).toFixed(0)} s)`);
