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
// every table row of the form | `file.png` | prompt |
const prompts = new Map();
for (const m of doc.matchAll(/^\| `([\w-]+)\.png` \| (.+?) \|\s*$/gm)) prompts.set(m[1], m[2]);

if (args.includes('--list') || !args.length) {
  console.log([...prompts.keys()].join('\n'));
  process.exit(0);
}

/** Which template fits: low (1–2 storeys), middle (3–4) or high (5+). Cars and people have their own. */
function template(name, prompt) {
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
  const p = prompts.get(name.replace(/\.png$/, ''));
  if (!p) { console.log(`  ✗ ${name}: no prompt in docs/grafikk-prompter.md`); continue; }
  const tpl = template(name, p);
  const extra = name.startsWith('building-') ? `\n\n${housePrefix}` : name.startsWith('person-') ? `\n\n${personPrefix}` : name.startsWith('car-') ? `\n\n${carPrefix}` : '';
  // sheets of four poses and cars are wide pictures
  const size = /^(person|car)-/.test(name) ? '1536x1024' : '1024x1024';
  // the rear view of a car is drawn from its front view so both show the same car
  const front = name.endsWith('-rear') ? join(out, name.replace(/-rear$/, '-front') + '.png') : null;
  const hasFront = front && (await readFile(front).then(() => true, () => false));
  const plainBg = /^(building|person|car|icon)-/.test(name) && !/image-1/.test(model)
    ? '\n\nBACKGROUND: solid flat pure white (#FFFFFF) everywhere around the object. Do NOT draw a grey-and-white checkerboard or any transparency pattern.'
    : '';
  const prompt = `${style}\n\nNow draw: ${p}${extra}${plainBg}`;
  // gpt-image-1 can make a transparent background; newer models draw on plain white, which `npm run art` removes
  const transparent = /image-1/.test(model) && /^(building|person|car|icon)-/.test(name);
  let res;
  if (tpl) {
    const form = new FormData();
    form.append('model', model);
    form.append('prompt', prompt);
    form.append('n', String(n));
    form.append('size', size);
    form.append('quality', quality);
    if (transparent) form.append('background', 'transparent');
    form.append('image[]', new Blob([await readFile(join(root, 'docs/maler', tpl))], { type: 'image/png' }), tpl);
    // --redo: draw the same character (or object) again from the picture made last time
    const prev = join(out, name + '.png');
    if (redo && !hasFront && (await readFile(prev).then(() => true, () => false))) {
      form.append('image[]', new Blob([await readFile(prev)], { type: 'image/png' }), 'previous.png');
      form.set('prompt', prompt + '\n\nThe second attached image is an earlier version: keep exactly the same character, clothes, colours and size, but follow the pose instructions above precisely.');
    }
    if (hasFront) {
      form.append('image[]', new Blob([await readFile(front)], { type: 'image/png' }), 'front.png');
      form.set('prompt', prompt + '\n\nThe second attached image is the front view of this exact car: draw the SAME car (same model, proportions and details) seen from behind.');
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
