// Optional hand-made art (imported with `npm run art`). Anything missing falls back to the drawings in code.

import { Assets, Rectangle, Texture } from 'pixi.js';

interface Entry { file: string; w: number; h: number; frames?: number; ax?: number; fw?: number; lit?: string; back?: Entry; aim?: Entry; aimBack?: Entry }
interface Manifest { version: number; buildings: Record<string, Entry>; people: Record<string, Entry>; cars: Record<string, Entry>; ui: Record<string, Entry>; icons?: Record<string, Entry>; props?: Record<string, Entry>; textures?: Record<string, Entry> }

export interface ArtPack {
  building(type: string, look: string, size: number, seed: number): BuildingPic | null;
  /**
   * One still picture, or four poses: stand, walk, walk, aim (or fists up); eight when a back view follows
   * (walking away); eighteen when aim sheets follow: five front then five back, one per gun in AIM_ORDER.
   */
  person(keys: string[], seed: number): Texture[] | null;
  /** Which figure person() picks for these keys and seed, e.g. "corrado-3" (to find the same person lying dead). */
  personName(keys: string[], seed: number): string | null;
  car(model: string, view: 'front' | 'rear' | 'down' | 'up' | 'side'): Texture | null;
  ui(name: string): string | null;
  icon(name: string): string | null;
  /** A street prop or seafront attraction (lamp, bench, tree, Ferris wheel…), with its night lights if any. */
  prop(name: string, seed?: number): PropPic | null;
  /** A seamless top-down ground texture (asphalt, grass, sand…), set to repeat. */
  texture(name: string): Texture | null;
  empty: boolean;
}

/** Order of the guns in an aim sheet. */
export const AIM_ORDER = ['revolver', 'dual', 'shotgun', 'tommy', 'rifle'] as const;

export interface PropPic { tex: Texture; lit: Texture | null }
export interface BuildingPic { tex: Texture; lit: Texture | null; ax: number; fw: number }

const BASE = `${import.meta.env.BASE_URL}assets/graphics/`;
let cached: Promise<ArtPack> | null = null;

/** Loading progress listeners: (files loaded, files in all). */
const progress = new Set<(done: number, total: number) => void>();
export function onArtProgress(cb: (done: number, total: number) => void): () => void {
  progress.add(cb);
  return () => progress.delete(cb);
}

export function loadArtPack(): Promise<ArtPack> {
  if (!cached) cached = load();
  return cached;
}

async function load(): Promise<ArtPack> {
  let m: Manifest | null = null;
  try {
    const r = await fetch(BASE + 'manifest.json', { cache: 'no-cache' });
    if (r.ok && (r.headers.get('content-type') ?? '').includes('json')) m = await r.json();
  } catch { m = null; }
  const tex = new Map<string, Texture>();
  if (m) {
    const all = [...Object.values(m.buildings), ...Object.values(m.people), ...Object.values(m.people).flatMap((e) => [e.back, e.aim, e.aimBack].filter((x): x is Entry => !!x)), ...Object.values(m.cars), ...Object.values(m.props ?? {}), ...Object.values(m.textures ?? {})];
    const files = all.flatMap((e) => (e.lit ? [e.file, e.lit] : [e.file]));
    let done = 0;
    for (const cb of progress) cb(0, files.length);
    await Promise.all(files.map(async (f) => {
      try { tex.set(f, await Assets.load<Texture>(BASE + f)); } catch { /* skip broken file */ }
      done++;
      for (const cb of progress) cb(done, files.length);
    }));
  }
  const pickEntry = (group: Record<string, Entry> | undefined, prefix: string, seed: number): Entry | null => {
    if (!group) return null;
    const keys = Object.keys(group).filter((k) => k === prefix || k.startsWith(prefix + '-')).sort();
    if (!keys.length) return null;
    return group[keys[seed % keys.length]];
  };
  const pick = (group: Record<string, Entry> | undefined, prefix: string, seed: number): Texture | null => {
    const e = pickEntry(group, prefix, seed);
    return e ? tex.get(e.file) ?? null : null;
  };
  const frameCache = new Map<string, Texture[]>();
  const framesOf = (e: Entry): Texture[] | null => {
    const t = tex.get(e.file);
    if (!t) return null;
    if (!e.frames || e.frames < 2) return [t];
    let f = frameCache.get(e.file);
    if (!f) {
      const fw = t.width / e.frames;
      f = Array.from({ length: e.frames }, (_, i) => new Texture({ source: t.source, frame: new Rectangle(t.frame.x + i * fw, t.frame.y, fw, t.height) }));
      frameCache.set(e.file, f);
    }
    return f;
  };
  return {
    empty: !m || tex.size === 0,
    building: (type, look, size, seed) => {
      const e = pickEntry(m?.buildings, `type-${type}-${size}`, seed) ?? pickEntry(m?.buildings, `${look}-${size}`, seed);
      const t = e ? tex.get(e.file) : null;
      if (!e || !t) return null;
      return { tex: t, lit: e.lit ? tex.get(e.lit) ?? null : null, ax: e.ax ?? 0.5, fw: e.fw ?? e.w };
    },
    person: (keys, seed) => {
      for (const k of keys) {
        const e = pickEntry(m?.people, k, seed);
        const f = e ? framesOf(e) : null;
        if (!f) continue;
        const b = e?.back ? framesOf(e.back) : null;
        if (!(f.length >= 4 && b && b.length >= 4)) return f;
        const a = e?.aim ? framesOf(e.aim) : null, ab = e?.aimBack ? framesOf(e.aimBack) : null;
        if (a && a.length >= 5) return [...f.slice(0, 4), ...b.slice(0, 4), ...a.slice(0, 5), ...(ab && ab.length >= 5 ? ab : a).slice(0, 5)];
        return [...f.slice(0, 4), ...b.slice(0, 4)];
      }
      return null;
    },
    personName: (keys, seed) => {
      for (const k of keys) {
        const group = m?.people;
        if (!group) return null;
        const names = Object.keys(group).filter((x) => x === k || x.startsWith(k + '-')).sort();
        if (names.length && framesOf(group[names[seed % names.length]])) return names[seed % names.length];
      }
      return null;
    },
    car: (model, view) => pick(m?.cars, `${model}-${view}`, 0),
    ui: (name) => (m?.ui[name] ? BASE + m.ui[name].file : null),
    prop: (name, seed = 0) => {
      const e = pickEntry(m?.props, 'prop-' + name, seed);
      const t = e ? tex.get(e.file) : null;
      return e && t ? { tex: t, lit: e.lit ? tex.get(e.lit) ?? null : null } : null;
    },
    texture: (name) => {
      const e = m?.textures?.['texture-' + name];
      const t = e ? tex.get(e.file) : null;
      if (!t) return null;
      t.source.style.addressMode = 'repeat';
      t.source.style.update?.();
      return t;
    },
    icon: (name) => (m?.icons?.[name] ? BASE + m.icons[name].file : null),
  };
}
