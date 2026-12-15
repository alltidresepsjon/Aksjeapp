// Phones drop the "click" after a tap when the finger moves a few pixels or the browser is unsure
// (double-tap zoom, pans in a scroll row). Then a button seems to ignore you unless you hit it just so.
// Here a touch that starts and ends on the same button counts as a press straight away, and the
// browser's own late click for that touch is swallowed so nothing fires twice.

const ACTIVE = 'button, a[href], [data-a], [data-card], [data-tab], [data-sp], [data-tool], [data-go], [data-diff], [data-tut], summary';
const SKIP = 'input, select, textarea, label, [contenteditable]';
const SLOP = 14; // px the finger may drift and still count as a tap

export function installFastTap() {
  let start: { id: number; el: HTMLElement; x: number; y: number; t: number } | null = null;
  let swallowUntil = 0;
  document.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' || !e.isPrimary) { start = null; return; }
    const t = e.target as HTMLElement;
    const el = t.closest<HTMLElement>(ACTIVE);
    start = el && !t.closest(SKIP) && !(el as HTMLButtonElement).disabled && !el.closest('canvas') ? { id: e.pointerId, el, x: e.clientX, y: e.clientY, t: performance.now() } : null;
  }, true);
  document.addEventListener('pointercancel', () => { start = null; }, true);
  document.addEventListener('pointerup', (e) => {
    const s = start; start = null;
    if (!s || s.id !== e.pointerId) return;
    if (Math.hypot(e.clientX - s.x, e.clientY - s.y) > SLOP || performance.now() - s.t > 900) return;
    if (!s.el.isConnected) return;
    swallowUntil = performance.now() + 650;
    s.el.click();
  }, true);
  document.addEventListener('click', (e) => {
    if (e.isTrusted && performance.now() < swallowUntil) { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); swallowUntil = 0; }
  }, true);
}
