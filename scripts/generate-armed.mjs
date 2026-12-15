// Makes the weapon-aware figure sheets with the OpenAI image API, from the sheets already in art-gen/:
//   person-<x>.png / person-<x>-back.png      redrawn with EMPTY hands; pose 4 becomes "fists up"
//   person-<x>-aim.png / person-<x>-aim-back.png  the same person aiming each of the five guns
// The game draws the walking poses unarmed and shows the aim pose for the gun the person carries.
//   node scripts/generate-armed.mjs nico corrado-1 ...   [--only unarmed|aim]
// The old armed sheets are kept in art-gen/armed-old/.
import { copyFile, mkdir, readFile, writeFile, access } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2);
const oi = args.indexOf('--only');
const only = oi >= 0 ? args.splice(oi, 2)[1] : null;
const out = join(root, 'art-gen');
const old = join(out, 'armed-old');
await mkdir(old, { recursive: true });
const doc = await readFile(join(root, 'docs/grafikk-prompter.md'), 'utf8');
const style = doc.split('## 1. Stilbeskrivelse')[1].split('```')[1].trim();
const key = process.env.OPENAI_API_KEY ?? 'proxy-injected';
const exists = (f) => access(f).then(() => true, () => false);

const BG = 'BACKGROUND: solid flat pure white (#FFFFFF) everywhere around the figures. Do NOT draw a grey-and-white checkerboard or any transparency pattern. No shadows on the ground.';
const UNARMED_FRONT = `Redraw the attached sprite sheet exactly: the SAME character, same clothes, colours, face, size, spacing and baseline, four poses in one row, turned three-quarters towards the bottom-right. Poses: (1) standing still, feet together, arms relaxed at the sides; (2) mid-stride, LEFT leg forward; (3) mid-stride, RIGHT leg forward (mirror of pose 2); (4) a boxer's stance with both fists raised in front of the chest. IMPORTANT: EMPTY HANDS in every pose - no gun, no weapon, no baton, nothing held.`;
const UNARMED_BACK = `Redraw the attached sprite sheet exactly: the SAME character seen FROM BEHIND, same clothes, colours, size, spacing and baseline, four poses in one row, turned three-quarters AWAY towards the top-left. Poses: (1) standing still; (2) mid-stride walking away, LEFT leg forward; (3) mid-stride, RIGHT leg forward; (4) a boxer's stance with both fists raised (seen from behind). IMPORTANT: EMPTY HANDS in every pose - no gun, no weapon, nothing held.`;
const GUNS = '(1) a six-shot revolver held out in one hand; (2) a pistol in EACH hand, both arms extended; (3) a pump-action shotgun at the shoulder; (4) a Thompson submachine gun with a round drum magazine held at the hip with both hands; (5) a long bolt-action hunting rifle at the shoulder';
const AIM_FRONT = `A sprite sheet of the SAME character as the attached sheet (same clothes, colours, face, size and baseline): FIVE poses side by side in one row, evenly spaced, all turned three-quarters towards the bottom-right and aiming a weapon to the RIGHT: ${GUNS}. Each weapon must be clearly recognisable and in the correct hands. Full body, feet on the same baseline, strict isometric view, no perspective.`;
const AIM_BACK = `A sprite sheet of the SAME character as the attached sheet, seen FROM BEHIND (same clothes, colours, size and baseline): FIVE poses side by side in one row, evenly spaced, all turned three-quarters AWAY towards the top-left and aiming a weapon up-left, away from the viewer: ${GUNS}. Each weapon must be clearly recognisable. Full body, feet on the same baseline, strict isometric view, no perspective.`;

async function make(file, ref, text) {
  const form = new FormData();
  form.append('model', 'gpt-image-2');
  form.append('prompt', `${style}\n\nNow draw: ${text}\n\n${BG}`);
  form.append('size', '1536x1024');
  form.append('quality', 'high');
  form.append('image[]', new Blob([await readFile(ref)], { type: 'image/png' }), 'reference.png');
  for (let tries = 0; ; tries++) {
    const res = await fetch('https://api.openai.com/v1/images/edits', { method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: form });
    const j = await res.json();
    if (res.ok) { await writeFile(file, Buffer.from(j.data[0].b64_json, 'base64')); console.log(`  ✓ ${file.slice(root.length)}`); return true; }
    if ((res.status === 429 || res.status >= 500) && tries < 4) { await new Promise((r) => setTimeout(r, 20000 * (tries + 1))); continue; }
    if (/safety/.test(j.error?.message ?? '') && tries < 1) { console.log(`  … ${file.slice(root.length)}: refused once, trying again`); continue; }
    console.log(`  ✗ ${file.slice(root.length)}: ${j.error?.message ?? res.status}`);
    return false;
  }
}

for (const who of args) {
  const front = join(out, `person-${who}.png`), back = join(out, `person-${who}-back.png`);
  // the armed originals are the reference for everything, so keep them once
  for (const f of [front, back]) {
    const keep = join(old, f.split('/').pop());
    if ((await exists(f)) && !(await exists(keep))) await copyFile(f, keep);
  }
  const refF = join(old, `person-${who}.png`), refB = join(old, `person-${who}-back.png`);
  const jobs = [];
  if (only !== 'aim') {
    jobs.push(make(front, refF, UNARMED_FRONT));
    if (await exists(refB)) jobs.push(make(back, refB, UNARMED_BACK));
  }
  if (only !== 'unarmed') {
    jobs.push(make(join(out, `person-${who}-aim.png`), refF, AIM_FRONT));
    if (await exists(refB)) jobs.push(make(join(out, `person-${who}-aim-back.png`), refB, AIM_BACK));
  }
  await Promise.all(jobs);
}
