import { describe, expect, it } from 'vitest';
import { CHAPTERS, DT, buildChapterWorld, newCampaign } from '../src';

describe('kidnapping', () => {
  const setup = () => {
    const save = newCampaign(5);
    const w = buildChapterWorld(CHAPTERS[1], save, save.roster.map((r) => r.id), 5);
    const petey = w.s.units.find((u) => u.tag === 'runner')!;
    const me = w.s.units.find((u) => u.fam === 'P' && !u.hero)!;
    return { w, petey, me };
  };
  it('kidnappers never shoot their man dead', () => {
    const { w, petey, me } = setup();
    w.command('P', { c: 'kidnap', units: [me.id], target: petey.id });
    for (let i = 0; i < 20; i++) w.hurt(petey, 80, me);
    expect(petey.loc).not.toBe('dead');
    expect(petey.hp).toBeGreaterThan(0);
  });
  it('the chapter is lost (not stuck) if he dies anyway', () => {
    const { w, petey } = setup();
    w.kill(petey, null);
    for (let i = 0; i < 1 / DT; i++) w.tick();
    expect(w.s.result?.winner).not.toBe('P');
    expect(w.s.result?.text).toMatch(/dead men do not talk/);
  });
});
