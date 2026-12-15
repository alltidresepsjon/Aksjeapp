// One Port Halloran: the seven chapter districts sewn together into a single city map.
//
// Every chapter keeps its own blocks, buildings and street names. They are laid out on one block grid
// (the sea along the south coast, the harbour in the south-west), with filler blocks where a district's
// own map is smaller than the room it has in the city. A district is locked until its chapter starts.
//
//            col 0–4          col 5–9          col 10–14
//   row 0–3  Kessler Heights  Bank District  ………………………
//   row 4–6  Larkin Avenue    Mercer Street    Orchard Street
//   row 7–10 Canal Docks ……………… Foundry St (8–11)  Orchard (12–14)
//
// Durable ids: every tag in a district is prefixed with the district id ("mercer.garage"), so the same
// place keeps the same name in every later chapter and a tag in one chapter never matches another district.

import type { Layout } from '../map/mapgen';
import { lotSpec, parseLot } from '../map/mapgen';
import { Rng } from '../rng';
import { CHAPTERS, type ChapterDef } from './chapters';

export interface DistrictDef {
  id: string;
  name: string;
  /** The chapter that opens it. */
  chapter: string;
  /** Short line on the locked district ("Opens in Chapter 3"). */
  blurb: string;
}

export const DISTRICTS: DistrictDef[] = [
  { id: 'foundry', name: 'Foundry Street', chapter: 'c1', blurb: 'The bakery and the shops your father knew.' },
  { id: 'mercer', name: 'Mercer Street', chapter: 'c2', blurb: 'The barber, the garage and the Doyle collectors.' },
  { id: 'docks', name: 'Canal Docks', chapter: 'c3', blurb: 'Warehouses, piers and the liquor boats.' },
  { id: 'larkin', name: 'Larkin Avenue', chapter: 'c4', blurb: 'Night clubs and the Blue Heron.' },
  { id: 'orchard', name: 'Orchard Street', chapter: 'c5', blurb: 'Doyle Hall and the old Doyle streets.' },
  { id: 'bank', name: 'Bank District', chapter: 'c6', blurb: 'The bank, the courthouse and the jail.' },
  { id: 'heights', name: 'Kessler Heights', chapter: 'c7', blurb: 'Kessler Manor, on the hill.' },
];

export const CITY_COLS = 15;
export const CITY_ROWS = 11;

/** Where each chapter's own block grid sits in the city (top-left block). */
const ORIGIN: Record<string, { r: number; c: number }> = {
  c7: { r: 0, c: 0 }, c6: { r: 1, c: 5 }, c4: { r: 4, c: 0 }, c2: { r: 4, c: 5 }, c5: { r: 4, c: 10 }, c3: { r: 7, c: 0 }, c1: { r: 7, c: 8 },
};

/** Which district every block of the city belongs to. */
function regionOf(r: number, c: number): number {
  const d = (id: string) => DISTRICTS.findIndex((x) => x.id === id);
  if (r <= 3) return c <= 4 ? d('heights') : d('bank');
  if (r <= 6) return c <= 4 ? d('larkin') : c <= 9 ? d('mercer') : d('orchard');
  if (c <= 7) return d('docks');
  if (c <= 11) return d('foundry');
  return d('orchard');
}

/** Building mix for the blocks a district gets beyond its own chapter map. */
const FILL: Record<string, { shops: string[]; big: string[]; park: number }> = {
  foundry: { shops: ['grocer', 'barber', 'tailor', 'diner', 'laundry', 'pawn', 'bakery'], big: ['church'], park: 0.12 },
  mercer: { shops: ['barber', 'diner', 'grocer', 'tailor', 'laundry'], big: ['garage'], park: 0.1 },
  docks: { shops: ['warehouse', 'diner', 'laundry', 'garage'], big: ['warehouse'], park: 0.04 },
  larkin: { shops: ['club', 'diner', 'tailor', 'hotel', 'barber'], big: ['hotel', 'club'], park: 0.1 },
  orchard: { shops: ['grocer', 'pawn', 'laundry', 'diner', 'warehouse', 'tailor'], big: ['warehouse'], park: 0.12 },
  bank: { shops: ['tailor', 'diner', 'hotel', 'club', 'barber', 'laundry'], big: ['hotel', 'plaza'], park: 0.1 },
  heights: { shops: ['tailor', 'hotel', 'club', 'diner'], big: ['hotel'], park: 0.2 },
};

/** Tag as written in a chapter → the city's durable id. "hq" is always the family home on Foundry Street. */
export function cityTag(chapterId: string, tag: string): string {
  if (!tag) return tag;
  if (tag === 'hq') return 'foundry.hq';
  if (tag.includes('.')) return tag;
  const d = districtOfChapter(chapterId);
  return d >= 0 ? `${DISTRICTS[d].id}.${tag}` : tag;
}

export function districtOfChapter(chapterId: string): number {
  return DISTRICTS.findIndex((d) => d.chapter === chapterId);
}
export function districtById(id: string): number { return DISTRICTS.findIndex((d) => d.id === id); }

/** The tags a chapter's objectives, script and people refer to (to turn prefix matches into explicit groups). */
function usedTags(def: ChapterDef): string[] {
  const out = new Set<string>();
  for (const o of def.objectives) { const t = (o.def as { tag?: string }).tag; if (t) out.add(t); }
  for (const t of def.script) for (const a of t.do) if ('tag' in a && a.tag) out.add(a.tag);
  for (const n of def.npcs) { out.add(n.at); for (const t of n.route?.tags ?? []) out.add(t); if (n.route?.night) out.add(n.route.night); }
  return [...out];
}

/** Rewrites one chapter lot for the city: durable tags, explicit groups, and no second family headquarters. */
function cityLot(def: ChapterDef, spec: string, groups: Map<string, string[]>): string {
  const p = parseLot(spec);
  if (p.type === 'park' || p.type === 'plaza' || p.type === 'water') return spec;
  // the family keeps one home (the bakery): later chapters' Corrado House/Warehouse/Offices are ordinary houses
  if (p.type === 'hq' && p.owner === 'P' && def.id !== 'c1') return '-';
  const own = p.tag;
  p.groups = [...p.groups, ...(groups.get(own) ?? [])].map((g) => cityTag(def.id, g));
  p.tag = cityTag(def.id, own);
  return lotSpec(p);
}

let cached: Layout | null = null;

/** The whole city as one layout. Deterministic: the same city in every campaign. */
export function cityLayout(): Layout {
  if (cached) return cached;
  const rng = new Rng(1928);
  const blocks: string[][] = [];
  const district: number[][] = [];
  for (let r = 0; r < CITY_ROWS; r++) { blocks.push(new Array(CITY_COLS).fill('')); district.push(new Array(CITY_COLS).fill(-1)); }

  // the chapter maps
  for (const def of CHAPTERS) {
    const o = ORIGIN[def.id];
    const di = districtOfChapter(def.id);
    // a tag used by the chapter that is not any lot's own tag but starts several (doyle → doyle1, doyle2) becomes a group
    const own = new Set<string>();
    for (const row of def.layout.blocks) for (const b of row) for (const l of b.replace(/^[fq]:/, '').split(',')) { try { own.add(parseLot(l).tag); } catch { /* park/water */ } }
    const groups = new Map<string, string[]>();
    for (const t of usedTags(def)) {
      if (t === 'hq' || own.has(t)) continue;
      for (const o2 of own) if (o2 && o2.startsWith(t)) groups.set(o2, [...(groups.get(o2) ?? []), t]);
    }
    def.layout.blocks.forEach((row, br) => row.forEach((b, bc) => {
      const spec = b.trim();
      let out = spec;
      if (spec.startsWith('f:')) out = 'f:' + cityLot(def, spec.slice(2), groups);
      else if (spec.startsWith('q:')) out = 'q:' + spec.slice(2).split(',').map((l) => cityLot(def, l, groups)).join(',');
      blocks[o.r + br][o.c + bc] = out;
      district[o.r + br][o.c + bc] = di;
    }));
  }

  // the rest of each district's room: the harbour to the south-west, filler blocks everywhere else
  for (let r = 0; r < CITY_ROWS; r++) for (let c = 0; c < CITY_COLS; c++) {
    if (blocks[r][c]) continue;
    const di = regionOf(r, c);
    district[r][c] = di;
    const id = DISTRICTS[di].id;
    if (id === 'docks' && r >= 9) { blocks[r][c] = r === 9 && c === 6 ? 'q:pier#docks.pier4!Pier 4,water,water,water' : 'water'; continue; }
    const f = FILL[id];
    if (rng.chance(f.park)) { blocks[r][c] = 'park'; continue; }
    if (rng.chance(0.1)) { const b = rng.pick(f.big); blocks[r][c] = b === 'plaza' ? 'plaza' : 'f:' + b; continue; }
    const q = [0, 1, 2, 3].map(() => (rng.chance(0.45) ? '-' : rng.pick(f.shops)));
    blocks[r][c] = 'q:' + q.join(',');
  }

  // street names: every district keeps its own, counted from where its chapter map sits
  const names = { h: [] as string[][], v: [] as string[][] };
  const pick = (list: string[], i: number) => list[((i % list.length) + list.length) % list.length];
  const chapOf = (di: number) => CHAPTERS.find((c) => c.id === DISTRICTS[di].chapter)!;
  for (let line = 0; line <= CITY_ROWS; line++) {
    names.h.push([]);
    for (let c = 0; c < CITY_COLS; c++) {
      const r = Math.min(line, CITY_ROWS - 1);
      const di = district[r][c];
      const ch = chapOf(di);
      names.h[line].push(pick(ch.layout.streetsH, line - ORIGIN[ch.id].r));
    }
  }
  for (let line = 0; line <= CITY_COLS; line++) {
    names.v.push([]);
    for (let r = 0; r < CITY_ROWS; r++) {
      const c = Math.min(line, CITY_COLS - 1);
      const di = district[r][c];
      const ch = chapOf(di);
      names.v[line].push(pick(ch.layout.streetsV, line - ORIGIN[ch.id].c));
    }
  }

  cached = {
    blocks, district, districts: DISTRICTS.map((d) => d.name), names, seed: 1928,
    streetsH: CHAPTERS[0].layout.streetsH, streetsV: CHAPTERS[0].layout.streetsV,
  };
  return cached;
}
