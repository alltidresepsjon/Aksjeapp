// In-page replacements for confirm() and alert(), which some embedded browsers block.

import { esc } from './dom';

export function ask(text: string, yes = 'Yes', no = 'Cancel'): Promise<boolean> {
  return new Promise((resolve) => {
    const o = document.createElement('div');
    o.className = 'bg-dialog';
    o.innerHTML = `<div class="modal"><p>${esc(text)}</p><div class="row-btns"><button class="btn" data-r="0">${esc(no)}</button><button class="btn gold" data-r="1">${esc(yes)}</button></div></div>`;
    o.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-r]');
      if (!b) return;
      o.remove();
      resolve(b.dataset.r === '1');
    });
    document.body.appendChild(o);
  });
}

export function notice(text: string): Promise<void> {
  return ask(text, 'OK', '').then(() => undefined);
}

/** A short name to type (the same dialog as ask()). Resolves null on cancel. */
export function promptText(text: string, value = '', yes = 'Save', no = 'Cancel'): Promise<string | null> {
  return new Promise((resolve) => {
    const o = document.createElement('div');
    o.className = 'bg-dialog';
    o.innerHTML = `<div class="modal"><p>${esc(text)}</p><input class="dlg-in" maxlength="18" value="${esc(value)}"><div class="row-btns"><button class="btn" data-r="0">${esc(no)}</button><button class="btn gold" data-r="1">${esc(yes)}</button></div></div>`;
    const inp = o.querySelector('input')!;
    const done = (ok: boolean) => { o.remove(); resolve(ok ? inp.value.trim().slice(0, 18) || value : null); };
    o.addEventListener('click', (e) => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-r]'); if (b) done(b.dataset.r === '1'); });
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') done(true); if (e.key === 'Escape') done(false); e.stopPropagation(); });
    document.body.appendChild(o);
    setTimeout(() => inp.focus(), 50);
  });
}

/** One of a few named choices (the same dialog as ask()). Resolves the chosen key, or null on cancel. */
export function choose(text: string, options: { key: string; label: string; gold?: boolean }[], no = 'Cancel'): Promise<string | null> {
  return new Promise((resolve) => {
    const o = document.createElement('div');
    o.className = 'bg-dialog';
    o.innerHTML = `<div class="modal"><p>${esc(text)}</p><div class="row-btns">${options.map((x) => `<button class="btn ${x.gold ? 'gold' : ''}" data-r="${esc(x.key)}">${esc(x.label)}</button>`).join('')}${no ? `<button class="btn" data-r="">${esc(no)}</button>` : ''}</div></div>`;
    o.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-r]');
      if (!b) return;
      o.remove();
      resolve(b.dataset.r || null);
    });
    document.body.appendChild(o);
  });
}
