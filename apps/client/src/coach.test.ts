import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_DECK, LEGEND_IDS, MAX_STAR, OCTOPUS_MIN_LEVEL, RECIPES, TOWERS, auditCostOf, isDeckTowerId, newGame, spotOrder, type State, type TowerId } from '@code-freeze/shared';
import { COACH_STEPS, COACH_TEXT, TIPS, TIP_MS, TIP_TOWERS, TipClock, coachStep, coachWanted, finishedSteps, finishedTips, storedTips, tipFor, tipText, type CoachStep, type Tip } from './coach';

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

// ── 도박 · 전설 도구 안내 (4.1.0) ──
const noTips = new Set<Tip>();
/** 짝 없는 도구 n 개 (종류 · ★ 이 모두 다르게) */
function lone(s: State, n: number): void {
  for (let i = 0; i < n; i++) {
    const cell = spotOrder(s.map).find(([c, r]) => !s.towers.some((t) => t.col === c && t.row === r))!;
    s.towers.push({ id: s.nextId++, kind: DEFAULT_DECK[i % DEFAULT_DECK.length]!, col: cell[0], row: cell[1], level: Math.floor(i / DEFAULT_DECK.length), cd: 0, aim: 0 });
  }
}

test('도박 안내: 짝이 없고, 도구가 쌓였고, ★2 이상에 걸 SP 가 있을 때 (웨이브 사이에만)', () => {
  const s = newGame();
  lone(s, TIP_TOWERS - 1);
  s.money = 1e6;
  s.towers[0]!.level = 1;
  assert.equal(tipFor(s, false, noTips, null), null, `도구 ${TIP_TOWERS - 1}개: 아직 적다`);
  s.towers.push({ ...s.towers[1]!, id: s.nextId++ });
  assert.equal(tipFor(s, false, noTips, null), 'audit', `도구 ${TIP_TOWERS}개`);
  s.towers[0]!.level = 0;
  assert.equal(tipFor(s, false, noTips, null), null, '★2 이상이 없다');
  s.towers[0]!.level = 1;
  assert.equal(tipFor(s, true, noTips, null), null, '짝이 있으면 합치기가 먼저');
  s.money = auditCostOf(s, { level: 1 }) - 1;
  assert.equal(tipFor(s, false, noTips, null), null, 'SP 가 모자란다');
  s.money++;
  assert.equal(tipFor(s, false, noTips, null), 'audit');
  assert.equal(tipFor(s, false, new Set<Tip>(['audit']), null), null, '한 번 본 것은 다시 나오지 않는다');
  s.status = 'wave';
  assert.equal(tipFor(s, false, noTips, 'audit'), null, '웨이브 중에는 맵을 가리지 않는다');
});

test('전설 안내: 이 판 조합법의 재료가 처음 ★4 가 됐을 때. 조합법이 없는 덱에서는 나오지 않는다', () => {
  const s = newGame();
  const at = (kind: TowerId, level: number): void => {
    s.towers = [{ id: 1, kind, col: 0, row: 0, level, cd: 0, aim: 0 }];
  };
  at('test', 2);
  assert.equal(tipFor(s, false, noTips, null), null, '★3');
  at('log', 5);
  assert.equal(tipFor(s, false, noTips, null), null, '재료가 아니다');
  at('test', 3);
  assert.equal(tipFor(s, false, noTips, null), 'octopus');
  assert.equal(tipFor(s, true, noTips, null), 'octopus', '짝이 있어도 (합쳐 버리기 전에 알게)');
  at('ai', 4);
  assert.equal(tipFor(s, false, noTips, null), 'octopus', '★5 가 먼저 생겨도');
  // 도박 안내의 조건까지 함께 맞으면 전설이 먼저, 그것이 끝나면 도박
  lone(s, TIP_TOWERS);
  s.money = 1e6;
  assert.equal(tipFor(s, false, noTips, null), 'octopus');
  assert.equal(tipFor(s, false, new Set<Tip>(['octopus']), null), 'audit');
  at('test', 3);
  assert.equal(tipFor(s, false, new Set<Tip>(['octopus']), null), null);
  s.deck = ['test', 'ai', 'log', 'duck', 'firewall'];
  assert.equal(tipFor(s, false, noTips, null), null, '조합법이 없는 덱');
});

test('보이는 안내는 읽는 동안 조건이 바뀌어도 그대로 두고, 이미 해 본 것은 끝난 것으로 친다', () => {
  const s = newGame();
  assert.equal(tipFor(s, true, noTips, 'audit'), 'audit');
  assert.equal(tipFor(s, true, new Set<Tip>(['audit']), 'audit'), null);
  assert.deepEqual(finishedTips(s), []);
  s.audits = 1;
  s.towers = [{ id: 1, kind: 'cicd', col: 0, row: 0, level: 0, cd: 0, aim: 0 }];
  assert.deepEqual(finishedTips(s), ['audit', 'octopus']);
});

test('안내가 보인 시간: 가려진 동안은 세지 않고, 다시 보이면 이어서 센다', () => {
  const c = new TipClock();
  assert.equal(c.show(null, 0), false);
  assert.equal(c.show('audit', 1000), true);
  assert.equal(c.show('audit', 3000), false, '그대로 보이는 중');
  assert.equal(c.seen('audit', 5000), 4000);
  c.show(null, 5000);
  assert.equal(c.seen('audit', 90_000), 4000);
  assert.equal(c.show('audit', 100_000), true);
  assert.equal(c.seen('audit', 100_000 + TIP_MS), 4000 + TIP_MS);
  assert.equal(c.seen('octopus', 200_000), 0);
});

test('안내 기록: 모르는 값은 버리고, 글은 짧고 이 판의 재료와 전설 이름을 적는다', () => {
  assert.deepEqual([...storedTips(null)], []);
  assert.deepEqual([...storedTips('audit,<script>,audit')], ['audit']);
  assert.deepEqual([...storedTips(TIPS.join(','))], [...TIPS]);
  for (const id of LEGEND_IDS) {
    const deck = [...RECIPES[id], ...DEFAULT_DECK, ...(['firewall', 'regex'] as const)].filter((k, i, a) => isDeckTowerId(k) && a.indexOf(k) === i).slice(0, 5);
    const text = tipText('octopus', deck);
    assert.ok(text.includes(TOWERS[id].name) && text.includes(`★${OCTOPUS_MIN_LEVEL + 1}`) && RECIPES[id].every((k) => text.includes(TOWERS[k].icon)), text);
    for (const t of TIPS) assert.ok(tipText(t, deck).length <= 64 && !tipText(t, deck).includes('\n'), `${t}: ${tipText(t, deck).length}자`);
  }
});
