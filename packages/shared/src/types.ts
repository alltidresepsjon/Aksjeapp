// Core data types for the Bathtub Gin simulation.
// Everything in WorldState is plain JSON so it can be saved and sent over the network.

export interface Pt { x: number; y: number }

export type FamId = string;
export const POLICE: FamId = 'police';

export type Stance = 'passive' | 'defensive' | 'aggressive';
export type Spec = 'none' | 'safecracker' | 'arsonist' | 'hitman' | 'cardsharp' | 'fixer';
export type WeaponId = 'fists' | 'revolver' | 'dual' | 'shotgun' | 'tommy' | 'rifle';
export type StatKey = 'muscle' | 'aim' | 'charm' | 'stealth';
export type Stats = Record<StatKey, number>;
export type VModel = 'roadster' | 'sedan' | 'truck' | 'armored';
export type Racket = 'speakeasy' | 'still' | 'gambling';

export type BType =
  | 'hq' | 'bakery' | 'barber' | 'laundry' | 'pawn' | 'diner' | 'tailor' | 'grocer'
  | 'garage' | 'warehouse' | 'club' | 'casino' | 'hotel' | 'bank' | 'precinct'
  | 'cityhall' | 'courthouse' | 'church' | 'pier' | 'tenement' | 'park' | 'water' | 'plaza'
  | 'amusement' | 'landing';

/** Things a unit can do at a building's door. */
export type Act =
  | 'enter' | 'extort' | 'takeover' | 'buy' | 'crack' | 'torch' | 'cards'
  | 'bribe' | 'spring' | 'load' | 'unload' | 'arm' | 'donate'
  /** chapter 4 (campaign rules 2): ask a witness where Sal's receipt was written */
  | 'ask';

export type UnitLoc = 'street' | 'inside' | 'car' | 'jail' | 'dead' | 'held';

export type Order =
  | { k: 'idle' }
  | { k: 'move'; x: number; y: number }
  | { k: 'attack'; id: number }
  | { k: 'kidnap'; id: number }
  | { k: 'goto'; b: number; act: Act; arg?: string }
  | { k: 'board'; v: number }
  | { k: 'retreat'; b: number }
  | { k: 'follow'; id: number }
  /** Walk a loop between points, fighting what comes along. */
  | { k: 'patrol'; pts: Pt[]; i: number }
  /** Shadow someone at a distance without being noticed. */
  | { k: 'tail'; id: number; seen: number }
  /** Hold a spot and fight anyone who comes close. */
  | { k: 'guard'; x: number; y: number }
  /** Walk to a gun lying in the street and take it. */
  | { k: 'pickup'; id: number };

/** Scripted behaviour for named NPCs (Mick Doyle's rounds, a bodyguard, a garrison). */
export type Behavior =
  | { k: 'route'; tags: string[]; wait: number; i: number; t: number; car?: boolean }
  | { k: 'garrison'; tag: string }
  | { k: 'bodyguard'; of: number }
  | { k: 'raid'; tag: string };

export interface Task { k: Act; t: number; total: number; b: number }

export interface Unit {
  id: number;
  fam: FamId;
  name: string;
  role: string;
  spec: Spec;
  stats: Stats;
  level: number;
  xp: number;
  sp: number;
  hp: number;
  maxHp: number;
  weapon: WeaponId;
  mag: number;
  reload: number;
  cd: number;
  x: number;
  y: number;
  face: number;
  path: Pt[];
  moving: boolean;
  stance: Stance;
  retreat: boolean;
  order: Order;
  task: Task | null;
  loc: UnitLoc;
  bld: number;
  car: number;
  heat: number;
  wage: number;
  hero: boolean;
  boss: boolean;
  cop: boolean;
  guard: boolean;
  tag: string;
  target: number;
  lastHurt: number;
  lastShot: number;
  lastAttacker: number;
  bail: number;
  rosterId: string;
  kills: number;
  xpGain: number;
  repath: number;
  behavior: Behavior | null;
  heldBy: FamId;
  intel: number;
  grab: number;
  /** Lieutenant this man follows (-1 = nobody). */
  leader: number;
  /** Pending court case while in jail. */
  trial: Trial | null;
}

export interface Trial {
  day: number;
  hour: number;
  /** Chance of a guilty verdict, 0..1. */
  risk: number;
  lawyer: boolean;
  /** Days in prison if found guilty. */
  sentence: number;
  /** Day the sentence ends (set after a guilty verdict). */
  releaseDay: number;
}

export interface Obituary { day: number; name: string; fam: FamId; role: string; where: string; by: string }
export interface Verdict { day: number; name: string; fam: FamId; guilty: boolean; sentence: number }
export interface Ledger { day: number; income: Record<string, number>; wages: number; managers: number; other: number }

export interface Manager { name: string; skill: number; wage: number; fee: number }

export interface Building {
  id: number;
  type: BType;
  name: string;
  x: number;
  y: number;
  size: number;
  floors: number;
  door: Pt;
  side: 'N' | 'S' | 'E' | 'W';
  street: string;
  owner: FamId | null;
  prog: Record<FamId, number>;
  manager: Manager | null;
  candidates: Manager[];
  racket: Racket | null;
  shut: number;
  stock: number;
  burned: boolean;
  fire: number;
  safe: number;
  cracked: boolean;
  tag: string;
  hqOf: FamId | null;
  price: number;
  style: number;
  seed: number;
  alarm: number;
  /** City district index (-1 on a single-district map). */
  district?: number;
  /** Extra durable names for a group of buildings ("foundry.doyle"). */
  groups?: string[];
  /** Durable id: the same place keeps it in every chapter ("foundry.hq", or "foundry.b42" when untagged). */
  key?: string;
  /** How the family first got it (for the business list). */
  how?: 'start' | 'extort' | 'takeover' | 'buy';
}

export interface Vehicle {
  id: number;
  fam: FamId;
  model: VModel;
  name: string;
  x: number;
  y: number;
  face: number;
  hp: number;
  maxHp: number;
  path: Pt[];
  seats: number[];
  cargo: number;
  route: { from: number; to: number; stage: number; wait: number } | null;
  dead: boolean;
  driveBy: boolean;
  /** Current speed in tiles per second: cars speed up, slow for corners and brake before stopping. */
  spd?: number;
  /** seconds spent waiting behind another car (old saves) */
  blk?: number;
  /** Heading of the body on the map in radians (0 = +x, π/2 = +y). Old saves only have face. */
  hd?: number;
  /** Driving state along the current route (see sim/drive.ts). */
  drv?: import('./sim/drive').DriveState;
  /** The kerb spot this car is heading for or parked at (body centre and heading): reserved for it. */
  park?: { x: number; y: number; h: number };
  /** The building it is parked for (set on arrival; cleared when it drives off). */
  at?: number;
  /** The building the current drive is for, and the point asked for. */
  dest?: number;
  goal?: Pt;
  /** A trip with a job at the end: who gets out and what they do there. */
  trip?: { b: number; act: string; arg?: string; units: number[] };
  /** A new destination given in the middle of a bend or a crossing: taken once the car is through. */
  pend?: { x: number; y: number; b?: number };
}

export interface Payroll { precinct: number; hall: number; judge: number }

export interface Family {
  id: FamId;
  name: string;
  short: string;
  color: string;
  human: boolean;
  player: string;
  money: number;
  hq: number;
  eliminated: boolean;
  payroll: Payroll;
  reveal: number;
  robbed: number;
  delivered: number;
  aggression: number;
  cap: number;
  statLo: number;
  statHi: number;
  nextAi: number;
  edge: boolean;
  income: number;
  /** Standing with ordinary people, −100 (public enemy) … +100 (pillar of the community). */
  rep: number;
  /** Not on the board yet: no AI, no stipend, no wages until a chapter brings the family in. */
  dormant?: boolean;
}

export interface Ad {
  id: string;
  name: string;
  role: string;
  spec: Spec;
  blurb: string;
  stats: Stats;
  weapon: WeaponId;
  fee: number;
  wage: number;
}

/** topic: one outcome (a boss's death, a robbed vault); a later item on the same topic replaces the earlier one. */
export interface NewsItem { day: number; hour: number; text: string; big: boolean; fam?: FamId; topic?: string }

export type GameEvent =
  | { id: number; k: 'shot'; x: number; y: number; tx: number; ty: number; w: WeaponId; hit: boolean; fam: FamId; t?: number }
  | { id: number; k: 'death'; x: number; y: number; fam: FamId; name: string; /** the unit that died (absent for a wrecked car) */ u?: number; /** the gun dropped beside the body */ drop?: number }
  | { id: number; k: 'capture'; b: number; fam: FamId; prev: FamId | null }
  | { id: number; k: 'fire'; b: number }
  | { id: number; k: 'cash'; x: number; y: number; amount: number; fam: FamId }
  | { id: number; k: 'toast'; text: string; fam: FamId; x?: number; y?: number; urgent?: boolean }
  | { id: number; k: 'siren'; x: number; y: number }
  | { id: number; k: 'levelup'; unit: number; fam: FamId }
  | { id: number; k: 'arrest'; x: number; y: number; fam: FamId; name: string };

export type ObjDef =
  | { k: 'control'; n: number; district?: number }
  | { k: 'defend'; tag: string; untilDay: number; untilHour: number }
  | { k: 'kidnap'; tag: string }
  | { k: 'interrogate'; tag: string }
  | { k: 'kill'; tag: string }
  | { k: 'racket'; kind: Racket; n: number }
  | { k: 'deliver'; n: number }
  | { k: 'cash'; n: number }
  /** money taken in by businesses and rackets since the chapter began (spending does not count against it) */
  | { k: 'income'; n: number }
  | { k: 'destroy'; tag: string }
  | { k: 'capture'; tag: string }
  | { k: 'crack'; tag: string }
  | { k: 'free'; tag: string }
  | { k: 'rob'; n: number }
  | { k: 'car' }
  /** campaign rules 2, chapter 3: a working speakeasy (racket, manager, not shut) */
  | { k: 'bar' }
  /** campaign rules 2, chapter 3: a buyer and a pick-up bar chosen for the order */
  | { k: 'order' }
  /** campaign rules 2, chapter 3: crates handed to the buyer at the pick-up bar (CampaignState.deal.credited) */
  | { k: 'contract'; n: number }
  /** campaign rules 2, chapter 3: one bar sells n hours in a row at the full rate, after the order is filled */
  | { k: 'service'; n: number }
  /** campaign rules 2, chapter 4: Mick is dead, or he has left town after two witnesses */
  | { k: 'mick' };

export interface Objective {
  id: string;
  text: string;
  short?: string;
  def: ObjDef;
  optional: boolean;
  after: string;
  done: boolean;
  failed: boolean;
  progress: string;
}

export interface Stamp { day: number; hour: number }

export type ScriptAction =
  | { k: 'news'; text: string; big?: boolean; topic?: string }
  | { k: 'toast'; text: string }
  | { k: 'wave'; fam: FamId; n: number; tag: string; edge: 'N' | 'S' | 'E' | 'W'; weapon?: WeaponId; car?: boolean }
  | { k: 'flag'; name: string };

export interface ScriptTrigger {
  at?: Stamp;
  on?: string;
  /** only when this flag is set as the trigger comes due (one of two endings of the same goal) */
  if?: string;
  do: ScriptAction[];
  fired?: boolean;
}

export type Difficulty = 'easy' | 'normal' | 'hard';

/** A gun lying in the street, dropped by someone who died. */
export interface Drop { id: number; x: number; y: number; weapon: WeaponId; /** world time when it is gone (someone else took it) */ until: number }

/** The campaign's own record inside the one persistent city (see World.activateChapter / settleChapter). */
export interface CampaignState {
  /** The chapter being played (or about to be, during the briefing). */
  chapter: number;
  phase: 'briefing' | 'mission' | 'report' | 'safehouse' | 'ended';
  /** Chapters whose people and places have been brought into the city (each happens once). */
  started: string[];
  /** Chapters already paid out (rewards and experience are given once). */
  settled: string[];
  /** Values at the start of the current chapter, to measure "during this chapter" goals. */
  base: { time: number; day: number; money: number; delivered: number; robbed: number; income: number; nextId: number; kills: number };
  heroFirst: string;
  familyName: string;
  stats: { days: number; kills: number; lost: number; earned: number };
  lastReport: CityReport | null;
  /** News and called-off reactions from the goal that ended the chapter, kept until the chapter is settled. */
  endNews?: string[];
  endSkipped?: string[];
  /** Hall of Fame entry written. */
  fame: boolean;
  /** An advance on the next payout (taken when a goal cannot be paid for): repaid from the next chapter's reward. */
  advance: number;
  /** Chapters an advance was already given in (once per chapter). */
  advanced: string[];
  /** Days played before the city existed (a campaign moved in from an old save); the city's own clock counts the rest. */
  dayOffset?: number;
  /** Version of the chapter goals: 2 = the order that runs from Canal Docks to Larkin Avenue. Missing: the original goals. */
  rules?: number;
  /** The order on the bakery counter and what came of it (rules 2, chapters 3 and 4). */
  deal?: DealState;
}

export type Buyer = 'dock' | 'heron';
/** One decision that lasts from Canal Docks to Larkin Avenue (see cityCampaign.ts and docs/byen.md). */
export interface DealState {
  v: 1;
  /** The buyer the first crates are promised to. Can change until the first crate is handed over (locked). */
  customer?: Buyer;
  /** The speakeasy the buyer collects from (building id). */
  pickup?: number;
  /** Crates handed to the buyer so far (never more than CONTRACT_CRATES); they never go into the bar's stock. */
  credited: number;
  locked?: boolean;
  /** Written once, when the last promised crate comes in. */
  receipt?: { customer: Buyer; day: number; hour: number; abs: number };
  /** The Blue Heron's $180 has been paid (once). */
  paid?: boolean;
  /** Full-service streak per bar (building id): sales hours in a row at the full rate, and the absolute hour of the last. */
  service: Record<string, { n: number; last: number }>;
  /** The longest streak reached since the receipt. */
  served: number;
  /** Witnesses to where the receipt came from (unique ids: 'dock', 'ezio', 'watch'). */
  sources: string[];
  /** What became of Mick Doyle. */
  mick?: 'killed' | 'left';
}

export interface CityReport {
  chapter: string;
  /** daily books at the end of the chapter (see dailyBooks): places = businesses, perDay = gross */
  wages?: number;
  net?: number;
  won: boolean;
  text: string;
  /** cash at the end minus cash at the start of the chapter, before the reward */
  earned: number;
  reward: number;
  repaid: number;
  dead: string[];
  levelUps: { name: string; level: number }[];
  xp: { name: string; xp: number }[];
  hired: string[];
  money: number;
  businesses: number;
  perDay: number;
  crew: number;
  cars: number;
  day: number;
  hour: number;
  /** The papers on the night the chapter ended: news the last goal set off. */
  headlines?: string[];
  /** Reactions the last goal would have set off, called off because the chapter was over (no one is put on a stopped map). */
  skipped?: string[];
  /** One line each on what the chapter's decision came to (the order's receipt, Mick's fate). */
  notes?: string[];
}

export interface WorldState {
  mode: 'campaign' | 'turf';
  /** Bit mask of the open city districts (-1: every tile is open, as on a single-district map). */
  open?: number;
  /** Hour of day at time 0 (the clock runs on from here for the whole campaign). */
  clock0?: number;
  /** Present on the persistent campaign city. */
  camp?: CampaignState;
  chapter: string;
  tick: number;
  time: number;
  day: number;
  hour: number;
  units: Unit[];
  buildings: Building[];
  vehicles: Vehicle[];
  families: Record<FamId, Family>;
  order: FamId[];
  news: NewsItem[];
  ads: Ad[];
  events: GameEvent[];
  evId: number;
  objectives: Objective[];
  script: ScriptTrigger[];
  flags: Record<string, number>;
  nextId: number;
  copTimer: number;
  result: null | { winner: FamId | null; text: string };
  fog: boolean;
  timeLimitDay: number;
  interrupt: number;
  /** 1 while it rains (fewer witnesses, shorter sight). */
  rain: number;
  obits: Obituary[];
  /** Guns dropped by the dead, free to pick up. */
  drops: Drop[];
  verdicts: Verdict[];
  /** Money in and out per family for today and yesterday. */
  ledger: Record<FamId, Ledger[]>;
}
