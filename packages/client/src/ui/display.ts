// Full screen and the visible part of the screen.
//
// Any button marked data-bd-screen toggles full screen. The request is made on the page itself
// (document.documentElement), straight from the tap, so the browser accepts it as the player's own choice.
// The label follows the browser's real state (also when the player leaves with Escape or a gesture).
// Where full screen is refused (an embedded preview, an iPhone in Safari), a short note says how
// to open the game on its own instead.
//
// The game is fitted to window.visualViewport: on phones the browser's toolbars come and go and the layout
// viewport is then taller than what is really visible, which hid the bottom row. The visible size and offset are
// written as CSS variables (--bd-w, --bd-h, --bd-x, --bd-y); 100dvh is the fallback where they are missing.

type FsDoc = Document & { webkitFullscreenElement?: Element | null; webkitExitFullscreen?: () => Promise<void> | void; webkitFullscreenEnabled?: boolean };
type FsEl = HTMLElement & { webkitRequestFullscreen?: () => Promise<void> | void };

const doc = document as FsDoc;
const fsElement = () => doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
const standalone = () => matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches || (navigator as { standalone?: boolean }).standalone === true;
const apple = () => /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

/** Shown inside another page (the Claude app's viewer, a preview): that page decides about full screen. */
const embedded = () => { try { return window.self !== window.top; } catch { return true; } };

let dialog: HTMLDialogElement | null = null;
/** Why full screen did not happen, and what to do instead. */
export function explainFullscreen() {
  const text = standalone()
    ? 'The game is already running as a home screen app.'
    : apple()
      ? 'Open the game in Safari. Tap Share → Add to Home Screen, enable Open as Web App, then tap Add. Launch from the new icon. Saves may be separate, so check before starting a campaign.'
      : embedded()
        ? 'Full screen is unavailable inside this viewer. Open the game in its own browser tab, then tap Full screen there.'
        : 'Full screen is unavailable here. Open the game directly in your browser, outside the preview, and try again.';
  if (!dialog) {
    dialog = document.createElement('dialog');
    dialog.className = 'bd-display';
    dialog.innerHTML = '<h2>Full screen</h2><p></p><div class="row-btns"><button class="btn" data-bd-tab>Open in a new tab</button><button class="btn gold" data-bd-ok>OK</button></div>';
    dialog.querySelector('[data-bd-ok]')!.addEventListener('click', () => dialog!.close());
    // the game on its own, in a tab of the browser (the room code and the rest of the address go with it)
    dialog.querySelector('[data-bd-tab]')!.addEventListener('click', () => { window.open(location.href, '_blank', 'noopener'); dialog!.close(); });
    document.body.appendChild(dialog);
  }
  dialog.querySelector('p')!.textContent = text;
  (dialog.querySelector('[data-bd-tab]') as HTMLElement).hidden = !embedded() || standalone();
  if (!dialog.open) {
    if (typeof dialog.showModal === 'function') dialog.showModal(); else dialog.setAttribute('open', '');
  }
}

/** Enter or leave full screen. Must be called from the player's tap. */
export function toggleFullscreen() {
  try {
    if (fsElement()) {
      const p = doc.exitFullscreen ? doc.exitFullscreen() : doc.webkitExitFullscreen?.();
      void Promise.resolve(p).catch(() => undefined);
      return;
    }
    const el = document.documentElement as FsEl;
    const req = el.requestFullscreen ? el.requestFullscreen.bind(el) : el.webkitRequestFullscreen?.bind(el);
    // inside a viewer that does not allow it, say so at once (the request would fail without a word on some phones)
    const enabled = doc.fullscreenEnabled ?? doc.webkitFullscreenEnabled;
    if (!req || (embedded() && enabled === false)) { explainFullscreen(); return; }
    let answered = false;
    void Promise.resolve(req()).then(() => { answered = true; }, () => { answered = true; explainFullscreen(); });
    // a request that neither succeeds nor fails (some embedded views): explain after a moment
    setTimeout(() => { if (!answered && !fsElement()) explainFullscreen(); }, 1200);
  } catch {
    explainFullscreen();
  }
}

// only touch the text when it changes: the page is watched for changes, and a rewrite would wake it again
const setText = (el: HTMLElement, t: string) => { if (el.textContent !== t) el.textContent = t; };
/** Every full-screen button shows the state the browser is really in. */
function syncButtons() {
  const on = !!fsElement();
  document.querySelectorAll<HTMLElement>('[data-bd-screen]').forEach((b) => {
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
    if (b.classList.contains('bd-short')) {
      setText(b, on ? '↙' : '⛶');
      b.setAttribute('aria-label', on ? 'Exit full screen' : 'Full screen');
      b.title = on ? 'Exit full screen' : 'Full screen';
    } else setText(b, on ? 'Exit full screen' : 'Full screen');
  });
}

/**
 * The quick button beside the menu shows only where the top bar's three groups all fit next to each other with it,
 * so it never pushes the money, the clock or the goals off the screen.
 */
function fitQuickButton() {
  const hud = document.querySelector<HTMLElement>('.ui2 #hud');
  const btn = hud?.querySelector<HTMLElement>('.bd-short');
  if (!hud || !btn) return;
  if (innerWidth < 740) { btn.hidden = true; return; }
  btn.hidden = false;
  const cols = [...hud.querySelectorAll<HTMLElement>(':scope > .hc')].map((c) => c.getBoundingClientRect());
  const hudBox = hud.getBoundingClientRect();
  let fits = cols.length > 0 && cols.every((r) => r.right <= hudBox.right + 0.5 && r.left >= hudBox.left - 0.5);
  for (let i = 1; fits && i < cols.length; i++) if (cols[i].left < cols[i - 1].right + 2 || cols[i].top > cols[0].bottom - 4) fits = false;
  btn.hidden = !fits;
}

let lastVars = '';
/** Fit the game to what is really visible, and tell the game (and its canvas) when that changes. */
function fitViewport() {
  const vv = window.visualViewport;
  const root = document.documentElement;
  // only trust the visual viewport at normal zoom: when the player pinches the page, keep the layout size
  let vars: [number, number, number, number] | null = null;
  if (vv && Math.abs(vv.scale - 1) < 0.01) vars = [Math.round(vv.width), Math.round(vv.height), Math.round(vv.offsetLeft), Math.round(vv.offsetTop)];
  const key = vars ? vars.join(',') : '';
  if (key !== lastVars) {
    lastVars = key;
    if (vars) {
      root.style.setProperty('--bd-w', `${vars[0]}px`); root.style.setProperty('--bd-h', `${vars[1]}px`);
      root.style.setProperty('--bd-x', `${vars[2]}px`); root.style.setProperty('--bd-y', `${vars[3]}px`);
    } else for (const v of ['--bd-w', '--bd-h', '--bd-x', '--bd-y']) root.style.removeProperty(v);
    // the canvas follows its host's size only on a window resize, so announce one (our own handler then finds nothing new)
    window.dispatchEvent(new Event('resize'));
  }
  fitQuickButton();
  syncButtons();
}

let frame = 0;
const schedule = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; fitViewport(); }); };

let uninstall: (() => void) | null = null;
/** Install once for the page. Returns a function that removes every listener again. */
export function installDisplay(): () => void {
  if (uninstall) return uninstall;
  const vv = window.visualViewport;
  const onClick = (e: MouseEvent) => {
    const b = (e.target as HTMLElement | null)?.closest?.('[data-bd-screen]');
    if (!b) return;
    e.preventDefault(); e.stopPropagation();
    toggleFullscreen();
  };
  const onFsChange = () => { syncButtons(); schedule(); };
  const onFsError = () => { explainFullscreen(); syncButtons(); };
  // new screens, a longer balance or a new goal can change what fits in the top bar
  // (at most twice a second: the money and the clock change all the time)
  let moTimer = 0;
  const mo = new MutationObserver(() => { if (!moTimer) moTimer = window.setTimeout(() => { moTimer = 0; schedule(); }, 500); });
  const app = document.getElementById('app');
  if (app) mo.observe(app, { childList: true, subtree: true, characterData: true });
  const orient = screen.orientation;
  document.addEventListener('click', onClick, true);
  for (const ev of ['fullscreenchange', 'webkitfullscreenchange']) document.addEventListener(ev, onFsChange);
  for (const ev of ['fullscreenerror', 'webkitfullscreenerror']) document.addEventListener(ev, onFsError);
  addEventListener('resize', schedule);
  addEventListener('orientationchange', schedule);
  addEventListener('pageshow', schedule);
  orient?.addEventListener?.('change', schedule);
  vv?.addEventListener('resize', schedule);
  vv?.addEventListener('scroll', schedule);
  void document.fonts?.ready.then(schedule);
  fitViewport();
  uninstall = () => {
    mo.disconnect(); clearTimeout(moTimer);
    document.removeEventListener('click', onClick, true);
    for (const ev of ['fullscreenchange', 'webkitfullscreenchange']) document.removeEventListener(ev, onFsChange);
    for (const ev of ['fullscreenerror', 'webkitfullscreenerror']) document.removeEventListener(ev, onFsError);
    removeEventListener('resize', schedule);
    removeEventListener('orientationchange', schedule);
    removeEventListener('pageshow', schedule);
    orient?.removeEventListener?.('change', schedule);
    vv?.removeEventListener('resize', schedule);
    vv?.removeEventListener('scroll', schedule);
    if (frame) cancelAnimationFrame(frame), frame = 0;
    uninstall = null;
  };
  return uninstall;
}
