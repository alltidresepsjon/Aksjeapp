// The campaign in one persistent Port Halloran.
//
// The city is built once, at the start of a campaign. A chapter does not build a new map: it opens its district,
// brings its people and places in (once), and swaps the local goals and script. Everything the player owns, hires,
// drives or loses stays in the city from then on. See docs/byen.md.

import { CHAPTERS, type ChapterDef, type FamilySetup } from './data/chapters';
import { DISTRICTS, cityLayout, cityTag, districtOfChapter } from './data/city';
import { VEHICLES } from './data/vehicles';
import type { CampaignState, CityReport, Difficulty, FamId, Objective, ObjDef, ScriptAction, ScriptTrigger, Unit, VModel } from './types';
import { HOUR } from './constants';
import { BTYPES, RACKETS } from './data/buildings';
import type { Building } from './types';
import { BOUGHT_INCOME, DIFFICULTY, World, type WorldSave } from './sim/world';
import { BUYERS, HERON_PAY, freshDeal } from './sim/deal';
import { grantXp, type UnitInit } from './sim/units';
import { personalize, personalizeChapter, type CampaignSave } from './campaign';

export const PLAYER: FamId = 'P';
/** Survivors' experience for a finished chapter. */
export const SURVIVOR_XP = 40;

interface Names { heroFirst?: string; familyName?: string }

/** The first time each rival family shows up decides how it starts (money, men, temper). */
function firstSetup(fid: FamId): { setup: FamilySetup; chapter: ChapterDef } | null {
  for (const c of CHAPTERS) { const f = c.families.find((x) => x.id === fid); if (f) return { setup: f, chapter: c }; }
  return null;
}

/** A brand-new campaign: the whole city, Foundry Street open, the family at the bakery, the clock at 8:00 on day 1. */
/** `rules`: version of the chapter goals (2 for every new campaign; 1 = the original goals, for comparison in tests). */
export function newCity(seed: number, difficulty: Difficulty = 'normal', heroFirst = 'Nico', familyName = 'Corrado', rules = 2): World {
  const names = { heroFirst, familyName };
  const layout = JSON.parse(personalize(JSON.stringify(cityLayout()), names));
  const first = CHAPTERS[0];
  const fname = familyName.trim() || 'Corrado';
  const rivals = ['D', 'K'].map((id) => firstSetup(id)!).filter(Boolean);
  const families: FamilySetup[] = [
    { ...first.families.find((f) => f.id === 'P')!, name: `${fname} Family`, short: fname, money: 600 + DIFFICULTY[difficulty].cash },
    ...rivals.map((r) => r.setup),
  ];
  const crew: UnitInit[] = [
    { fam: 'P', name: `${heroFirst} ${familyName}`, role: 'The Son', spec: 'none', stats: { muscle: 3, aim: 3, charm: 4, stealth: 3 }, sp: 1, weapon: 'revolver', wage: 0, hero: true, rosterId: 'nico', stance: 'defensive' },
    { fam: 'P', name: 'Lou Brennan', role: 'Bruiser', spec: 'none', stats: { muscle: 5, aim: 3, charm: 1, stealth: 2 }, weapon: 'shotgun', wage: 14, rosterId: 'lou', stance: 'defensive' },
    { fam: 'P', name: 'Rosie Ricci', role: 'Talker', spec: 'none', stats: { muscle: 1, aim: 2, charm: 5, stealth: 3 }, weapon: 'revolver', wage: 10, rosterId: 'rosie', stance: 'defensive' },
  ];
  const w = new World({
    mode: 'campaign', chapter: 'city', layout, families, crew: { P: crew }, vehicles: [], npcs: [], objectives: [], script: [],
    startHour: first.startHour, seed, fog: false, bribeMult: 1, news: [], difficulty,
    // rivals not met yet wait off the board; only Foundry Street is open
    city: { open: 1 << districtOfChapter(first.id), dormant: rivals.filter((r) => r.chapter.id !== first.id).map((r) => r.setup.id) },
  });
  w.s.flags.difficulty = ['easy', 'normal', 'hard'].indexOf(difficulty);
  w.s.camp = {
    chapter: 0, phase: 'briefing', started: [], settled: [], heroFirst, familyName,
    base: snapshot(w), stats: { days: 0, kills: 0, lost: 0, earned: 0 }, lastReport: null, fame: false, advance: 0, advanced: [],
    rules,
  };
  return w;
}

function snapshot(w: World): CampaignState['base'] {
  const f = w.s.families[PLAYER];
  return {
    time: w.s.time, day: w.s.day, money: f.money, delivered: f.delivered, robbed: f.robbed,
    income: w.s.flags['income:' + PLAYER] ?? 0, nextId: w.s.nextId,
    kills: w.s.units.filter((u) => u.fam === PLAYER).reduce((a, u) => a + u.kills, 0),
  };
}

/** The chapter the campaign is on (personalised), or null at the end. */
export function currentChapter(w: World): ChapterDef | null {
  const c = w.s.camp;
  if (!c || c.chapter >= CHAPTERS.length) return null;
  return personalizeChapter(CHAPTERS[c.chapter], c);
}

/**
 * When a scripted time from a chapter happens in the running city.
 * The chapter was written to start at `startHour` on day 1; the city clock is wherever it is. The event keeps its
 * time of day (a night raid stays at night) and lands as close as it can to the same distance from the start,
 * never earlier than an hour from now (so a late chapter never fires its old day-1 events at once).
 */
export function scheduleAt(nowAbs: number, startHour: number, day: number, hour: number): { day: number; hour: number } {
  const delta = (day - 1) * 24 + hour - startHour;
  const target = nowAbs + delta;
  const earliest = nowAbs + Math.min(1, Math.max(0, delta));
  let best = -1;
  for (let k = -1; k <= 2; k++) {
    const T = (Math.floor(target / 24) + k) * 24 + hour;
    if (T < earliest - 1e-9) continue;
    if (best < 0 || Math.abs(T - target) < Math.abs(best - target)) best = T;
  }
  return { day: 1 + Math.floor(best / 24), hour: best - Math.floor(best / 24) * 24 };
}

function cityDef(def: ChapterDef, d: ObjDef, sched: (day: number, hour: number) => { day: number; hour: number }): ObjDef {
  const out = { ...d } as ObjDef & { tag?: string };
  // building tags get their district; people (Petey, Mick, Dot, Victor) keep their own tag, there is only one of each
  const person = out.k === 'kidnap' || out.k === 'interrogate' || out.k === 'kill' || out.k === 'free';
  if ('tag' in out && out.tag && !person) out.tag = cityTag(def.id, out.tag);
  if (out.k === 'control') (out as { district?: number }).district = districtOfChapter(def.id);
  if (out.k === 'defend') { const t = sched(out.untilDay, out.untilHour); out.untilDay = t.day; out.untilHour = t.hour; }
  return out;
}
function cityAction(def: ChapterDef, a: ScriptAction): ScriptAction {
  // a story about a building (a robbed vault) is about that building in the city too
  if (a.k === 'news' && a.topic?.startsWith('rob:')) return { ...a, topic: 'rob:' + cityTag(def.id, a.topic.slice(4)) };
  return 'tag' in a && a.tag ? { ...a, tag: cityTag(def.id, a.tag) } : a;
}

/**
 * Starts the current chapter in the city: opens its district, brings in its people and places once, and sets the
 * chapter's goals and script. Nothing the player owns is reset. Idempotent per chapter for the one-time parts.
 */
/** The chapter as this campaign plays it: new campaigns (rules 2) use the chapter's v2 goals, old ones the originals. */
export function chapterRules(w: World, def: ChapterDef): Pick<ChapterDef, 'briefing' | 'tip' | 'objectives' | 'script' | 'news'> {
  const v2 = (w.s.camp?.rules ?? 1) >= 2 ? def.v2 ?? {} : {};
  const out = { briefing: v2.briefing ?? def.briefing, tip: v2.tip ?? def.tip, objectives: v2.objectives ?? def.objectives, script: v2.script ?? def.script, news: def.news };
  // Mick left town instead of dying: chapter 5 opens on what is true
  if (def.id === 'c5' && w.s.camp?.deal?.mick === 'left') {
    out.briefing = ['Mick left on the night train. In the room he left behind: a Kessler banknote, folded twice. The Doyles were never more than hired muscle. Somebody paid them.', ...out.briefing.slice(1)];
    out.news = ['Doyle Gang "betrayed" as Mick Doyle skips town; vows revenge on Corrado upstart', ...def.news.slice(1)];
  }
  return out;
}

export function activateChapter(w: World): ChapterDef {
  const s = w.s, c = s.camp!;
  const def = currentChapter(w);
  if (!def) throw new Error('No chapter left to start.');
  const first = !c.started.includes(def.id);
  const di = districtOfChapter(def.id);
  s.open = (s.open ?? 0) | (1 << di);
  w.pf.setOpen(s.open);
  s.result = null;
  s.chapter = def.id;
  s.fog = def.num >= 2;
  s.flags.bribeMult = def.bribeMult; w.bribeMult = def.bribeMult;
  const D = DIFFICULTY[w.difficulty];

  if (first) {
    c.started.push(def.id);
    // the chapter's rivals come onto the board with the chapter's own strength (never weaker than they are now)
    for (const fs of def.families) {
      const f = s.families[fs.id];
      if (!f || f.human) continue;
      f.dormant = undefined;
      if (f.eliminated) continue;
      f.aggression = Math.min(0.95, fs.aggression * D.aiAggr);
      f.cap = Math.max(2, fs.cap + D.aiCap);
      f.statLo = fs.statLo; f.statHi = fs.statHi;
      f.money = Math.max(f.money, Math.round(fs.money * D.aiMoney));
      if (fs.edge) f.edge = true; else f.edge = !w.hqOf(f.id);
      // men left over from an earlier chapter go back to their bosses: a chapter starts with the strength it was made for
      const keep = Math.ceil(f.cap / 2);
      const left = s.units.filter((u) => u.fam === f.id && w.active(u) && !u.boss && !u.tag && !u.guard);
      for (const u of left.slice(keep)) w.removeUnit(u);
    }
    for (const n of def.npcs) {
      w.spawnNpc({ ...n, at: cityTag(def.id, n.at), route: n.route ? { ...n.route, tags: n.route.tags.map((t) => cityTag(def.id, t)), night: n.route.night ? cityTag(def.id, n.route.night) : undefined } : undefined });
    }
    // gifts arrive at the bakery
    const home = w.hqOf(PLAYER);
    for (const m of def.gift) if (home) w.addVehicle(PLAYER, m, w.pf.nearestWalkable(w.jitter(home.door, 1.4)));
    for (const t of chapterRules(w, def).news) w.news(t, true);
  }

  // the order on the bakery counter (campaign rules 2): set out once, when Canal Docks first opens
  if (first && (c.rules ?? 1) >= 2 && def.id === 'c3' && !c.deal) c.deal = freshDeal();

  // the chapter's goals and script (always fresh: a retry restores the checkpoint instead)
  const now = w.absHour();
  const sched = (day: number, hour: number) => scheduleAt(now, def.startHour, day, hour);
  const id = (o: string) => `${def.id}.${o}`;
  const rules = chapterRules(w, def);
  s.objectives = rules.objectives.map((o): Objective => ({
    id: id(o.id), text: o.text, ...(o.short ? { short: o.short } : {}), def: cityDef(def, o.def, sched), optional: !!o.optional, after: o.after ? id(o.after) : '', done: false, failed: false, progress: '',
  }));
  s.script = rules.script.map((t): ScriptTrigger => ({
    ...(t.at ? { at: sched(t.at.day, t.at.hour) } : {}), ...(t.on ? { on: id(t.on) } : {}), ...(t.if ? { if: t.if } : {}), do: t.do.map((a) => cityAction(def, a)), fired: false,
  }));
  c.base = snapshot(w);
  c.endNews = []; c.endSkipped = [];
  s.flags.startMoney = c.base.money;
  c.phase = 'mission';
  return def;
}

/** Money per day the family's open businesses bring in at the moment (the same rule as the hourly books). */
/**
 * The family's books for one day, as they stand now (an estimate from what is owned and who is on the payroll,
 * not money already paid). The top bar, Businesses and the chapter report all show these same numbers.
 * Places counts every earning property the family holds, the headquarters included.
 */
export interface DailyBooks { places: number; gross: number; wages: number; net: number }
export function dailyBooks(
  st: { buildings: Building[]; units: Pick<Unit, 'fam' | 'loc' | 'wage'>[]; open?: number },
  fam: FamId = PLAYER,
): DailyBooks {
  const open = st.open ?? -1;
  let places = 0, gross = 0, wages = 0;
  for (const b of st.buildings) {
    if (b.owner !== fam) continue;
    if (b.manager) wages += b.manager.wage;
    if (b.burned || (open !== -1 && b.district !== undefined && b.district >= 0 && !((open >> b.district) & 1))) continue;
    const inc = buildingPerDay(b);
    if (inc > 0) places++;
    gross += inc;
  }
  for (const u of st.units) if (u.fam === fam && (u.loc === 'street' || u.loc === 'inside' || u.loc === 'car')) wages += u.wage;
  gross = Math.round(gross); wages = Math.round(wages);
  return { places, gross, wages, net: gross - wages };
}
/** What one property brings in a day: its trade (more with a manager) and a running racket. */
export function buildingPerDay(b: Building): number {
  if (!b.owner || b.burned) return 0;
  const def = BTYPES[b.type];
  const trade = def.income * (b.size === 6 ? 1.6 : 1) * (b.manager ? 1 + b.manager.skill * 0.08 : 1);
  return (trade + (b.racket && b.manager && b.shut <= 0 ? RACKETS[b.racket].income : 0)) * (b.how === 'buy' ? BOUGHT_INCOME : 1);
}
export function perDay(w: World, fam: FamId = PLAYER): number {
  return dailyBooks({ buildings: w.s.buildings, units: w.s.units, open: w.s.open }, fam).gross;
}
/** One building's takings per day (before wages and managers). */
export function businessPerDay(w: World, id: number): number {
  const b = w.s.buildings[id];
  const def = BTYPES[b.type];
  if (!b.owner || b.burned) return 0;
  const fam = w.s.families[b.owner];
  const mgr = b.manager ? 1 + b.manager.skill * 0.08 : fam?.human ? 1 : 1.15;
  return Math.round((def.income * (b.size === 6 ? 1.6 : 1)) * mgr * (b.how === 'buy' ? BOUGHT_INCOME : 1));
}

/**
 * Pays out a won chapter: the reward (less any advance), survivors' experience, the report. Happens once per
 * chapter; calling it again returns the same report. Leaves the city paused in the report phase.
 */
export function settleChapter(w: World): CityReport {
  const s = w.s, c = s.camp!;
  // only a won chapter that is still running pays out; anything else is a repeat (a reopened report, a double tap)
  if (c.phase !== 'mission' || !s.result || s.result.winner !== PLAYER) {
    if (c.lastReport) return c.lastReport;
    throw new Error('No won chapter to settle.');
  }
  const def = CHAPTERS[c.chapter];
  if (c.settled.includes(def.id) && c.lastReport) return c.lastReport;
  const fam = s.families[PLAYER];
  const base = c.base;
  const before = fam.money;
  const repaid = Math.min(c.advance, def.reward);
  c.advance -= repaid;
  fam.money += def.reward - repaid;
  const report: CityReport = {
    chapter: def.id, won: true, text: s.result?.text ?? '', earned: Math.round(before - base.money), reward: def.reward, repaid,
    dead: [], levelUps: [], xp: [], hired: [], money: 0, businesses: 0, perDay: 0, crew: 0, cars: 0, day: s.day, hour: s.hour,
    headlines: [...(c.endNews ?? [])], skipped: [...(c.endSkipped ?? [])],
  };
  const notes = dealNotes(w, def.id);
  if (notes.length) report.notes = notes;
  c.endNews = []; c.endSkipped = [];
  for (const u of s.units) {
    if (u.fam !== PLAYER || u.cop) continue;
    if (u.loc === 'dead') {
      if (u.lastHurt >= base.time && u.id < base.nextId) report.dead.push(u.name);
      continue;
    }
    if (u.id >= base.nextId && u.rosterId) report.hired.push(u.name);
    if (!u.rosterId) continue;
    const lv = u.level;
    const gain = u.xpGain;
    grantXp(u, SURVIVOR_XP);
    report.xp.push({ name: u.name, xp: gain + SURVIVOR_XP });
    u.xpGain = 0;
    if (u.level > lv) report.levelUps.push({ name: u.name, level: u.level });
  }
  // a night's rest between chapters: the wounded who are free heal up
  for (const u of s.units) if (u.fam === PLAYER && (u.loc === 'street' || u.loc === 'inside' || u.loc === 'car')) u.hp = u.maxHp;
  const crew = s.units.filter((u) => u.fam === PLAYER && u.loc !== 'dead' && !u.cop);
  report.money = Math.round(fam.money);
  const books = dailyBooks({ buildings: s.buildings, units: s.units, open: s.open });
  report.businesses = books.places;
  report.perDay = books.gross;
  report.wages = books.wages;
  report.net = books.net;
  report.crew = crew.length;
  report.cars = s.vehicles.filter((v) => !v.dead && v.fam === PLAYER).length;
  const st = c.stats;
  // the city has one clock: days played is simply the day it is now (a chapter settled on the same day adds none)
  st.days = campaignDays(w);
  st.kills += Math.max(0, s.units.filter((u) => u.fam === PLAYER).reduce((a, u) => a + u.kills, 0) - base.kills);
  st.lost += report.dead.length;
  st.earned += Math.max(0, report.earned + def.reward - repaid);
  c.settled.push(def.id);
  c.lastReport = report;
  c.chapter++;
  c.phase = c.chapter >= CHAPTERS.length ? 'ended' : 'report';
  return report;
}

/** The order's line in the chapter report (campaign rules 2): the receipt in chapter 3, Mick's fate in chapter 4. */
function dealNotes(w: World, chapter: string): string[] {
  const d = w.s.camp?.deal;
  if (!d || (w.s.camp?.rules ?? 1) < 2) return [];
  const hh = (h: number) => `${String(h).padStart(2, '0')}:00`;
  if (chapter === 'c3' && d.receipt) {
    const r = d.receipt;
    return [r.customer === 'heron'
      ? `Receipt: 4 crates for the ${BUYERS.heron.name}, day ${r.day} ${hh(r.hour)}. Paid $${HERON_PAY} on delivery.`
      : `Receipt: 4 crates for the ${BUYERS.dock.name}, day ${r.day} ${hh(r.hour)}. Their doorman will talk on Larkin Avenue.`];
  }
  if (chapter === 'c4' && d.mick) return [d.mick === 'left' ? `Mick Doyle left town. Witnesses: ${Math.min(2, d.sources.length)}.` : 'Mick Doyle is dead.'];
  return [];
}

/** Report → safehouse → briefing: the clock stays stopped. */
export function toSafehouse(w: World) { const c = w.s.camp!; if (c.phase === 'report') c.phase = 'safehouse'; }
export function toBriefing(w: World) { const c = w.s.camp!; if (c.phase === 'safehouse' || c.phase === 'report') c.phase = 'briefing'; }

/** What Uncle Tommaso would lend now (see World.advanceOffer). */
/** Days the campaign has lasted, by the city's own clock (plus days from an old save it was moved in from). */
export function campaignDays(w: World): number { return (w.s.camp?.dayOffset ?? 0) + w.s.day; }

export function canAdvance(w: World): number { return w.advanceOffer(); }
export function takeAdvance(w: World): number {
  const amt = w.advanceOffer();
  return amt && !w.command(PLAYER, { c: 'advance' }) ? amt : 0;
}

/** The family's people in the city: alive (on the street, inside, in a car, in jail or held), hero first. */
export function cityCrew(w: World): Unit[] {
  return w.s.units.filter((u) => u.fam === PLAYER && !u.cop && u.loc !== 'dead').sort((a, b) => (b.hero ? 1 : 0) - (a.hero ? 1 : 0));
}

/** Where a car is, in words ("parked on Canal St"). */
export function carWhere(w: World, v: { x: number; y: number; seats: number[] }): string {
  const street = w.nearestStreet(v);
  const d = w.districtAt(v);
  return `${v.seats.length ? 'driving on' : 'parked on'} ${street}${d >= 0 ? ` · ${DISTRICTS[d].name}` : ''}`;
}

// ---------- saving ----------

export const CITY_SAVE_VERSION = 2;
export interface CitySave {
  v: 2;
  when: string;
  world: WorldSave;
  /** camera: the centre in world tiles and the zoom, so a loaded game opens where it was left */
  cam?: { x: number; y: number; zoom: number };
  /** The player's own arrangements for this campaign (groups, the map layer, a paused plan), owned by the client. */
  ui?: unknown;
}

/** Rebuilds the city map and puts a saved state into it (lookups, paths and AI memory are rebuilt here). */
export function loadCity(save: CitySave): World {
  const camp = save.world.s.camp;
  if (!camp) throw new Error('Not a city save.');
  const layout = JSON.parse(personalize(JSON.stringify(cityLayout()), camp));
  const w = new World({
    mode: 'campaign', chapter: 'city', layout, families: [], crew: {}, vehicles: [], npcs: [], objectives: [], script: [],
    startHour: save.world.s.clock0 ?? 8, seed: 1, fog: false, bribeMult: 1, news: [], difficulty: save.world.difficulty, city: { open: 1, dormant: [] },
  });
  const lots = w.s.buildings.length;
  w.restore(save.world);
  if (w.s.buildings.length !== lots) throw new Error('The save is for a different city map.');
  validateCity(w);
  return w;
}

/** Sanity checks on a loaded city: throws on data that would break the game (the caller keeps the old save). */
export function validateCity(w: World) {
  const s = w.s;
  if (!s.camp || !Array.isArray(s.units) || !Array.isArray(s.buildings)) throw new Error('The save is incomplete.');
  if (!s.families[PLAYER]) throw new Error('The family is missing from the save.');
  for (const u of s.units) if (u.loc === 'inside' && !s.buildings[u.bld]) throw new Error('A person is inside a building that does not exist.');
}

export function citySave(w: World, cam?: CitySave['cam'], ui?: unknown): CitySave {
  const hh = Math.floor(w.s.hour), mm = Math.floor((w.s.hour - hh) * 4) * 15;
  return { v: 2, when: `day ${w.s.day}, ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`, world: w.save(), cam, ...(ui !== undefined ? { ui } : {}) };
}

/**
 * Brings a campaign from the old one-map-per-chapter save into the city. What the old save knows is kept (names,
 * difficulty, cash, people with their levels and guns, car models, finished chapters). What it does not know is
 * not invented: earlier districts open with their buildings as the chapters left them at the start.
 */
export function migrateV1(old: CampaignSave, seed = old.seed): { world: World; notes: string[] } {
  const w = newCity(seed, old.difficulty ?? 'normal', old.heroFirst ?? 'Nico', old.familyName ?? 'Corrado');
  const s = w.s, c = s.camp!;
  const notes: string[] = [];
  const fam = s.families[PLAYER];
  fam.money = Math.max(0, Math.round(old.cash));
  // people: replace the starting three with the saved roster
  const home = w.hqOf(PLAYER)!;
  for (const u of s.units) if (u.fam === PLAYER) u.loc = 'dead';
  s.units = s.units.filter((u) => u.fam !== PLAYER);
  for (const r of old.roster) {
    const u = w.addUnit({ fam: PLAYER, name: r.name, role: r.role, spec: r.spec, stats: { ...r.stats }, level: r.level, xp: r.xp, sp: r.sp, weapon: r.weapon, wage: r.wage, hero: r.hero, rosterId: r.id, stance: 'defensive' }, w.jitter(home.door));
    u.kills = r.kills;
  }
  for (const m of old.cars) w.addVehicle(PLAYER, m as VModel, w.pf.nearestWalkable(w.jitter(home.door, 1.4)));
  // chapters already played: their districts open, their people in place, their stories done
  const done = CHAPTERS.filter((ch) => old.completed.includes(ch.id));
  for (const ch of done) {
    c.chapter = CHAPTERS.indexOf(ch);
    activateChapter(w);
    for (const o of s.objectives) o.done = true;
    for (const t of s.script) t.fired = true;
    c.settled.push(ch.id);
  }
  c.chapter = Math.min(old.chapter, CHAPTERS.length);
  c.phase = c.chapter >= CHAPTERS.length ? 'ended' : old.completed.length ? 'safehouse' : 'briefing';
  s.objectives = []; s.script = [];
  c.stats = { ...(old.stats ?? { days: 0, kills: 0, lost: 0, earned: 0 }) };
  c.dayOffset = c.stats.days ? c.stats.days - s.day : 0;
  c.base = snapshot(w);
  if (done.length) notes.push(`${done.length === 1 ? 'Chapter' : 'Chapters'} ${done.map((d) => d.num).join(', ')} ${done.length === 1 ? 'is' : 'are'} marked as done and ${done.length === 1 ? 'its district is' : 'their districts are'} open. The old save did not record who owns which building there, so those buildings start as the chapters described them.`);
  notes.push('A chapter that was in progress in the old save starts again from its beginning.');
  void HOUR; void VEHICLES;
  return { world: w, notes };
}
