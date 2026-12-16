import type { Act, Buyer, Difficulty, Racket, StatKey, Stance, VModel, WeaponId } from '../types';

/** Orders a player can send. In multiplayer these are the only thing clients send to the server. */
export type Command =
  | { c: 'move'; units: number[]; x: number; y: number }
  | { c: 'attack'; units: number[]; target: number }
  | { c: 'kidnap'; units: number[]; target: number }
  | { c: 'act'; units: number[]; b: number; act: Act; arg?: string }
  | { c: 'stance'; units: number[]; stance: Stance }
  | { c: 'retreat'; units: number[]; on: boolean }
  | { c: 'board'; units: number[]; v: number }
  | { c: 'drive'; v: number; x: number; y: number }
  | { c: 'exit'; v: number }
  | { c: 'cargo'; v: number; b: number; op: 'load' | 'unload' }
  | { c: 'route'; v: number; from: number; to: number }
  | { c: 'stopRoute'; v: number }
  | { c: 'driveBy'; v: number; on: boolean }
  | { c: 'hire'; ad: string }
  | { c: 'fire'; unit: number }
  | { c: 'bail'; unit: number }
  | { c: 'manager'; b: number; idx: number }
  | { c: 'fireManager'; b: number }
  | { c: 'hireGuard'; b: number }
  | { c: 'racket'; b: number; kind: Racket }
  | { c: 'closeRacket'; b: number }
  | { c: 'buyCar'; b: number; model: VModel }
  | { c: 'hostage'; unit: number; what: 'interrogate' | 'ransom' | 'release' }
  | { c: 'skill'; unit: number; stat: StatKey }
  /** Put men under a lieutenant (leader -1 = they work on their own again). */
  | { c: 'lieutenant'; units: number[]; leader: number }
  | { c: 'patrol'; units: number[]; pts: { x: number; y: number }[] }
  | { c: 'tail'; units: number[]; target: number }
  /** Send one gangster to pick up a gun lying in the street. */
  | { c: 'pickup'; units: number[]; drop: number }
  | { c: 'guard'; units: number[]; x: number; y: number }
  /** Hire a lawyer for a jailed man's trial. */
  | { c: 'lawyer'; unit: number }
  /** Pay the street for news of a rival family. */
  | { c: 'rumor'; fam: string }
  /** Chapter 3 (campaign rules 2): choose or change the buyer of the order and the bar they collect from. */
  | { c: 'deal'; customer?: Buyer; pickup?: number }
  /** Chapter 4 (campaign rules 2): with two witnesses, let Mick Doyle leave town. */
  | { c: 'letMickGo' }
  /** Between chapters (the safehouse): change a gangster's gun, paid at the family's pawn contacts. */
  | { c: 'equip'; unit: number; weapon: WeaponId }
  /** Between chapters: how hard the city is from here on. */
  | { c: 'difficulty'; level: Difficulty }
  /** campaign: Uncle Tommaso advances money against the chapter's reward (once per chapter, when broke) */
  | { c: 'advance' };
