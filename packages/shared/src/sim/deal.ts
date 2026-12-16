// One decision that lasts from Canal Docks to Larkin Avenue (campaign rules 2).
//
// Chapter 3: two order slips lie on the bakery counter. The family picks a buyer (the Dock Club, who will put up a
// witness, or the Blue Heron, who pays $180) and the speakeasy the buyer collects from. The first CONTRACT_CRATES
// crates unloaded there go to the buyer, not into the bar's stock. When the last one is in, one receipt is written.
// Then a bar has to sell SERVICE_HOURS hours in a row at the full rate.
// Chapter 4: Mick can be killed as before, or, with two witnesses to where Sal's receipt came from, let go.
// Everything lives in CampaignState.deal, so it is saved, loaded and restored with the chapter checkpoint.

import { CHAPTERS } from '../data/chapters';
import type { Building, Buyer, DealState, Unit, Vehicle } from '../types';
import type { World } from './world';

export const CONTRACT_CRATES = 4;
export const HERON_PAY = 180;
export const SERVICE_HOURS = 4;
/** The sales hours of a bar (the same hours the books are kept at). */
export const SALE_HOURS = [20, 21, 22, 23, 0, 1, 2, 3];
export const BUYERS: Record<Buyer, { name: string; offer: string; slip: string }> = {
  dock: {
    name: 'Dock Club',
    offer: 'A witness on Larkin Avenue',
    slip: 'DOCK CLUB, Quay Rd. Four crates, the usual. Our doorman saw where your father\'s receipts were written, and he will say so. Signed S. Corrado, 2 March.',
  },
  heron: {
    name: 'Blue Heron',
    offer: '$180 on delivery',
    slip: 'THE BLUE HERON, Larkin Ave. Four crates, the usual. $180 cash on delivery, no questions. Signed S. Corrado, 21 March.',
  },
};
/** What Rosie says over the two slips. */
export const ROSIE_ON_SLIPS = 'Same number. Same signature. Dad was left-handed, Nico. Look at the ink.';
/** The two people in chapter 4 who saw where the receipt was written (building tags in the city). */
export const WITNESSES: { id: string; tag: string; who: string; said: string }[] = [
  { id: 'ezio', tag: 'mercer.ezio', who: 'Ezio the barber', said: 'Ezio wipes his razor. "That receipt was written in the back room of the Blue Heron. Mick\'s table. I shaved him that morning."' },
  { id: 'watch', tag: 'larkin.watch', who: 'the night porter at the Larkin Hotel', said: 'The night porter looks both ways. "Mick paid for that ink. Room 4, the night after your father died. I carried up the bottle."' },
];

const PLAYER = 'P';

export function dealRules(w: World): boolean { return (w.s.camp?.rules ?? 1) >= 2; }
export function deal(w: World): DealState | undefined { return dealRules(w) ? w.s.camp?.deal : undefined; }
export function freshDeal(): DealState { return { v: 1, credited: 0, service: {}, served: 0, sources: [] }; }
function chapterId(w: World): string { return CHAPTERS[w.s.camp?.chapter ?? -1]?.id ?? ''; }
function inMission(w: World, id: string): boolean { return !!w.s.camp && w.s.camp.phase === 'mission' && chapterId(w) === id && !w.s.result; }

/** The family's working speakeasies: a racket with a manager, not burned or shut, in an open district. */
export function workingBars(w: World): Building[] {
  return w.s.buildings.filter((b) => b.owner === PLAYER && b.racket === 'speakeasy' && !!b.manager && !b.burned && b.shut <= 0 && w.isOpenB(b));
}
export function pickupOk(w: World, id: number | undefined): boolean {
  return id !== undefined && workingBars(w).some((b) => b.id === id);
}

/** Choose (or change) the buyer and the pick-up bar. Returns an error, or null. */
export function setDeal(w: World, customer?: Buyer, pickup?: number): string | null {
  const d = deal(w);
  if (!d || !inMission(w, 'c3')) return 'There is no order on the counter now.';
  if (customer && customer !== d.customer && d.locked) return `The crates already went to the ${BUYERS[d.customer!].name}. The deal stands.`;
  if (pickup !== undefined) {
    if (!pickupOk(w, pickup)) return 'The buyer collects from one of your speakeasies with a manager.';
    // the pick-up bar is set before the first crate; after that only if the old one is lost
    if (d.locked && d.pickup !== undefined && d.pickup !== pickup && pickupOk(w, d.pickup)) return 'The buyer already collects there.';
  }
  if (d.credited >= CONTRACT_CRATES) return 'The order is filled.';
  if (customer) d.customer = customer;
  if (pickup !== undefined) d.pickup = pickup;
  // one bar to choose from: it is chosen for the player
  if (d.pickup === undefined || !pickupOk(w, d.pickup)) { const bars = workingBars(w); if (bars.length === 1) d.pickup = bars[0].id; }
  return null;
}

/**
 * Crates unloaded at a speakeasy (by hand or by a supply route, the same code path): the buyer's share comes off first
 * at the pick-up bar, the rest goes into the bar's stock. Returns the crates that go into stock.
 */
export function creditUnload(w: World, v: Vehicle, b: Building, n: number): number {
  const d = deal(w);
  if (!d || n <= 0 || v.fam !== PLAYER || !inMission(w, 'c3')) return n;
  if (!d.customer || d.pickup !== b.id || !pickupOk(w, b.id) || d.credited >= CONTRACT_CRATES) return n;
  const take = Math.min(CONTRACT_CRATES - d.credited, n);
  d.credited += take;
  d.locked = true;
  const name = BUYERS[d.customer].name;
  if (d.credited >= CONTRACT_CRATES && !d.receipt) {
    d.receipt = { customer: d.customer, day: w.s.day, hour: Math.floor(w.s.hour), abs: Math.floor(w.absHour()) };
    const f = w.s.families[PLAYER];
    if (d.customer === 'heron' && !d.paid) {
      d.paid = true;
      f.money += HERON_PAY;
      w.book(PLAYER, 'income', HERON_PAY, 'Blue Heron order');
      w.toast(PLAYER, `The ${name} collects the last crates and pays $${HERON_PAY} on the nail. Receipt written.`, b.door, true);
    } else {
      if (!d.sources.includes('dock')) d.sources.push('dock');
      w.toast(PLAYER, `The ${name} collects the last crates. Their doorman will talk on Larkin Avenue. Receipt written.`, b.door, true);
    }
  } else w.toast(PLAYER, `${take} crate${take === 1 ? '' : 's'} set aside for the ${name} (${d.credited}/${CONTRACT_CRATES}).`, b.door);
  return n - take;
}

/** One sales hour at a bar: `full` = sold at the full rate (crates in stock before the hour's crate was taken). */
export function serviceHour(w: World, b: Building, abs: number, full: boolean) {
  const d = deal(w);
  if (!d || !d.receipt || b.owner !== PLAYER || !inMission(w, 'c3') || abs <= d.receipt.abs) return;
  const k = String(b.id);
  const st = d.service[k] ?? { n: 0, last: -99 };
  if (!full) st.n = 0;
  // an hour without a sale (closed, shut, no manager, the bars' day over) breaks the run; midnight does not
  else st.n = st.last === abs - 1 ? st.n + 1 : 1;
  st.last = abs;
  d.service[k] = st;
  if (st.n > d.served) {
    d.served = Math.min(SERVICE_HOURS, st.n);
    if (st.n < SERVICE_HOURS) w.toast(PLAYER, `Full service at ${b.name}: ${st.n}/${SERVICE_HOURS}.`, b.door);
  }
}

/** The best running streak now and the next sales hour, for the goal panel. */
export function serviceStatus(w: World): { n: number; bar: Building | null; next: number } {
  const d = deal(w);
  const abs = Math.floor(w.absHour());
  let n = 0, bar: Building | null = null;
  if (d) for (const [k, st] of Object.entries(d.service)) {
    // a run is still alive if its last full hour was this hour or the one before
    if (st.last >= abs - 1 && st.n > n) { n = st.n; bar = w.s.buildings[+k] ?? null; }
  }
  const h = Math.floor(w.s.hour);
  const next = SALE_HOURS.includes((h + 1) % 24) ? (h + 1) % 24 : 20;
  return { n: Math.max(n, 0), bar, next };
}

/** Chapter 4: a witness asked about the receipt. Repeat visits add nothing. */
export function askWitness(w: World, u: Unit, b: Building): string | null {
  const d = deal(w);
  const wit = WITNESSES.find((x) => b.tag === x.tag);
  if (!d || !wit || !inMission(w, 'c4')) return 'Nobody here knows anything about a receipt.';
  if (d.mick) return 'Mick is gone. Nobody needs to talk now.';
  if (d.sources.includes(wit.id)) { w.toast(PLAYER, `${wit.who[0].toUpperCase() + wit.who.slice(1)} has said all there is to say.`, b.door); return null; }
  d.sources.push(wit.id);
  const n = Math.min(2, d.sources.length);
  w.toast(PLAYER, `${wit.said} Witnesses ${n}/2.`, b.door, true);
  if (n >= 2) w.toast(PLAYER, 'Two witnesses. Mick has nothing left in this town: you can let him leave (Goals).', undefined, true);
  void u;
  return null;
}
export function canAsk(w: World, b: Building): string | null {
  const d = deal(w);
  if (!d || !inMission(w, 'c4') || !WITNESSES.some((x) => x.tag === b.tag)) return 'Nobody here knows anything about a receipt.';
  if (d.mick) return 'Mick is gone. Nobody needs to talk now.';
  return null;
}
export function witnesses(w: World): number { return Math.min(2, deal(w)?.sources.length ?? 0); }

/** Chapter 4: with two witnesses Mick can be let go instead. No death is recorded, no experience, no obituary. */
export function canLetMickGo(w: World): string | null {
  const d = deal(w);
  if (!d || !inMission(w, 'c4')) return 'Not now.';
  if (d.mick === 'killed' || w.s.flags['killed:mick']) return 'Mick is already dead.';
  if (d.mick === 'left') return 'Mick has already gone.';
  if (witnesses(w) < 2) return 'You need two witnesses to the receipt first.';
  return null;
}
export function letMickGo(w: World): string | null {
  const err = canLetMickGo(w);
  if (err) return err;
  const d = deal(w)!;
  const mick = w.s.units.find((u) => u.tag === 'mick' && u.loc !== 'dead');
  if (mick) w.depart(mick);
  d.mick = 'left';
  w.s.flags['left:mick'] = 1;
  w.toast(PLAYER, 'Mick Doyle packs one bag and takes the night train. He will not be back.', undefined, true);
  return null;
}
/** What became of Mick (for the chapter 4 report and chapter 5 briefing). */
export function mickFate(w: World): 'killed' | 'left' | undefined { return w.s.camp?.deal?.mick; }
