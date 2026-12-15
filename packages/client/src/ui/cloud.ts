// Saves that follow the player: every saved key is also written to the page host's private per-person
// store when the game runs as a published Claude artifact (where the browser's own storage may be
// blocked or wiped). Anywhere else this does nothing and the browser storage alone is used.

import { store } from './storage';

/** The keys that are synced: the campaign, the chapter in progress, settings and progress flags. */
export const SYNCED = ['bg-city-v2', 'bg-city-cp-v2', 'bg-campaign-v1', 'bg-chapter-v1', 'bg-halloffame-v1', 'bg-tutorial-done', 'bg-volume', 'bg-name'];

interface Snap { exists: boolean; data(): { v?: string | null; t?: number } | undefined; metadata?: { fromCache?: boolean } }
interface DocRef { get(): Promise<Snap>; set(d: unknown): Promise<void> }
interface Db { doc(path: string): DocRef }
interface UserNs { id(): Promise<string | null> }
type Use = (name: string) => Promise<unknown>;

let db: Db | null = null;
let base = '';
const pending = new Map<string, string | null>();
let flushing = false;
store.onWrite = (k, v) => cloudWrite(k, v);

const stamp = (k: string) => Number(store.getItem('bg-sync-t:' + k) ?? 0);

/** Connects to the host's store (if any) and pulls newer saves into the browser storage. Never throws. */
export async function initCloud(timeoutMs = 3000): Promise<boolean> {
  const use = (window as unknown as { claude?: { use?: Use } }).claude?.use;
  if (!use) return false;
  const work = (async () => {
    const [d, u] = await Promise.all([use('db') as Promise<Db | null>, use('user') as Promise<UserNs | null>]);
    const id = d && u ? await u.id() : null;
    if (!d || !id) return false;
    db = d; base = `data/users/${id}`; // a person's private documents: data/users/<id>/<key>
    // pull: the cloud copy wins when it is newer than the one in this browser
    await Promise.all(SYNCED.map(async (k) => {
      try {
        const snap = await d.doc(`${base}/${k}`).get();
        const v = snap.exists ? snap.data() : undefined;
        if (snap.metadata?.fromCache && !v) return;
        if (!v || typeof v.t !== 'number' || v.t <= stamp(k)) return;
        // (not sent back: switch the listener off while copying in)
        const hook = store.onWrite; store.onWrite = null;
        try {
          if (v.v == null) store.removeItem(k); else store.setItem(k, v.v);
          store.setItem('bg-sync-t:' + k, String(v.t));
        } finally { store.onWrite = hook; }
      } catch { /* offline or refused: keep the local copy */ }
    }));
    return true;
  })().catch(() => false);
  return Promise.race([work, new Promise<boolean>((r) => setTimeout(() => r(false), timeoutMs))]);
}

/** True when saves also go to the page host's store. */
export const cloudActive = () => db !== null;

/** Records a change to a synced key and sends it to the host store (one write at a time per key). */
export function cloudWrite(k: string, v: string | null) {
  if (!SYNCED.includes(k)) return;
  store.setItem('bg-sync-t:' + k, String(Date.now()));
  if (!db) return;
  pending.set(k, v);
  void flush();
}

async function flush() {
  if (flushing || !db) return;
  flushing = true;
  try {
    while (pending.size) {
      const [k, v] = pending.entries().next().value as [string, string | null];
      pending.delete(k);
      try { await db.doc(`${base}/${k}`).set({ v, t: stamp(k) }); } catch { /* try again on the next save */ }
    }
  } finally { flushing = false; }
}
