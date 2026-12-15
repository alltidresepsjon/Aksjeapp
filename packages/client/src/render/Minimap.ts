// HTML-canvas map of the city as a diamond: districts (closed ones dark, with a lock), owners, the people we can
// see and the camera frame. Used twice: the small map in the corner and the big city map.
// A tap or a drag on it only moves the camera; it never gives an order.

import { CHAPTERS, DISTRICTS, PERIOD, ROAD, TILE_LOT, TILE_PARK, TILE_PLAZA, TILE_WATER, type MapData } from '@bg/shared';
import type { Session } from '../session/Session';
import type { WorldRenderer } from './WorldRenderer';

export interface MinimapOptions {
  /** CSS width in pixels (the height follows the diamond). */
  width: number;
  /** District names and locks drawn on the map (the big city map). */
  labels?: boolean;
  /** Called after a tap moved the camera (the big map closes itself). */
  onJump?: () => void;
}

export class Minimap {
  cv: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private base: HTMLCanvasElement;
  private scale = 1;
  private dpr = 1;
  private t = 0;
  private openKey = -2;

  constructor(private map: MapData, private sess: Session, private r: WorldRenderer, host: HTMLElement, private o: MinimapOptions = { width: 168 }) {
    this.cv = document.createElement('canvas');
    this.cv.className = o.labels ? 'minimap big' : 'minimap';
    host.appendChild(this.cv);
    this.ctx = this.cv.getContext('2d')!;
    const size = o.width;
    const dpr = (this.dpr = Math.min(2, devicePixelRatio || 1));
    const hgt = size * (map.w + map.h) / (2 * (map.w + map.h)) + 8;
    this.cv.width = size * dpr;
    this.cv.height = hgt * dpr;
    this.cv.style.width = size + 'px';
    this.cv.style.height = hgt + 'px';
    this.scale = (size * dpr) / (map.w + map.h);
    this.base = document.createElement('canvas');
    this.base.width = this.cv.width; this.base.height = this.cv.height;
    const b = this.base.getContext('2d')!;
    for (let y = 0; y < map.h; y++) for (let x = 0; x < map.w; x++) {
      const t = map.tiles[y * map.w + x];
      b.fillStyle = t === TILE_LOT ? '#3c3a36' : t === TILE_PARK ? '#2f4a2a' : t === TILE_WATER ? '#163040' : t === TILE_PLAZA ? '#5a5548' : '#202226';
      this.diamond(b, x, y, 1);
      b.fill();
    }
    let moved = false;
    this.cv.addEventListener('pointerdown', (e) => { e.stopPropagation(); moved = false; this.jump(e); this.cv.setPointerCapture(e.pointerId); });
    this.cv.addEventListener('pointermove', (e) => { if (e.buttons) { moved = true; this.jump(e); } });
    this.cv.addEventListener('pointerup', (e) => { e.stopPropagation(); if (!moved || o.labels) o.onJump?.(); });
    this.cv.addEventListener('click', (e) => e.stopPropagation());
  }
  private P(x: number, y: number) { return { x: (x - y + this.map.h) * this.scale, y: (x + y) * this.scale * 0.5 + 4 * this.dpr }; }
  private diamond(c: CanvasRenderingContext2D, x: number, y: number, s: number, t = s) {
    const a = this.P(x, y), b = this.P(x + s, y), d = this.P(x + s, y + t), e = this.P(x, y + t);
    c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.lineTo(d.x, d.y); c.lineTo(e.x, e.y); c.closePath();
  }
  private jump(e: PointerEvent) {
    const rect = this.cv.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * this.cv.width;
    const py = ((e.clientY - rect.top) / rect.height) * this.cv.height;
    const a = px / this.scale - this.map.h, b = ((py - 4 * this.dpr) / this.scale) * 2;
    this.r.centerOnTile((a + b) / 2, (b - a) / 2);
  }
  /** District overlay: closed districts dark, borders between districts, and (big map) names. */
  private districts(c: CanvasRenderingContext2D, open: number) {
    const m = this.map;
    if (!m.blockDistrict?.length) return;
    for (let by = 0; by < m.bh; by++) for (let bx = 0; bx < m.bw; bx++) {
      const d = m.blockDistrict[by * m.bw + bx];
      if (d < 0 || (open >> d) & 1) continue;
      c.fillStyle = 'rgba(4,5,8,0.66)';
      this.diamond(c, bx * PERIOD, by * PERIOD, PERIOD + ROAD);
      c.fill();
    }
    // borders
    c.strokeStyle = 'rgba(201,164,92,0.55)';
    c.lineWidth = Math.max(1, this.dpr);
    for (let by = 0; by < m.bh; by++) for (let bx = 0; bx < m.bw; bx++) {
      const d = m.blockDistrict[by * m.bw + bx];
      const edge = (nx: number, ny: number) => nx >= 0 && ny >= 0 && nx < m.bw && ny < m.bh && m.blockDistrict[ny * m.bw + nx] !== d;
      const x0 = bx * PERIOD + ROAD / 2, y0 = by * PERIOD + ROAD / 2, x1 = x0 + PERIOD, y1 = y0 + PERIOD;
      const line = (ax: number, ay: number, bx2: number, by2: number) => { const p = this.P(ax, ay), q = this.P(bx2, by2); c.beginPath(); c.moveTo(p.x, p.y); c.lineTo(q.x, q.y); c.stroke(); };
      if (edge(bx + 1, by)) line(x1, y0, x1, y1);
      if (edge(bx, by + 1)) line(x0, y1, x1, y1);
    }
    if (!this.o.labels) return;
    const n = DISTRICTS.length;
    const sum = Array.from({ length: n }, () => ({ x: 0, y: 0, k: 0 }));
    for (let by = 0; by < m.bh; by++) for (let bx = 0; bx < m.bw; bx++) {
      const d = m.blockDistrict[by * m.bw + bx];
      if (d < 0 || d >= n) continue;
      sum[d].x += bx * PERIOD + ROAD + 3; sum[d].y += by * PERIOD + ROAD + 3; sum[d].k++;
    }
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    sum.forEach((s, d) => {
      if (!s.k) return;
      const p = this.P(s.x / s.k, s.y / s.k);
      const locked = !((open >> d) & 1);
      const f = Math.round(12 * this.dpr * Math.max(1, this.o.width / 700));
      c.font = `800 ${f}px "Libre Franklin", sans-serif`;
      c.lineWidth = 3 * this.dpr; c.strokeStyle = '#000';
      const name = (locked ? '🔒 ' : '') + (m.districts[d] ?? DISTRICTS[d].name).toUpperCase();
      c.strokeText(name, p.x, p.y);
      c.fillStyle = locked ? '#a89c84' : '#f0e2c0';
      c.fillText(name, p.x, p.y);
      if (locked) {
        c.font = `600 ${Math.round(f * 0.85)}px "Libre Franklin", sans-serif`;
        const ch = CHAPTERS.find((x) => x.id === DISTRICTS[d].chapter);
        const sub = `Opens in chapter ${ch?.num ?? '?'}`;
        c.strokeText(sub, p.x, p.y + f * 1.2); c.fillText(sub, p.x, p.y + f * 1.2);
      }
    });
  }
  update(dt: number, force = false) {
    this.t -= dt;
    if (this.t > 0 && !force) return;
    this.t = 0.25;
    const c = this.ctx, view = this.sess.view();
    c.clearRect(0, 0, this.cv.width, this.cv.height);
    c.drawImage(this.base, 0, 0);
    for (const b of view.buildings) {
      const f = b.owner ? view.families[b.owner] : null;
      if (!f && b.type !== 'precinct') continue;
      c.fillStyle = b.type === 'precinct' ? '#4d8cff' : f!.color;
      c.globalAlpha = 0.8;
      this.diamond(c, b.x + 0.4, b.y + 0.4, b.size - 0.8);
      c.fill();
    }
    c.globalAlpha = 1;
    const open = view.open ?? -1;
    if (open !== -1) this.districts(c, open);
    void this.openKey;
    const vis = this.sess.vis();
    const seen = (x: number, y: number) => !vis || vis[Math.floor(y) * this.map.w + Math.floor(x)] === 1;
    const dotR = Math.max(1.5, 1.5 * this.dpr * (this.o.labels ? 1.6 : 1));
    for (const u of view.units) {
      if (u.loc !== 'street' && u.loc !== 'car') continue;
      if (u.fam !== this.sess.fam && !seen(u.x, u.y)) continue;
      const p = this.P(u.x, u.y);
      c.fillStyle = u.cop ? '#9fc0ff' : view.families[u.fam]?.color ?? '#fff';
      c.fillRect(p.x - dotR, p.y - dotR, dotR * 2, dotR * 2);
      if (u.hero || u.boss) { c.strokeStyle = '#ffd36b'; c.lineWidth = this.dpr; c.strokeRect(p.x - dotR - 1.5, p.y - dotR - 1.5, dotR * 2 + 3, dotR * 2 + 3); }
    }
    for (const v of view.vehicles) {
      if (v.dead || (v.fam !== this.sess.fam && !seen(v.x, v.y))) continue;
      const p = this.P(v.x, v.y);
      c.fillStyle = view.families[v.fam]?.color ?? '#ddd';
      c.fillRect(p.x - dotR * 2, p.y - dotR * 1.4, dotR * 4, dotR * 2.8);
      c.strokeStyle = '#000'; c.lineWidth = 1; c.strokeRect(p.x - dotR * 2, p.y - dotR * 1.4, dotR * 4, dotR * 2.8);
    }
    const corners = this.r.viewCorners().map((p) => this.P(p.x, p.y));
    c.strokeStyle = 'rgba(255,255,255,0.9)';
    c.lineWidth = 1.5 * this.dpr;
    c.beginPath(); c.moveTo(corners[0].x, corners[0].y); for (const p of corners.slice(1)) c.lineTo(p.x, p.y); c.closePath(); c.stroke();
  }
  destroy() { this.cv.remove(); }
}
