/** 0.2.0 의 규칙: 야근, 얼림, 줄 뚫기, 튕기기, 사라지기, 낳기, 빨라지기, 버그 수 상한, 퇴근 (해금은 3.0.0 에 없앴다) */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEPLOY_WAVE, ENEMIES, TOWERS, WAVES, baseHpWithSplits, hpBudgetAt, hpScaleAt, normalHpScaleAt, waveAt, type TowerId } from './content';
import { MAX_ENEMIES, canBuildAt, clearedOf, install, isPhased, merge, move, newGame, recordedTime, retire, startWave, step, uninstall, update, type Enemy, type State, type Tower } from './sim';
import { parseClientMsg } from './protocol';
import { seededRng } from './rng';

function enemy(s: State, kind: Enemy['kind'], dist: number, hp?: number): Enemy {
  const e: Enemy = { id: s.nextId++, kind, hp: hp ?? ENEMIES[kind].hp, maxHp: hp ?? ENEMIES[kind].hp, dist, slow: 1, burnDps: 0, burnLeft: 0, flash: 0, stunLeft: 0, stunImmune: 0, age: 0, knockImmune: 0 };
  s.enemies.push(e);
  return e;
}
/** 정한 도구를 정한 ★ 로 그 칸에 바로 세운다 (뽑기·돈을 거치지 않고 규칙만 볼 때). level 은 ★-1 */
function place(s: State, kind: TowerId, col: number, row: number, level = 0): Tower {
  assert.ok(canBuildAt(s, col, row), `${col},${row} 에 놓을 수 없다`);
  const t: Tower = { id: s.nextId++, kind, col, row, level, cd: 0, aim: Math.PI / 2 };
  s.towers.push(t);
  return t;
}
function waveState(): State {
  const s = newGame();
  s.status = 'wave';
  s.wave = 20;
  s.money = 1e6;
  return s;
}

test('4막(31~40) 뒤에도 웨이브가 끝없이 나오고, 같은 번호면 언제나 같다 (결정론)', () => {
  assert.equal(WAVES.length, DEPLOY_WAVE);
  for (const n of [41, 45, 50, 77, 200]) {
    assert.deepEqual(waveAt(n), waveAt(n));
    assert.ok(waveAt(n).groups.length >= 3);
    assert.match(waveAt(n).name, /야근/);
  }
  assert.ok(waveAt(45).groups.some((g) => ENEMIES[g.kind].boss), '야근 5일마다 보스');
  assert.ok(hpScaleAt(40) > hpScaleAt(30) * 1.5, '30 스프린트 뒤로는 가파르게');
  assert.ok(hpScaleAt(50) > hpScaleAt(40) * 1.5, '야근도 가파르게');
  const s = newGame();
  s.wave = 40;
  assert.ok(startWave(s));
  assert.equal(s.wave, 41);
});

test('30 스프린트를 막으면 프리즈 성공 알림이 오고 판은 이어진다', () => {
  const s = newGame();
  s.wave = 29;
  startWave(s);
  s.queue = [];
  s.events.length = 0;
  step(s);
  assert.equal(s.status, 'build');
  assert.ok(s.events.some((e) => e.t === 'freeze_done'));
});

test('퇴근: 막은 스프린트까지로 끝난다 (웨이브 중이면 그 웨이브는 빼고)', () => {
  const s = newGame();
  s.wave = 12;
  assert.ok(retire(s));
  assert.equal(s.status, 'retired');
  assert.equal(clearedOf(s), 12);
  assert.equal(retire(s), false, '한 번만');
  const w = newGame();
  w.money = 1e6;
  const a = place(w, 'log', 0, 0);
  const b = place(w, 'log', 0, 1);
  w.wave = 12;
  startWave(w);
  retire(w);
  assert.equal(clearedOf(w), 12);
  // 끝난 판은 바꿀 수 없다
  const rng = seededRng(1);
  const money = w.money;
  assert.equal(install(w, rng, 0, 2), null);
  assert.equal(merge(w, rng, a.id, b.id), null);
  assert.equal(update(w, w.deck[0]!), false);
  assert.equal(uninstall(w, a.id), false);
  assert.equal(move(w, a.id, 0, 3), false);
  assert.equal(w.money, money);
  assert.equal(w.towers.length, 2);
  assert.deepEqual(parseClientMsg('{"t":"retire"}'), { t: 'retire' });
});

test('코드 프리즈는 둘레를 얼리고(보스는 절반), 얼면 움직이지 않는다', () => {
  const s = waveState();
  const t = place(s, 'freeze', 2, 1);
  const bug = enemy(s, 'bug', 3, 1e6); // (1.5, 2.5) 근처: 사거리 안
  const boss = enemy(s, 'boss_bug', 3.2, 1e6);
  step(s);
  const stun = TOWERS.freeze.levels[t.level]!.stun!;
  assert.ok(bug.stunLeft > stun - 0.1, `버그 ${bug.stunLeft}`);
  assert.ok(boss.stunLeft > 0 && boss.stunLeft <= stun / 2 + 0.01, `보스 ${boss.stunLeft}`);
  const d = bug.dist;
  step(s);
  assert.equal(bug.dist, d, '얼어 있는 동안 멈춤');
});

test('정규표현식은 한 줄 위의 버그를 모두 맞힌다', () => {
  // (7,2)→(7,5) 세로 구간에 셋을 세워 두고, 바로 아래 칸 (7,6) 에서 쏘면 세로로 뚫린다
  const s2 = waveState();
  place(s2, 'regex', 7, 6);
  const hits = [enemy(s2, 'bug', 9.0, 1e6), enemy(s2, 'bug', 10.0, 1e6), enemy(s2, 'bug', 11.0, 1e6)];
  step(s2);
  const hurt = hits.filter((e) => e.hp < 1e6).length;
  assert.ok(hurt >= 2, `줄 위에서 맞은 수 ${hurt}`);
});

test('로드 밸런서는 맞히고 가까운 버그로 튕긴다', () => {
  const s = waveState();
  place(s, 'lb', 2, 1);
  const es = [enemy(s, 'bug', 3, 1e6), enemy(s, 'bug', 4, 1e6), enemy(s, 'bug', 5, 1e6), enemy(s, 'bug', 6, 1e6)];
  step(s);
  assert.ok(es.filter((e) => e.hp < 1e6).length >= 3);
});

test('깨지는 테스트는 사라진 동안 겨냥되지 않는다 (둘레 공격은 맞는다)', () => {
  const s = waveState();
  place(s, 'ai', 2, 1);
  const f = enemy(s, 'flaky_test', 3, 1e6);
  f.age = ENEMIES.flaky_test.phase![0] + 0.1; // 사라진 때
  assert.equal(isPhased(f), true);
  step(s);
  assert.equal(f.hp, 1e6, 'AI 에이전트가 겨냥하지 못한다');
  const s2 = waveState();
  place(s2, 'firewall', 2, 1);
  const f2 = enemy(s2, 'flaky_test', 2.5, 1e6);
  f2.age = ENEMIES.flaky_test.phase![0] + 0.1;
  step(s2);
  assert.ok(f2.hp < 1e6, '방화벽은 맞힌다');
});

test('레거시 코드는 걸으며 오타를 낳고, 레이스 컨디션은 다치면 빨라진다', () => {
  const s = waveState();
  const boss = enemy(s, 'legacy_code', 2, 1e9);
  for (let i = 0; i < 30 * (ENEMIES.legacy_code.spawns!.every + 0.2); i++) step(s);
  assert.ok(s.enemies.some((e) => e.kind === 'typo'), '오타가 나왔다');
  assert.ok(boss.hp > 0);
  const r = waveState();
  const fast = enemy(r, 'race_condition', 2, 100);
  const slow = enemy(r, 'race_condition', 2, 100);
  fast.hp = 40;
  step(r);
  assert.ok(fast.dist - 2 > (slow.dist - 2) * 1.5);
});

test('맵의 버그 수에는 상한이 있다 (서버 계산량·전송량을 지킨다)', () => {
  const s = waveState();
  for (let i = 0; i < MAX_ENEMIES + 50; i++) s.queue.push({ at: 0, kind: 'typo' });
  step(s);
  assert.ok(s.enemies.length <= MAX_ENEMIES);
});

test('웨이브 중에 끝나면 그 웨이브에서 잡은 버그는 기록에 넣지 않는다', () => {
  const s = newGame();
  s.kills = 10;
  startWave(s);
  s.kills = 25; // 웨이브 중에 15 마리 더
  retire(s);
  assert.equal(s.kills, 10);
  assert.equal(clearedOf(s), 0);
});

test('난도 곡선: 보스가 아닌 버그의 체력 합계는 스프린트마다 늘어난다 (막이 바뀌어도, 야근에서도 쉬워지지 않는다)', () => {
  let prev = 0;
  for (let w = 1; w <= 80; w++) {
    const b = hpBudgetAt(w);
    assert.ok(b > prev, `${w} 스프린트 ${Math.round(b)} <= ${Math.round(prev)}`);
    prev = b;
    // 실제로 나오는 버그의 체력 합계가 예산과 같다 (마릿수·종류와 상관없이)
    let raw = 0;
    for (const g of waveAt(w).groups) if (!ENEMIES[g.kind].boss) raw += g.count * baseHpWithSplits(g.kind);
    assert.ok(Math.abs(raw * normalHpScaleAt(w) - b) < 1e-6 * b);
  }
  // 1막 보스 다음(11)과 2막 보스 다음(21)이 앞 스프린트보다 쉽지 않다
  assert.ok(hpBudgetAt(11) > hpBudgetAt(10) && hpBudgetAt(21) > hpBudgetAt(20));
});

test('웨이브가 시작되면 그 웨이브의 체력 배수로 버그가 나온다 (보스는 따로)', () => {
  const s = newGame();
  s.wave = 10;
  startWave(s); // 11
  assert.ok(Math.abs(s.waveHpScale - normalHpScaleAt(11)) < 1e-9);
  s.waveTime = 1e6;
  step(s);
  const typo = s.enemies.find((e) => e.kind === 'typo')!;
  assert.equal(typo.maxHp, Math.round(ENEMIES.typo.hp * s.waveHpScale));
});

test('클리어 시간은 게임 안 시간으로, 웨이브 중에 끝나면 그 웨이브 시작까지', () => {
  const s = newGame();
  s.time = 100;
  startWave(s);
  s.time = 130;
  assert.equal(recordedTime(s), 100);
  retire(s);
  assert.equal(s.time, 100);
  const b = newGame();
  b.time = 250;
  assert.equal(recordedTime(b), 250, '짓는 중이면 지금까지');
});
