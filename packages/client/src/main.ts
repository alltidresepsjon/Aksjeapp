import '@fontsource/limelight/400.css';
import '@fontsource/libre-franklin/400.css';
import '@fontsource/libre-franklin/600.css';
import '@fontsource/libre-franklin/700.css';
import '@fontsource/libre-franklin/800.css';
import '@fontsource/old-standard-tt/400.css';
import '@fontsource/old-standard-tt/400-italic.css';
import '@fontsource/old-standard-tt/700.css';
import './style.css';
import { App } from './app/App';
import { initCloud } from './ui/cloud';
import { installFastTap } from './ui/fastTap';
import { installDisplay } from './ui/display';
import { loadArtPack, onArtProgress } from './render/artPack';

/** The loading screen: title, a gold bar and what is being loaded, until the city's pictures are in. */
function loadingScreen() {
  const el = document.createElement('div');
  el.id = 'loading';
  el.innerHTML = `<div class="ld-box"><div class="ld-title">Bathtub Gin</div><div class="ld-sub">Blood Debt</div>
    <div class="ld-bar"><i></i></div><div class="ld-what">Opening the speakeasy…</div></div>`;
  document.body.appendChild(el);
  const bar = el.querySelector<HTMLElement>('.ld-bar i')!, what = el.querySelector<HTMLElement>('.ld-what')!;
  const lines = ['Pouring the gin…', 'Paying off the precinct…', 'Polishing the Tommy guns…', 'Waking the city…'];
  let shown = 0;
  return {
    set(frac: number, text?: string) {
      shown = Math.max(shown, frac);
      bar.style.width = `${Math.round(shown * 100)}%`;
      what.textContent = text ?? `${lines[Math.min(lines.length - 1, Math.floor(shown * lines.length))]} ${Math.round(shown * 100)}%`;
    },
    done() { el.classList.add('out'); setTimeout(() => el.remove(), 450); },
  };
}

async function boot() {
  installFastTap();
  installDisplay();
  const ld = loadingScreen();
  ld.set(0.02, 'Opening the speakeasy…');
  // building signs are painted onto canvases, so the fonts must be ready first
  try {
    await Promise.all([
      document.fonts.load('800 10px "Libre Franklin"'),
      document.fonts.load('700 10px "Libre Franklin"'),
      document.fonts.load('400 10px "Limelight"'),
      document.fonts.load('400 10px "Old Standard TT"'),
    ]);
  } catch { /* fall back to system fonts */ }
  ld.set(0.08, 'Fetching your saved game…');
  // saves kept by the page host (when published as an artifact) arrive before the title screen
  await initCloud();
  // the city's pictures: the bar follows the files as they arrive
  const off = onArtProgress((d, t) => { if (t) ld.set(0.1 + 0.9 * (d / t)); });
  await loadArtPack();
  off();
  ld.set(1, 'Ready.');
  const root = document.getElementById('app')!;
  const app = new App(root);
  (window as unknown as { bg: App }).bg = app;
  ld.done();
}
void boot();
