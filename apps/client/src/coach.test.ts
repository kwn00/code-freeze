import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_DECK, MAX_STAR, newGame, spotOrder, type State } from '@code-freeze/shared';
import { COACH_STEPS, COACH_TEXT, coachStep, coachWanted, finishedSteps, type CoachStep } from './coach';

function place(s: State, level = 0): void {
  const cell = spotOrder(s.map).find(([c, r]) => !s.towers.some((t) => t.col === c && t.row === r))!;
  s.towers.push({ id: s.nextId++, kind: DEFAULT_DECK[0]!, col: cell[0], row: cell[1], level, cd: 0, aim: 0 });
}
const none = new Set<CoachStep>();

test('첫 판 안내는 처음 온 사람에게만 (남긴 값이 있으면 그것대로)', () => {
  assert.equal(coachWanted(null, null, null), true);
  assert.equal(coachWanted(null, '3.1.0', null), false); // 새 소식을 본 적이 있다: 예전에 와 본 사람
  assert.equal(coachWanted(null, null, '관응'), false);
  assert.equal(coachWanted('todo', '3.2.0', '관응'), true); // 처음 온 날 새 소식을 보고 새로 고쳐도 이어서
  assert.equal(coachWanted('done', null, null), false);
});

test('새 판: 깔기부터 → 짝이 생기면 합치기 → 합치면 ★ → 웨이브 전에는 git push', () => {
  const s = newGame();
  assert.equal(coachStep(s, false, none), 'install');
  place(s);
  assert.deepEqual(finishedSteps(s), ['install']);
  const done = new Set<CoachStep>(finishedSteps(s));
  assert.equal(coachStep(s, false, done), null); // 하나뿐: 아직 git push 를 말하기는 이르다
  place(s);
  assert.equal(coachStep(s, true, done), 'merge');
  assert.equal(coachStep(s, false, done), 'push'); // 짝이 없으면 git push
  // 합쳤다: ★ 이 오른 도구 하나
  s.towers.pop();
  s.towers[0]!.level = 1;
  for (const k of finishedSteps(s)) done.add(k);
  assert.ok(done.has('merge'));
  assert.equal(coachStep(s, false, done), 'star');
  done.add('star');
  assert.equal(coachStep(s, false, done), null); // 도구가 하나뿐
  place(s);
  assert.equal(coachStep(s, false, done), 'push');
  s.status = 'wave';
  s.wave = 1;
  for (const k of finishedSteps(s)) done.add(k);
  assert.deepEqual([...done].sort(), [...COACH_STEPS].sort());
  assert.equal(coachStep(s, true, done), null);
});

test('웨이브 중에도 짝이 생기면 합치기 안내, 판이 끝나면 아무것도', () => {
  const s = newGame();
  place(s);
  place(s);
  s.status = 'wave';
  s.wave = 1;
  const done = new Set<CoachStep>(finishedSteps(s));
  assert.equal(coachStep(s, true, done), 'merge');
  s.status = 'lost';
  assert.equal(coachStep(s, true, done), null);
});

test('안내 글: 한 줄씩, ★ 끝은 shared 의 값', () => {
  for (const k of COACH_STEPS) {
    assert.ok(COACH_TEXT[k].length > 0 && !COACH_TEXT[k].includes('\n'));
    assert.ok(COACH_TEXT[k].length <= 60, `${k}: ${COACH_TEXT[k].length}자`);
  }
  assert.ok(COACH_TEXT.star.includes(`★${MAX_STAR}`));
});
