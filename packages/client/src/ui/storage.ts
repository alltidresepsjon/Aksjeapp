// localStorage/sessionStorage that never throws: some embedded or private browsers refuse storage.
// Falls back to memory so the game still runs (it just forgets on reload).

function make(kind: 'localStorage' | 'sessionStorage') {
  const mem = new Map<string, string>();
  let real: Storage | null = null;
  try { real = window[kind]; const k = '__bg_test'; real.setItem(k, '1'); real.removeItem(k); } catch { real = null; }
  return {
    persistent: !!real,
    /** Called after every change (the cloud sync listens here). */
    onWrite: null as ((k: string, v: string | null) => void) | null,
    getItem(k: string): string | null { try { return real ? real.getItem(k) : mem.get(k) ?? null; } catch { return mem.get(k) ?? null; } },
    setItem(k: string, v: string) { mem.set(k, v); try { real?.setItem(k, v); } catch { /* full or blocked */ } this.onWrite?.(k, v); },
    /** Like setItem, but says whether the browser kept it. On a full storage the old value stays as it was. */
    trySet(k: string, v: string): boolean {
      if (real) { try { real.setItem(k, v); } catch { return false; } }
      mem.set(k, v); this.onWrite?.(k, v); return true;
    },
    removeItem(k: string) { mem.delete(k); try { real?.removeItem(k); } catch { /* blocked */ } this.onWrite?.(k, null); },
  };
}

export const store = make('localStorage');
export const sessionStore = make('sessionStorage');
