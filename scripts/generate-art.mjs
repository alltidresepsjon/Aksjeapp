// Makes game pictures with the OpenAI image API, using the prompts in docs/grafikk-prompter.md
// and the angle templates in docs/maler/. The pictures land in art-gen/ for checking;
// move the good ones to art-inbox/ and run `npm run art`.
//   npm run art:gen -- building-bank-6-1 building-church-6-1
//   npm run art:gen -- --list            (shows every file name with a prompt)
// Options: --model gpt-image-2  --quality high|medium|low  --n 2 (versions per picture)
// The key: OPENAI_API_KEY, or a key the network proxy adds (then any placeholder value works).
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 ? args.splice(i, 2)[1] : d; };
const model = opt('model', 'gpt-image-2');
const quality = opt('quality', 'high');
const n = Number(opt('n', '1'));
const redo = args.includes('--redo');
if (redo) args.splice(args.indexOf('--redo'), 1);
const out = join(root, 'art-gen');
await mkdir(out, { recursive: true });

const doc = await readFile(join(root, 'docs/grafikk-prompter.md'), 'utf8');
const style = doc.split('## 1. Stilbeskrivelse')[1].split('```')[1].trim();
const quote = (re) => (doc.match(re) ?? [])[1] ?? '';
const housePrefix = quote(/hver huprompt:\n> \*(.+?)\*/);
const personPrefix = quote(/hver figurprompt:\n> \*(.+?)\*/);
const carPrefix = quote(/hver bilprompt:\n> \*(.+?)\*/);
const propPrefix = quote(/hver gjenstandsprompt:\n> \*(.+?)\*/);
const texturePrefix = quote(/hver teksturprompt:\n> \*(.+?)\*/);
const iconPrefix = quote(/Felles setning til alle ikonene:\n> \*(.+?)\*/);
const portraitPrefix = quote(/Felles setning:\n> \*(.+?)\*/);
// menu pictures and portraits: the painting style without the sprite camera rules
const paintStyle = `${style.split('CAMERA')[0].trim()}\n\nThis picture is a painting for the game's menus, not a game sprite: ignore any isometric camera rules and use a cinematic painted composition. Do not paint any readable words, names or numbers on signs, windows or newspapers (blank or illegible signage only).`;
// every table row of the form | `file.png` | prompt |
const prompts = new Map();
// (ui rows have an extra format column first: | `ui-x.png` | 16:9 | prompt |)
for (const m of doc.matchAll(/^\| `([\w-]+)\.png` \| (.+?) \|\s*$/gm)) prompts.set(m[1], m[1].startsWith('ui-') && m[2].includes(' | ') ? m[2].slice(m[2].indexOf(' | ') + 3) : m[2]);

if (args.includes('--list') || !args.length) {
  console.log([...prompts.keys()].join('\n'));
  process.exit(0);
}

/** Which template fits: low (1–2 storeys), middle (3–4) or high (5+). Cars and people have their own. */
function template(name, prompt) {
  if (/^car-.+-(down|up|side)$/.test(name)) return null;
  if (name.startsWith('car-')) return 'mal-bil.png';
  if (name.startsWith('person-')) return 'mal-figur.png';
  if (!name.startsWith('building-')) return null;
  const words = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8 };
  const m = prompt.match(/(\d+|one|two|three|four|five|six|seven|eight)[- ]stor(?:e)?y/i);
  const floors = m ? (words[m[1].toLowerCase()] ?? Number(m[1])) : 3;
  return floors <= 2 ? 'mal-hus-lav.png' : floors <= 4 ? 'mal-hus-middels.png' : 'mal-hus-hoyt.png';
}

const key = process.env.OPENAI_API_KEY ?? 'proxy-injected';
for (const name of args) {
  // person-<x>-back: the same character seen from behind, drawn from the front sheet in art-gen/
  const backOf = /^person-.+-back$/.test(name) ? name.replace(/-back$/, '') : null;
  const p = prompts.get((backOf ?? name).replace(/\.png$/, ''));
  if (!p) { console.log(`  ✗ ${name}: no prompt in docs/grafikk-prompter.md`); continue; }
  const tpl = template(name, p);
  const backPrefix = 'A character sprite sheet of the SAME character SEEN FROM BEHIND, drawn four times side by side in a single row, evenly spaced, all the same size, all turned three-quarters AWAY from the viewer towards the TOP-LEFT (we see the back and a little of the right side, no face): (1) standing still, feet together; (2) mid-stride walking away: LEFT leg forward and RIGHT leg trailing, legs clearly apart; (3) mid-stride: RIGHT leg forward and LEFT leg trailing, the mirror opposite of pose 2; (4) aiming the weapon up-left, away from the viewer (unarmed people instead cower with arms up). Full body, feet on the same baseline, same size and proportions as the attached front sheet. Strict isometric view, no perspective.';
  const extra = backOf ? `\n\n${backPrefix}` : name.startsWith('building-') ? `\n\n${housePrefix}` : name.startsWith('person-') ? `\n\n${personPrefix}` : name.startsWith('car-') ? `\n\n${carPrefix}` : name.startsWith('prop-') ? `\n\n${propPrefix}` : name.startsWith('texture-') ? `\n\n${texturePrefix}` : '';
  // sheets of four poses and cars are wide pictures
  const size = /^(person|car)-/.test(name) || /^ui-(title|safehouse|win|lose|lobby|briefing|button)/.test(name) || name === 'prop-pavilion' || name === 'prop-motorboat' ? '1536x1024' : /^prop-(lamp|clock|tree|ferris|statue)/.test(name) ? '1024x1536' : '1024x1024';
  // the rear view of a car is drawn from its front view so both show the same car
  // (as are the straight-on and side views used while a car turns)
  const front = /^car-.+-(rear|down|up|side)$/.test(name) ? join(out, name.replace(/-(rear|down|up|side)$/, '-front') + '.png') : null;
  const hasFront = front && (await readFile(front).then(() => true, () => false));
  // a fallen figure is drawn from the standing sheet of the same person
  const fallenOf = /^prop-fallen-(.+)$/.exec(name)?.[1];
  const exists = (f) => readFile(f).then(() => true, () => false);
  const fallenRef = fallenOf ? ([join(out, `person-${fallenOf}-1.png`), join(out, `person-${fallenOf}.png`)]) : [];
  const standing = fallenRef.length ? ((await exists(fallenRef[0])) ? fallenRef[0] : (await exists(fallenRef[1])) ? fallenRef[1] : null) : null;
  const plainBg = (/^(building|person|car|icon|prop)-/.test(name) || name === 'ui-logo') && !/image-1/.test(model)
    ? '\n\nBACKGROUND: solid flat pure white (#FFFFFF) everywhere around the object. Do NOT draw a grey-and-white checkerboard or any transparency pattern.'
    : '';
  const prompt = name.startsWith('icon-')
    ? `${paintStyle}\n\nNow draw: ${iconPrefix.replace(/transparent background, /, '')} Motif: ${p}.${plainBg}`
    : name.startsWith('portrait-') || name === 'ui-tommaso'
    ? `${paintStyle}\n\nNow draw: ${portraitPrefix} ${p}`
    : name.startsWith('ui-')
    ? `${paintStyle}\n\nNow draw: ${p}`
    : name.startsWith('texture-')
    ? `Game texture for a painted 1928 seaside city: soft painterly brushwork, muted warm colours, subtle film grain.\n\nNow draw: ${p}${extra}`
    : `${style}\n\nNow draw: ${p}${extra}${plainBg}`;
  // gpt-image-1 can make a transparent background; newer models draw on plain white, which `npm run art` removes
  const transparent = /image-1/.test(model) && /^(building|person|car|icon)-/.test(name);
  let res;
  if (tpl || hasFront || standing) {
    const form = new FormData();
    form.append('model', model);
    form.append('prompt', prompt);
    form.append('n', String(n));
    form.append('size', size);
    form.append('quality', quality);
    if (transparent) form.append('background', 'transparent');
    if (tpl) form.append('image[]', new Blob([await readFile(join(root, 'docs/maler', tpl))], { type: 'image/png' }), tpl);
    // --redo: draw the same character (or object) again from the picture made last time
    const prev = join(out, name + '.png');
    if (redo && !hasFront && (await readFile(prev).then(() => true, () => false))) {
      form.append('image[]', new Blob([await readFile(prev)], { type: 'image/png' }), 'previous.png');
      form.set('prompt', prompt + '\n\nThe second attached image is an earlier version: keep exactly the same character, clothes, colours and size, but follow the pose instructions above precisely.');
    }
    if (backOf) {
      const fsheet = join(out, backOf + '.png');
      form.append('image[]', new Blob([await readFile(fsheet)], { type: 'image/png' }), 'front-sheet.png');
      form.set('prompt', prompt + '\n\nThe second attached image is this character seen from the front: draw exactly the same person (face shape, hair, hat, clothes, colours, weapon, size) seen from behind.');
    }
    if (standing) {
      form.append('image[]', new Blob([await readFile(standing)], { type: 'image/png' }), 'standing.png');
      form.set('prompt', prompt + '\n\nThe attached image is a sheet of this same person standing: draw exactly the same person (face, hair, clothes, colours, size) now lying on the ground. One figure only, at the same scale as one pose on the sheet.');
    }
    if (hasFront) {
      form.append('image[]', new Blob([await readFile(front)], { type: 'image/png' }), 'front.png');
      form.set('prompt', tpl
        ? prompt + '\n\nThe second attached image is the front view of this exact car: draw the SAME car (same model, proportions and details) seen from behind.'
        : prompt.replace(/Use the attached template[^*]*?no perspective\./, 'Same scale and the same light grey paint as the attached picture; parallel projection, no perspective.')
          + '\n\nThe attached image is this exact car seen from the front-left: draw the SAME car (same model, proportions, details and size) from the new direction described above. One car only, centred.');
    }
    for (let tries = 0; ; tries++) {
      res = await fetch('https://api.openai.com/v1/images/edits', { method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: form });
      if (res.status !== 429 || tries >= 4) break;
      await new Promise((r) => setTimeout(r, 20000 * (tries + 1)));
    }
  } else {
    res = await fetch('https://api.openai.com/v1/images/generations', {
      method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, prompt, n, size, quality, ...(transparent ? { background: 'transparent' } : {}) }),
    });
  }
  const j = await res.json();
  if (!res.ok) { console.log(`  ✗ ${name}: ${j.error?.message ?? res.status}`); continue; }
  for (const [i, d] of j.data.entries()) {
    const file = join(out, `${name}${j.data.length > 1 ? `-v${i + 1}` : ''}.png`);
    await writeFile(file, Buffer.from(d.b64_json, 'base64'));
    console.log(`  ✓ ${file.slice(root.length)}${tpl ? ` (template ${tpl})` : ''}`);
  }
}
