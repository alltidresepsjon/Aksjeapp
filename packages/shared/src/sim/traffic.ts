// Shared rule for cars keeping their distance: a car stops when another car sits
// in the box just ahead of it, in its own lane.

import type { Pt } from '../types';

/** Unit heading for a face 0..3 (+x, +y, -x, -y). */
const HEAD = [[1, 0], [0, 1], [-1, 0], [0, -1]] as const;

/** True when `other` is within `reach` tiles straight ahead of a car at `me` facing `face`. */
export function carAhead(me: Pt, face: number, other: Pt, reach = 2.3, half = 0.7): boolean {
  const [hx, hy] = HEAD[((face % 4) + 4) % 4];
  const rx = other.x - me.x, ry = other.y - me.y;
  const along = rx * hx + ry * hy;
  const lat = Math.abs(rx * hy - ry * hx);
  return along > 0.15 && along < reach && lat < half;
}

/**
 * Whether a car should wait for `other`. Two cars that block each other (a crossing at
 * a junction) do not both wait: the one with the lower id goes first.
 */
export function mustYield(me: Pt & { id: number }, face: number, other: Pt & { id: number }, otherFace: number, otherMoving: boolean): boolean {
  if (!carAhead(me, face, other)) return false;
  if (otherMoving && carAhead(other, otherFace, me) && me.id < other.id) return false;
  return true;
}
