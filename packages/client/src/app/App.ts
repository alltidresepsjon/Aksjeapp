// Screen flow: title → campaign (briefing → chapter → report → safehouse, all in one persistent city) or Turf War.
//
// The campaign is one World (the city). It is saved whole under bg-city-v2; a copy taken when a chapter starts
// (bg-city-cp-v2) is what "Try again" goes back to. Old saves (bg-campaign-v1, bg-chapter-v1) are never changed:
// they can be moved into the city once, from the title screen.

import { cloudActive } from '../ui/cloud';
import { store } from '../ui/storage';
import { ask, notice } from '../ui/dialog';
import {
  CHAPTERS, DISTRICTS, SPEC_INFO, TURF_FAMILIES, WEAPONS, WEAPON_LIST, DIFFICULTY, XP_PER_LEVEL, BTYPES,
  activateChapter, campaignDays, canAdvance, carWhere, cityCrew, citySave, currentChapter, districtOfChapter, loadCity, migrateV1, newCity,
  personalize, settleChapter, toBriefing, toSafehouse,
  type CampaignSave, type CitySave, type CityReport, type Difficulty, type LobbyPlayer, type ServerMsg, type StatKey, type Layout, type Unit, type WeaponId, type World,
} from '@bg/shared';
import { Game, HELP_HTML } from './Game';
import { LocalSession } from '../session/LocalSession';
import { Net, NetSession } from '../session/NetSession';
import { audio } from '../audio/Audio';
import { loadArtPack } from '../render/artPack';
import { $, $$, el, esc, money, statIcons } from '../ui/dom';
import { packPortrait, portrait, stars, statStars } from '../ui/portraits';
import type { ArtPack } from '../render/artPack';

const FAME_KEY = 'bg-halloffame-v1';
interface FameEntry { name: string; family: string; difficulty: string; chapters: number; days: number; kills: number; lost: number; earned: number; score: number; date: string; won: boolean }
function readFame(): FameEntry[] { try { return JSON.parse(store.getItem(FAME_KEY) ?? '[]'); } catch { return []; } }

/** The running city, saved whole. */
export const CITY_KEY = 'bg-city-v2';
/** The city as it was when the current chapter started: "Try again" goes back here. */
export const CHECKPOINT_KEY = 'bg-city-cp-v2';
/** The old campaign format (read only: kept as it is). */
const V1_KEY = 'bg-campaign-v1';

function readJson<T>(k: string): T | null { try { return JSON.parse(store.getItem(k) ?? 'null'); } catch { return null; } }

export class App {
  /** The campaign city, while one is loaded. */
  world: World | null = null;
  game: Game | null = null;
  screen: HTMLElement;
  net: Net | null = null;
  /** The imported art, once loaded (portraits on the safehouse and briefing screens). */
  private pack: ArtPack | null = null;
  /** Set when a save could not be written (full storage): shown once, the last good save stays. */
  private saveTrouble = false;

  private names() { const c = this.world?.s.camp; return { heroFirst: c?.heroFirst ?? 'Nico', familyName: c?.familyName ?? 'Corrado' }; }
  private unitPort(u: Unit) {
    const key = u.hero ? 'nico' : u.rosterId ?? 'x';
    return packPortrait(this.pack, key, u.name, true) ?? portrait(u, '#3fbf8a');
  }

  /** Background picture for a screen, if one was imported. */
  private backdrop(name: string, dark = 0.8) {
    void loadArtPack().then((p) => {
      const url = p.ui(name);
      if (url) this.screen.style.backgroundImage = `linear-gradient(rgba(5,6,8,${dark - 0.25}), rgba(5,6,8,${dark})), url(${url})`;
    });
  }

  constructor(private root: HTMLElement) {
    // imported textures for panels, paper and buttons become CSS variables
    void loadArtPack().then((p) => {
      this.pack = p;
      const st = document.documentElement.style;
      for (const n of ['panel', 'paper', 'button']) { const u = p.ui(n); if (u) st.setProperty(`--ui-${n}`, `url(${new URL(u, location.href).href})`); }
      // painted stat icons replace the emoji (style.css .painted-stats .sic)
      let all = true;
      for (const n of ['muscle', 'aim', 'charm', 'stealth']) { const u = p.icon(n); if (u) st.setProperty(`--ic-${n}`, `url(${new URL(u, location.href).href})`); else all = false; }
      if (all) document.documentElement.classList.add('painted-stats');
    });
    this.screen = el('<div class="screen"></div>');
    root.appendChild(this.screen);
    this.screen.addEventListener('click', () => audio.unlock(), { capture: true });
    this.title();
  }

  // ---------- saving ----------
  /** Writes the city (and, when a chapter starts, the checkpoint). Returns a line for the player. */
  saveCity(checkpoint = false): string {
    const w = this.world;
    if (!w) return '';
    // the player's groups (and a paused plan) belong to this campaign; kept while no game screen is open
    if (this.game) this.ui = this.game.uiState();
    const data = JSON.stringify(citySave(w, this.game?.cameraState(), this.ui));
    const ok = store.trySet(CITY_KEY, data) && (!checkpoint || store.trySet(CHECKPOINT_KEY, data));
    if (!ok) {
      if (!this.saveTrouble) { this.saveTrouble = true; this.game?.toast('The browser storage is full. Your last good save is kept; free some space to save again.', true); }
      return 'Could not save: the browser storage is full. The last good save is kept.';
    }
    this.saveTrouble = false;
    return `Saved (${citySave(w).when}).`;
  }
  /** The player's UI arrangements of the loaded campaign (see Game.uiState). */
  private ui: unknown = undefined;
  private readCity(key = CITY_KEY): World | null {
    const raw = readJson<CitySave>(key);
    if (!raw || raw.v !== 2) return null;
    this.ui = raw.ui;
    try { return loadCity(raw); } catch (e) { console.warn('city save rejected', e); return null; }
  }

  private show(html: string, cls = '') {
    html = personalize(html, this.names());
    this.screen.className = 'screen ' + cls;
    this.screen.style.backgroundImage = '';
    this.screen.innerHTML = html;
    this.screen.style.display = 'flex';
    this.screen.scrollTop = 0;
    const art = this.screen.querySelector<HTMLElement>('[data-art]');
    this.fixPorts();
    if (art) void loadArtPack().then((pk) => { const u = pk.ui(art.dataset.art!); if (u) art.innerHTML = `<img src="${u}" alt="">`; else art.remove(); });
  }
  /** Portraits rendered before the art pack loaded get swapped for the painted ones. */
  private fixPorts() {
    void loadArtPack().then((pk) => {
      this.pack = pk;
      this.screen.querySelectorAll<HTMLImageElement>('img[data-rk]').forEach((img) => {
        const u = packPortrait(pk, img.dataset.rk!, img.dataset.rn ?? '', true);
        if (u && img.getAttribute('src') !== u) img.src = u;
      });
    });
  }
  private hide() { this.screen.style.display = 'none'; this.screen.innerHTML = ''; }

  // ---------- title ----------
  title() {
    this.game?.destroy();
    this.game = null;
    const saved = readJson<CitySave>(CITY_KEY);
    const camp = saved?.world?.s?.camp;
    const old = !saved ? readJson<CampaignSave>(V1_KEY) : null;
    let cont = '';
    if (camp) {
      const ch = CHAPTERS[Math.min(camp.chapter, CHAPTERS.length - 1)];
      const where = camp.phase === 'ended' ? 'The debt is paid' : camp.phase === 'mission' ? `Chapter ${ch.num}: ${esc(ch.title)} <small>(saved ${esc(saved!.when)})</small>` : `Before chapter ${ch.num}: ${esc(ch.title)}`;
      cont = `<button class="go" data-go="continue">Continue — ${where}</button>`;
    } else if (old && old.chapter < CHAPTERS.length) {
      cont = `<button class="go" data-go="migrate">Continue your campaign — Chapter ${CHAPTERS[old.chapter].num} <small>(moves into the new city)</small></button>`;
    }
    this.show(`<div class="box title">
      <h1>Bathtub Gin</h1><div class="sub">Blood Debt · Port Halloran, 1928</div>
      <div class="menu">
        ${cont}
        <button class="${cont ? 'btn big' : 'go'}" data-go="new">New campaign</button>
        <button class="btn big" data-go="turf">Turf War · online, 2–4 players</button>
        <button class="btn big" data-go="fame">Hall of Fame</button>
        <button class="btn big" data-go="help">How to play</button><button class="btn bd-main" data-bd-screen>Full screen</button>
      </div>
      ${!store.persistent && !cloudActive() ? '<p class="warn">This browser does not let the game save. Your progress is lost when you close the page.</p>' : ''}
      <p class="credits">An original game about Prohibition, family and revenge. Works on PC and mobile. <a href="#" data-go="credits">Credits</a></p>
    </div>`, 'title-screen');
    void loadArtPack().then((p) => {
      const bg = p.ui('title');
      if (bg) this.screen.style.backgroundImage = `linear-gradient(rgba(5,6,8,.35), rgba(5,6,8,.88)), url(${bg})`;
      const logo = p.ui('logo');
      const h1 = this.screen.querySelector('.title h1');
      if (logo && h1) {
        h1.outerHTML = `<img class="logo" src="${logo}" alt="Bathtub Gin">`;
        // the logo already says "Blood Debt"
        const sub = this.screen.querySelector('.title .sub');
        if (sub && /blood debt/i.test(sub.textContent ?? '')) sub.textContent = 'Port Halloran, 1928';
      }
    });
    this.screen.onclick = (e) => {
      const g = (e.target as HTMLElement).closest<HTMLElement>('[data-go]')?.dataset.go;
      if (g === 'continue') this.continueCity();
      if (g === 'migrate') this.migrate();
      if (g === 'new') { if (!camp && !old) this.pickDifficulty(); else void ask('Start a new campaign? Your current city will be replaced.', 'Start over').then((ok) => { if (ok) this.pickDifficulty(); }); }
      if (g === 'turf') { if (import.meta.env.VITE_STATIC) void notice('Turf War is played online against friends and needs the game server. In this test version you can play the whole campaign. To play Turf War, run the game with "npm run dev" (see the README).'); else this.turfMenu(); }
      if (g === 'help') this.helpScreen();
      if (g === 'credits') { e.preventDefault(); this.creditsScreen(); }
      if (g === 'fame') this.hallOfFame();
    };
  }
  /** Opens the saved city where it was left. */
  private continueCity() {
    const w = this.readCity();
    if (!w) { void notice('The saved city could not be read. If you have an older save, it is still there.'); return; }
    this.world = w;
    this.route();
  }
  /** Goes to the screen for the campaign's phase. */
  private route() {
    const c = this.world?.s.camp;
    if (!c) return this.title();
    if (c.phase === 'ended') return this.ending();
    if (c.phase === 'mission') return this.play(false);
    if (c.phase === 'report' && c.lastReport) return this.report(c.lastReport);
    if (c.phase === 'briefing' && !c.settled.length) return this.briefing();
    return this.safehouse();
  }
  private migrate() {
    const old = readJson<CampaignSave>(V1_KEY);
    if (!old) return this.title();
    try {
      const { world, notes } = migrateV1(old);
      this.ui = undefined;
      this.world = world;
      this.saveCity(true);
      void notice(`Your campaign has moved into the new, single Port Halloran. ${notes.join(' ')} The old save is kept untouched.`).then(() => this.route());
    } catch (e) { void notice('The old save could not be moved: ' + (e as Error).message); }
  }

  creditsScreen() {
    const row = (what: string, who: string, lic: string) => `<tr><td>${what}</td><td>${who}</td><td>${lic}</td></tr>`;
    this.show(`<div class="box credits-box"><h2>Credits</h2>
      <p>Bathtub Gin: Blood Debt is an original game. Story, code and design by its makers; pictures painted with AI image tools from our own descriptions.</p>
      <h3>Sound and music</h3>
      <p class="mute">All from OpenGameArt.org. Thank you to everyone who shares their work for free.</p>
      <table class="credits-table"><tr><th>Sound</th><th>From</th><th>Licence</th></tr>
        ${row('Shotgun and Tommy gun', '"Gunshot sounds" by Vincent Sevedge', 'CC-BY 3.0')}
        ${row('Revolver, pistols, rifle', '"Gunshots"', 'CC0')}
        ${row('Police siren', '"Sirens and alarm noise"', 'CC0')}
        ${row('Car engine', '"Car Engine Start 01"', 'CC0')}
        ${row('Day music', '"Ragtime Jazz" by tarush-singhal, "Catchy Swing" by doge', 'CC0')}
        ${row('Night music', '"Blues" by spring-spring', 'CC0')}
        ${row('Doors, punches, glass, crates, clicks, bell', '"100 CC0 SFX" by rubberduck', 'CC0')}
        ${row('Cash register', '"Bell dings/chimes" by pwl, "Coin drop" by vinrax', 'CC0')}
        ${row('Rain', '"Amb rain loop 1" by kresiek-the-furry', 'CC0')}
        ${row('Fire', '"Fire crackling" by antumdeluge', 'CC0')}
        ${row('Street', '"High traffic road sounds" by ignasd', 'CC0')}
        ${row('Night crickets', '"Crickets ambient noise (loopable)" by wolfgang', 'CC0')}
      </table>
      <p class="mute">CC-BY 3.0: creativecommons.org/licenses/by/3.0 · CC0: no rights reserved.</p>
      <button class="go" data-go="back">Back</button></div>`);
    this.screen.onclick = (e) => { if ((e.target as HTMLElement).closest('[data-go="back"]')) this.title(); };
  }
  helpScreen() {
    this.show(`<div class="box"><h2>How to play</h2>${HELP_HTML}<button class="go" data-go="back">Back</button></div>`);
    this.screen.onclick = (e) => { if ((e.target as HTMLElement).closest('[data-go="back"]')) this.title(); };
  }
  pickDifficulty() {
    const card = (d: Difficulty) => `<button class="pick diff ${d === 'normal' ? 'on' : ''}" data-diff="${d}"><b>${DIFFICULTY[d].name}</b><small>${esc(DIFFICULTY[d].desc)}</small></button>`;
    this.show(`<div class="box"><h2>A New Vendetta</h2><div class="sub">Who are you, and how hard is the city?</div>
      <div class="cols names"><label class="field">Your first name <input id="nm-first" maxlength="14" value="Nico"></label>
      <label class="field">Family name <input id="nm-fam" maxlength="14" value="Corrado"></label></div>
      <p class="mute small">The story follows your names: the son, the family and the bakery.</p>
      <div class="picks">${card('easy')}${card('normal')}${card('hard')}</div>
      <div class="row-btns"><button class="btn" data-go="back">Back</button></div></div>`);
    this.screen.onclick = (e) => {
      const t = e.target as HTMLElement;
      const d = t.closest<HTMLElement>('[data-diff]')?.dataset.diff as Difficulty | undefined;
      if (d) {
        const clean = (v: string, def: string) => (v.trim().replace(/[^\p{L}' -]/gu, '').slice(0, 14) || def).replace(/^./, (c) => c.toUpperCase());
        const first = clean((this.screen.querySelector('#nm-first') as HTMLInputElement).value, 'Nico');
        const fam = clean((this.screen.querySelector('#nm-fam') as HTMLInputElement).value, 'Corrado');
        // an unfinished campaign that got somewhere still makes the Hall of Fame
        const prev = this.readCity();
        if (prev?.s.camp && prev.s.camp.settled.length && !prev.s.camp.fame) { this.world = prev; this.recordFame(false); }
        store.removeItem(CHECKPOINT_KEY);
        this.ui = undefined;
        this.world = newCity(Date.now() % 1e9, d, first, fam, devRules());
        this.saveCity();
        this.intro();
      }
      if (t.closest('[data-go="back"]')) this.title();
    };
  }

  intro() {
    this.show(`<div class="box">
      <h1>Bathtub Gin</h1><div class="sub">Blood Debt · Port Halloran, 1928</div>
      <div class="story">Prohibition has turned the city into a gold rush for anyone willing to bleed for it. Three nights ago your father, Sal Corrado, was gunned down outside his bakery on Foundry Street. The police called it a robbery. You know better.<br><br>You are <b>Nico Corrado</b>. You have two loyal friends, a borrowed pistol and $600. Take back the neighbourhood, find the men who did this, and settle the debt.</div>
      <button class="go" data-go="next">Read the briefing</button></div>`);
    this.screen.onclick = (e) => { if ((e.target as HTMLElement).closest('[data-go="next"]')) this.briefing(); };
  }

  // ---------- safehouse (between chapters; the city clock is stopped) ----------
  safehouse(tab = 'crew') {
    const w = this.world!;
    const s = w.s, camp = s.camp!;
    const fam = s.families.P;
    toSafehouse(w);
    const next = currentChapter(w);
    if (!next) return this.ending();
    const cmd = (c: Parameters<World['command']>[1]) => { const err = w.command('P', c); if (err) void notice(err); this.saveCity(); this.safehouse(tab); };
    const crew = cityCrew(w);
    const status = (u: Unit) => u.loc === 'jail' ? '<span class="hot">In jail</span>' : u.loc === 'held' ? '<span class="hot">Held by rivals</span>' : u.loc === 'inside' ? `At ${esc(s.buildings[u.bld]?.name ?? 'a building')}` : u.loc === 'car' ? 'In a car' : `On ${esc(w.nearestStreet(u))}`;
    const roster = crew.map((u) => {
      const stats = u.sp > 0
        ? (['muscle', 'aim', 'charm', 'stealth'] as StatKey[]).map((k) => `<span class="st">${statIcons[k]}${stars(u.stats[k], k)}${u.stats[k] < 10 ? ` <button class="mini" data-sp="${u.id}" data-stat="${k}">+</button>` : ''}</span>`).join('')
        : statStars(u.stats);
      const guns = WEAPON_LIST.map((g) => `<option value="${g}" ${u.weapon === g ? 'selected' : ''}>${WEAPONS[g].name}${u.weapon === g ? '' : ` (${money(WEAPONS[g].price)})`}</option>`).join('');
      return `<div class="rcard ${u.hero ? 'hero' : ''}"><img class="rport" src="${this.unitPort(u)}" data-rk="${u.hero ? 'nico' : u.rosterId ?? 'x'}" data-rn="${esc(u.name)}" alt=""><div class="rtop"><b>${esc(u.name)}</b><span class="role">${esc(u.role)}${u.spec !== 'none' ? ' · ' + SPEC_INFO[u.spec].name : ''}</span></div>
        <div class="lvl">Level ${u.level} <div class="bars xp"><i style="width:${(100 * u.xp) / (u.level * XP_PER_LEVEL)}%"></i></div>${u.sp ? `<span class="gold">${u.sp} skill point${u.sp > 1 ? 's' : ''}</span>` : ''}</div>
        <div class="rstats">${stats}</div>
        <div class="mute small">${status(u)}</div>
        <div class="rfoot"><select data-gun="${u.id}">${guns}</select><span class="mute">${u.wage ? money(u.wage) + '/day' : 'family'} · ${u.kills} kills</span>${u.hero ? '' : `<button class="mini red" data-fire="${u.id}">Fire</button>`}</div></div>`;
    }).join('');
    const ads = s.ads.map((a) => `<div class="ad"><b>${esc(a.name)}</b> — <i>${esc(a.role)}</i><div>${esc(a.blurb)}</div><div class="s">${statStars(a.stats)}<br>${WEAPONS[a.weapon].name} · ${money(a.wage)}/day${a.spec !== 'none' ? `<br><i>${esc(SPEC_INFO[a.spec].ability)}</i>` : ''}</div><button data-hire="${a.id}" ${fam.money < a.fee ? 'disabled' : ''}>Hire for ${money(a.fee)}</button></div>`).join('');
    const cars = s.vehicles.filter((v) => !v.dead && v.fam === 'P').map((v) => `<div class="row"><div class="info"><b>${esc(v.name)}</b><div class="stats">${esc(carWhere(w, v))} · HP ${Math.ceil(v.hp)}/${v.maxHp}</div></div></div>`).join('') || '<p class="mute">No cars yet.</p>';
    const owned = s.buildings.filter((b) => b.owner === 'P' && b.type !== 'hq' && BTYPES[b.type].business);
    const byDistrict = DISTRICTS.map((d, i) => ({ d, n: owned.filter((b) => b.district === i).length })).filter((x) => x.n);
    const rep = camp.lastReport ? `<div class="report"><b>Last chapter:</b> ${camp.lastReport.earned >= 0 ? '+' : ''}${money(camp.lastReport.earned)} · ${camp.lastReport.levelUps.map((l) => `${esc(l.name)} reached level ${l.level}`).join(', ') || 'no level-ups'}${camp.lastReport.dead.length ? ` · Lost: ${camp.lastReport.dead.map(esc).join(', ')}` : ''}</div>` : '';
    this.show(`<div class="box wide safehouse">
      <h2>The Safehouse</h2><div class="sub">Back room of the Corrado bakery · Cash ${money(fam.money)} · ${owned.length} businesses${byDistrict.length ? ` (${byDistrict.map((x) => `${esc(x.d.name)} ${x.n}`).join(', ')})` : ''}</div>${rep}
      <div class="diffrow">Difficulty: ${(['easy', 'normal', 'hard'] as Difficulty[]).map((d) => `<button class="mini ${w.difficulty === d ? 'gold-btn' : ''}" data-setdiff="${d}">${DIFFICULTY[d].name}</button>`).join('')}</div>
      <nav class="tabs2">${['crew', 'herald', 'garage'].map((t) => `<button data-tab="${t}" class="${t === tab ? 'on' : ''}">${t === 'crew' ? 'Crew' : t === 'herald' ? 'The Herald' : 'Cars'}</button>`).join('')}</nav>
      <div class="tabbody">${tab === 'crew' ? `<div class="rgrid">${roster}</div><p class="hint">Everyone stays in the city between chapters, where you left them. Spend skill points, change weapons and let people go here.</p>` : tab === 'herald' ? `<div class="paper"><div class="mast"><h2>Help Wanted</h2><small>The Halloran Herald · classifieds</small></div>${ads || '<p>No ads today.</p>'}</div><p class="hint">New people turn up at the bakery.</p>` : `<h4>Your cars</h4>${cars}<p class="hint">Cars stay where you parked them. Buy more at any garage in the city.</p>`}</div>
      <div class="row-btns"><button class="btn" data-go="title">Title screen</button><button class="go" data-go="brief">Next: Chapter ${next.num} — ${esc(next.title)}</button></div></div>`, 'scroll');
    this.backdrop('safehouse');
    this.screen.onclick = (e) => {
      const t = e.target as HTMLElement;
      const d = (k: string) => t.closest<HTMLElement>(`[data-${k}]`)?.dataset[k];
      if (d('tab')) return this.safehouse(d('tab'));
      if (d('setdiff')) return cmd({ c: 'difficulty', level: d('setdiff') as Difficulty });
      if (d('go') === 'title') return this.title();
      if (d('go') === 'brief') { toBriefing(w); this.saveCity(); return this.briefing(); }
      const sp = d('sp');
      if (sp) return cmd({ c: 'skill', unit: +sp, stat: t.closest<HTMLElement>('[data-stat]')!.dataset.stat as StatKey });
      const fire = d('fire');
      if (fire) { void ask('Let them go for good?', 'Fire').then((ok) => { if (ok) cmd({ c: 'fire', unit: +fire }); }); return; }
      const hire = d('hire');
      if (hire) return cmd({ c: 'hire', ad: hire });
    };
    $$<HTMLSelectElement>('select[data-gun]', this.screen).forEach((sel) => sel.onchange = () => cmd({ c: 'equip', unit: +sel.dataset.gun!, weapon: sel.value as WeaponId }));
  }

  // ---------- briefing ----------
  briefing() {
    const w = this.world!;
    const c = currentChapter(w);
    if (!c) return this.ending();
    const camp = w.s.camp!;
    const fresh = !camp.started.includes(c.id);
    const di = districtOfChapter(c.id);
    const opens = fresh && !(((w.s.open ?? 0) >> di) & 1);
    const crew = cityCrew(w).filter((u) => u.loc !== 'held');
    const free = crew.filter((u) => u.loc !== 'jail');
    const cars = w.s.vehicles.filter((v) => !v.dead && v.fam === 'P');
    this.show(`<div class="box wide briefing">
      <div class="paper brief"><div class="mast"><small>Chapter ${c.num} of ${CHAPTERS.length} · ${esc(DISTRICTS[di].name)}</small><h2>${esc(c.title)}</h2></div>
      <div class="brief-art" data-art="briefing-${c.id}"></div>
      ${c.briefing.map((p) => `<p>${esc(p)}</p>`).join('')}
      <div class="adsHead">Objectives</div><ul>${c.objectives.map((o) => `<li>${esc(o.text)}</li>`).join('')}</ul>
      <p class="small">💡 ${esc(c.tip)}</p></div>
      ${opens ? `<p class="gold">${esc(DISTRICTS[di].name)} opens on the city map. Everything you hold elsewhere stays yours and keeps earning.</p>` : ''}
      <h3>Your family <span class="mute">${free.length} free${crew.length > free.length ? `, ${crew.length - free.length} in jail` : ''}</span></h3>
      <div class="picks">${crew.map((u) => `<div class="pick on ${u.hero ? 'locked' : ''}"><img class="pport" src="${this.unitPort(u)}" data-rk="${u.hero ? 'nico' : u.rosterId ?? 'x'}" data-rn="${esc(u.name)}" alt=""><b>${esc(u.name)}</b><small>${esc(u.role)}${u.spec !== 'none' ? ' · ' + SPEC_INFO[u.spec].name : ''} · L${u.level}</small><small>${statStars(u.stats)}</small><small>${WEAPONS[u.weapon].name}${u.loc === 'jail' ? ' · in jail' : ''}</small></div>`).join('')}</div>
      <p class="mute">Cash: ${money(w.s.families.P.money)} · Cars: ${cars.length ? cars.map((v) => esc(v.name)).join(', ') : 'none'}${c.gift.length && fresh ? ` · A gift waits at the bakery: ${c.gift.length} car${c.gift.length > 1 ? 's' : ''}` : ''}. Everyone stays where you left them; you can hire more during the chapter.</p>
      <div class="row-btns">${camp.settled.length ? '<button class="btn" data-go="safe">Back to the safehouse</button>' : '<button class="btn" data-go="title">Title screen</button>'}<button class="go" data-go="start">Start chapter</button></div></div>`, 'scroll');
    this.screen.onclick = (e) => {
      const g = (e.target as HTMLElement).closest<HTMLElement>('[data-go]')?.dataset.go;
      if (g === 'safe') this.safehouse();
      if (g === 'title') this.title();
      if (g === 'start') {
        activateChapter(w);
        this.saveCity(true);
        this.play(opens && c.num > 1 ? di : -1);
      }
    };
  }

  // ---------- a chapter in the running city ----------
  /** `reveal`: a district that just opened (the camera shows it first); `fresh` false = resuming a save. */
  play(reveal: number | false) {
    const w = this.world!;
    const c = currentChapter(w)!;
    this.hide();
    const saved = readJson<CitySave>(CITY_KEY);
    // autosave: every half minute, and whenever the tab or app goes to the background or closes
    // (a phone can kill a backgrounded browser without warning)
    const autosave = () => { if (this.game && !w.s.result) this.saveCity(); };
    const onHide = () => { if (document.visibilityState === 'hidden') autosave(); };
    const timer = window.setInterval(autosave, 30000);
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', autosave);
    const stopAutosave = () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', autosave);
    };
    const sess = new LocalSession(w);
    const names = this.names();
    this.game = new Game(this.root, sess, {
      title: `Chapter ${c.num}: ${c.title}`, subtitle: DISTRICTS[districtOfChapter(c.id)].name, tip: c.tip, quitLabel: 'Save & quit',
      onSave: () => (w.s.result ? '' : this.saveCity()),
      names: (t: string) => personalize(t, names),
      city: { reveal: typeof reveal === 'number' && reveal >= 0 ? reveal : undefined, cam: reveal === false ? saved?.cam : undefined, advance: () => canAdvance(w), ui: this.ui },
      onQuit: () => { if (!w.s.result) this.saveCity(); stopAutosave(); this.game?.destroy(); this.game = null; this.world = null; this.title(); },
      onEnd: (won, text) => {
        stopAutosave();
        if (won) {
          // pay out once, save the new state, then show the report
          const rep = settleChapter(w);
          this.saveCity();
          this.game?.destroy(); this.game = null;
          this.report(rep);
        } else {
          this.game?.destroy(); this.game = null;
          this.lost(text);
        }
      },
    });
    void this.game.start();
  }

  report(rep: CityReport) {
    const w = this.world!;
    const camp = w.s.camp!;
    const c = CHAPTERS.find((x) => x.id === rep.chapter)!;
    const last = camp.phase === 'ended';
    this.show(`<div class="box">
      <h1>${last ? 'Debt Paid' : 'Chapter Complete'}</h1>
      <div class="sub">Chapter ${c.num}: ${esc(c.title)}</div>
      ${rep.headlines?.length ? `<div class="headline"><small>The Halloran Herald · next morning</small>${rep.headlines.map((h) => `<b>${esc(h)}</b>`).join('')}${rep.skipped?.length ? `<small>${rep.skipped.map(esc).join(' · ')}</small>` : ''}</div>` : ''}
      <div class="story">${esc((c.id === 'c4' && camp.deal?.mick === 'left' ? OUTRO_LEFT : OUTRO[c.id]) ?? rep.text)}</div>
      <ul><li>Cash: ${money(rep.money)} (${rep.earned >= 0 ? '+' : ''}${money(rep.earned)} during the chapter, ${money(rep.reward)} from friends of the family${rep.repaid ? `, ${money(rep.repaid)} of it paid back to Uncle Tommaso` : ''})</li>
        <li>${rep.businesses} propert${rep.businesses === 1 ? 'y' : 'ies'} · ${money(rep.perDay)} gross · ${money(rep.wages ?? 0)} wages · <b>${money(rep.net ?? rep.perDay)} net a day</b> <small class="mute">(estimated)</small></li>
        ${(rep.notes ?? []).map((n) => `<li class="gold">${esc(n)}</li>`).join('')}
        <li>${rep.crew} people · ${rep.cars} car${rep.cars === 1 ? '' : 's'}</li>
        ${rep.xp.map((x) => `<li>${esc(x.name)}: +${x.xp} XP${rep.levelUps.find((l) => l.name === x.name) ? ` — <b class="gold">level ${rep.levelUps.find((l) => l.name === x.name)!.level}!</b>` : ''}</li>`).join('')}
        ${rep.dead.length ? `<li class="hot">Buried: ${rep.dead.map(esc).join(', ')}</li>` : ''}
        ${rep.hired.length ? `<li>Joined the family: ${rep.hired.map(esc).join(', ')}</li>` : ''}</ul>
      <div class="row-btns"><button class="go" data-go="next">${last ? 'Epilogue' : 'To the safehouse'}</button></div></div>`);
    this.backdrop('win', 0.85);
    this.screen.onclick = (e) => {
      const g = (e.target as HTMLElement).closest<HTMLElement>('[data-go]')?.dataset.go;
      if (g === 'next') { if (last) this.ending(); else { toSafehouse(w); this.saveCity(); this.safehouse(); } }
    };
  }

  /** A lost chapter: try again from where it started, or go back to the last save. */
  lost(text: string) {
    const c = currentChapter(this.world!)!;
    const hasCp = !!readJson<CitySave>(CHECKPOINT_KEY);
    this.show(`<div class="box">
      <h1>The End</h1>
      <div class="sub">Chapter ${c.num}: ${esc(c.title)}</div>
      <div class="story">${esc(text)}</div>
      <p class="mute">Try again puts the city back the way it was when the chapter began. Load last save goes back to the latest save before this happened.</p>
      <div class="row-btns"><button class="btn" data-go="title">Title screen</button><button class="btn" data-go="load">Load last save</button>${hasCp ? '<button class="go" data-go="retry">Try again</button>' : ''}</div></div>`);
    this.backdrop('lose', 0.85);
    this.screen.onclick = (e) => {
      const g = (e.target as HTMLElement).closest<HTMLElement>('[data-go]')?.dataset.go;
      if (g === 'title') { this.world = null; this.title(); }
      if (g === 'load') this.continueCity();
      if (g === 'retry') {
        const w = this.readCity(CHECKPOINT_KEY);
        if (!w) { void notice('The chapter start could not be read.'); return; }
        this.world = w;
        this.saveCity();
        this.play(-1);
      }
    };
  }

  /** Puts the current campaign into the Hall of Fame (once per campaign). */
  recordFame(won: boolean) {
    const w = this.world;
    const camp = w?.s.camp;
    if (!w || !camp || camp.fame) return;
    const st = { ...camp.stats, days: Math.max(camp.stats.days, campaignDays(w)) };
    const mult = w.difficulty === 'easy' ? 0.8 : w.difficulty === 'hard' ? 1.3 : 1;
    const chapters = camp.settled.length;
    const score = Math.round((chapters * 1000 + st.earned / 5 + st.kills * 15 - st.lost * 60 - st.days * 5 + (won ? 2000 : 0)) * mult);
    const list = readFame();
    list.push({ name: w.s.units.find((u) => u.hero && u.fam === 'P')?.name ?? 'Nico Corrado', family: camp.familyName ?? 'Corrado', difficulty: DIFFICULTY[w.difficulty].name, chapters, days: st.days, kills: st.kills, lost: st.lost, earned: st.earned, score, date: new Date().toISOString().slice(0, 10), won });
    list.sort((a, b) => b.score - a.score);
    store.setItem(FAME_KEY, JSON.stringify(list.slice(0, 10)));
    camp.fame = true;
    this.saveCity();
  }
  hallOfFame() {
    const list = readFame();
    const rows = list.map((e, i) => `<tr class="${e.won ? 'won' : ''}"><td>${i + 1}</td><td><b>${esc(e.name)}</b><br><small class="mute">${esc(e.family)} family · ${esc(e.difficulty)} · ${esc(e.date)}</small></td><td>${e.won ? 'Debt paid' : `${e.chapters}/7 chapters`}</td><td>${e.days} days</td><td>${e.kills}</td><td>${money(e.earned)}</td><td class="score">${e.score.toLocaleString('en-US')}</td></tr>`).join('');
    this.show(`<div class="box wide"><h2>Hall of Fame</h2><div class="sub">The names Port Halloran remembers</div>
      ${list.length ? `<table class="fame"><tr><th>#</th><th>Boss</th><th>Reached</th><th>Time</th><th>Kills</th><th>Earned</th><th>Score</th></tr>${rows}</table>` : '<p class="center mute">No legends yet. Finish a campaign (or start a new one after a few chapters) to make the list.</p>'}
      <p class="mute small center">Score: chapters, money earned and enemies dropped count up; lost men and slow days count down. Hard ×1.3, easy ×0.8.</p>
      <button class="go" data-go="back">Back</button></div>`);
    this.screen.onclick = (e) => { if ((e.target as HTMLElement).closest('[data-go="back"]')) this.title(); };
  }

  ending() {
    this.recordFame(true);
    this.show(`<div class="box"><h1>Debt Paid</h1><div class="sub">Port Halloran has a new name to fear</div>
      <div class="story">Victor Kessler's chair is empty and his books are yours. On Foundry Street the bakery lights come back on, and the first loaf of the morning goes to the barber who talked.<br><br>Nobody calls it a robbery anymore.</div>
      <div class="row-btns"><button class="btn" data-go="title">Title screen</button><button class="go" data-go="turf">Play Turf War</button></div></div>`);
    this.backdrop('win', 0.85);
    this.screen.onclick = (e) => {
      const g = (e.target as HTMLElement).closest<HTMLElement>('[data-go]')?.dataset.go;
      if (g === 'title') this.title();
      if (g === 'turf') { if (import.meta.env.VITE_STATIC) void notice('Turf War needs the game server.'); else this.turfMenu(); }
    };
  }

  // ---------- Turf War ----------
  turfMenu(err = '') {
    const name = store.getItem('bg-name') ?? '';
    const code = new URLSearchParams(location.search).get('room') ?? '';
    this.show(`<div class="box"><h2>Turf War</h2><div class="sub">2–4 families, one city, real time</div>
      <p>Every player runs a family with a Don, three gangsters and a car. Take businesses, open rackets, and knock out your rivals by taking their headquarters or killing their Don. You only see what your own people can see.</p>
      ${err ? `<p class="hot">${esc(err)}</p>` : ''}
      <label class="field">Your name <input id="tw-name" maxlength="16" value="${esc(name)}" placeholder="e.g. Rosa"></label>
      <div class="cols"><div><h4>New room</h4>
        <label class="field">AI families <select id="tw-ai"><option value="0">0</option><option value="1" selected>1</option><option value="2">2</option><option value="3">3</option></select></label>
        <label class="field">Length <select id="tw-days"><option value="5">5 days (short)</option><option value="8" selected>8 days</option><option value="12">12 days</option></select></label>
        <button class="go" data-go="create">Create room</button></div>
        <div><h4>Join a room</h4><label class="field">Room code <input id="tw-code" maxlength="5" value="${esc(code)}" placeholder="ABCD" style="text-transform:uppercase"></label><button class="go" data-go="join">Join</button></div></div>
      <p class="mute small">Needs the game server running (npm run dev starts it). Share the room code or the link with your friends.</p>
      <button class="btn" data-go="back">Back</button></div>`);
    this.screen.onclick = async (e) => {
      const g = (e.target as HTMLElement).closest<HTMLElement>('[data-go]')?.dataset.go;
      if (g === 'back') { this.net?.close(); this.net = null; return this.title(); }
      if (g !== 'create' && g !== 'join') return;
      const nm = ($('#tw-name', this.screen) as HTMLInputElement).value.trim() || 'Boss';
      store.setItem('bg-name', nm);
      try {
        if (!this.net) { this.net = new Net(); await this.net.connect(nm); this.net.on((m) => this.onNet(m)); }
        if (g === 'create') this.net.send({ t: 'create', ai: +($('#tw-ai', this.screen) as HTMLSelectElement).value, days: +($('#tw-days', this.screen) as HTMLSelectElement).value });
        else this.net.send({ t: 'join', code: ($('#tw-code', this.screen) as HTMLInputElement).value.trim().toUpperCase() });
      } catch (er) { this.net = null; this.turfMenu((er as Error).message); }
    };
  }
  private lobbyState: { code: string; players: LobbyPlayer[]; ai: number; days: number } | null = null;
  private onNet(m: ServerMsg) {
    if (m.t === 'lobby' && !this.game) { this.lobbyState = m; if (!m.started) this.lobby(); }
    else if (m.t === 'error' && !this.game) this.turfMenu(m.text);
    else if (m.t === 'start') this.startTurf(m.fam, m.layout, m.startHour);
    else if (m.t === 'chat' && this.game) this.game.toast(`${m.from}: ${m.text}`, false, undefined, true);
    else if (m.t === 'votes' && this.game && (m.pause.length || m.skip.length)) this.game.toast(`Votes — pause: ${m.pause.length}/${m.need}, skip: ${m.skip.length}/${m.need}`);
  }
  private lobby() {
    const L = this.lobbyState!;
    const me = L.players.find((p) => p.id === this.net!.id);
    const host = me?.host;
    const link = `${location.origin}${location.pathname}?room=${L.code}`;
    this.show(`<div class="box"><h2>Room ${esc(L.code)}</h2><div class="sub">Turf War lobby</div>
      <p class="mute">Invite link: <a href="${esc(link)}">${esc(link)}</a></p>
      <div class="lobby">${L.players.map((p) => { const f = TURF_FAMILIES.find((x) => x.id === p.fam)!; return `<div class="row"><div class="dot" style="background:${f.color}"></div><div class="info"><b>${esc(p.name)}</b>${p.host ? ' <span class="gold">host</span>' : ''}${p.connected ? '' : ' <span class="hot">(offline)</span>'}<div class="stats">${esc(f.name)}</div></div></div>`; }).join('')}
      ${Array.from({ length: L.ai }, (_, i) => { const f = TURF_FAMILIES[L.players.length + i]; return f ? `<div class="row"><div class="dot" style="background:${f.color}"></div><div class="info"><b>${esc(f.name)}</b> <span class="mute">AI</span></div></div>` : ''; }).join('')}</div>
      <p class="mute">${L.players.length + L.ai} of 4 families · ${L.days} days</p>
      <div class="row-btns"><button class="btn" data-go="leave">Leave</button>${host ? `<button class="go" data-go="start" ${L.players.length + L.ai < 2 ? 'disabled' : ''}>Start the war</button>` : '<span class="mute">Waiting for the host to start…</span>'}</div></div>`);
    this.backdrop('lobby');
    this.screen.onclick = (e) => {
      const g = (e.target as HTMLElement).closest<HTMLElement>('[data-go]')?.dataset.go;
      if (g === 'start') this.net!.send({ t: 'start' });
      if (g === 'leave') { this.net!.send({ t: 'leave' }); this.net!.close(); this.net = null; this.turfMenu(); }
    };
  }
  private startTurf(fam: string, layout: Layout, startHour: number) {
    if (this.game) return;
    this.hide();
    const sess = new NetSession(this.net!, fam, layout, startHour);
    sess.onError = (t) => this.game?.toast(t, false);
    const f = TURF_FAMILIES.find((x) => x.id === fam)!;
    this.game = new Game(this.root, sess, {
      title: 'Turf War', subtitle: `You are the ${f.name}`, quitLabel: 'Leave the match',
      onQuit: () => { this.net?.send({ t: 'leave' }); this.net?.close(); this.net = null; this.title(); },
      onEnd: (won, text) => {
        this.game?.destroy();
        this.game = null;
        this.show(`<div class="box"><h1>${won ? 'The City Is Yours' : 'Defeat'}</h1><div class="story">${esc(text)}</div><div class="row-btns"><button class="go" data-go="title">Title screen</button></div></div>`);
        this.net?.close(); this.net = null;
        this.screen.onclick = (e) => { if ((e.target as HTMLElement).closest('[data-go]')) this.title(); };
      },
    });
    void this.game.start();
  }
}

/** Chapter 4 when Mick was let go instead (campaign rules 2). */
const OUTRO_LEFT = 'Mick Doyle left with one bag and no goodbyes. In the room he left behind: a crisp Kessler banknote, folded twice.';
const OUTRO: Record<string, string> = {
  c1: 'By morning the Doyle men were limping back to Kettle Street. The shopkeepers on Foundry Street lit candles for Sal, and they paid his son.',
  c2: 'Petey Sullivan cried, then talked. The man who fired the shots that night was Mick Doyle.',
  c3: 'The gin flows, the money comes in, and the Kessler trucks give your corner a wide berth. Now you can afford a war.',
  c4: 'Mick Doyle took a long time to fall. In his coat pocket: a crisp Kessler banknote, folded twice.',
  c5: 'Doyle Hall is quiet. In the safe, under the cash, a ledger in a neat hand: "$2,000 — V.K. — for the baker."',
  c6: 'Dot Okafor is free, Kessler\'s money sits in your cellar, and Kessler knows exactly who took it. He is coming.',
  c7: 'Victor Kessler\'s chair is empty and his books are yours. On Foundry Street the bakery lights come back on.',
};

/** Developer switch for comparing versions: ?rules=1 starts a new campaign with the original chapter 3 and 4 goals. */
function devRules(): number {
  const r = Number(new URLSearchParams(location.search).get('rules'));
  return r === 1 ? 1 : 2;
}
