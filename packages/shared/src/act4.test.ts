/** 4.0.0 의 4막: 31~40 스프린트, 새 버그 (좀비 프로세스 · N+1 쿼리 · 분산 모놀리스 · 서비스), 새해 배포 성공 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BUDGET, DEPLOY_WAVE, DIFFICULTY, ENEMIES, WAVES, WIN_WAVE, actOf, hpBudgetAt, hpScaleAt, overtimeDay, waveAt } from './content';
import { newGame, startWave, step, type Enemy, type State } from './sim';

function enemy(s: State, kind: Enemy['kind'], dist: number, hp?: number): Enemy {
  const e: Enemy = { id: s.nextId++, kind, hp: hp ?? ENEMIES[kind].hp, maxHp: hp ?? ENEMIES[kind].hp, dist, slow: 1, burnDps: 0, burnLeft: 0, flash: 0, stunLeft: 0, stunImmune: 0, age: 0, knockImmune: 0 };
  s.enemies.push(e);
  return e;
}
function waveState(): State {
  const s = newGame();
  s.status = 'wave';
  s.wave = 35;
  s.money = 0;
  return s;
}

test('4막: 31~40 은 정해진 웨이브이고, 야근은 41 부터다', () => {
  assert.equal(WAVES.length, DEPLOY_WAVE);
  assert.equal(actOf(WIN_WAVE), '3막: 레거시 마이그레이션');
  for (let n = WIN_WAVE + 1; n <= DEPLOY_WAVE; n++) {
    assert.equal(actOf(n), '4막: 새해 첫 배포');
    assert.doesNotMatch(waveAt(n).name, /야근/);
  }
  assert.equal(actOf(DEPLOY_WAVE + 1), null);
  assert.equal(waveAt(DEPLOY_WAVE + 1).name, '야근 1일차');
  assert.ok(waveAt(35).groups.some((g) => ENEMIES[g.kind].boss), '4막 가운데에 보스');
  assert.ok(waveAt(DEPLOY_WAVE).groups.some((g) => g.kind === 'dist_monolith'), '4막 끝은 분산 모놀리스');
  // 새 버그는 모두 4막에 나온다 (서비스는 분산 모놀리스가 떼어 낸다)
  const seen = new Set(WAVES.slice(WIN_WAVE).flatMap((w) => w.groups.map((g) => g.kind)));
  for (const k of ['zombie', 'n_plus_one', 'dist_monolith'] as const) assert.ok(seen.has(k), k);
  assert.equal(ENEMIES.dist_monolith.sheds?.kind, 'service');
});

test('4막의 난이도 곡선은 3.x 의 야근 1~10일차와 같다 (WAVES 가 늘어도 곡선은 30 에 묶여 있다)', () => {
  const d = DIFFICULTY;
  for (let w = 1; w <= 80; w++) {
    // 3.2.0 의 식 그대로 (그때 WAVES.length 는 30)
    const base = 1 + d.act1 * (Math.min(w, 10) - 1) + d.later * Math.max(0, Math.min(w, 30) - 10);
    const over = Math.max(0, w - 30);
    const scale = base * (1 + d.over1 * over + d.over2 * over * over);
    const budget = BUDGET.base * w ** BUDGET.power * BUDGET.growth ** w * (1 + BUDGET.over * over) ** 2;
    assert.ok(Math.abs(hpScaleAt(w) - scale) < 1e-9 * scale, `${w} hpScaleAt`);
    assert.ok(Math.abs(hpBudgetAt(w) - budget) < 1e-9 * budget, `${w} hpBudgetAt`);
  }
});

test('야근 며칠째: 시즌 4 는 40 뒤부터, 시즌 3 까지는 30 뒤부터', () => {
  assert.equal(overtimeDay(35), 0);
  assert.equal(overtimeDay(40), 0);
  assert.equal(overtimeDay(45), 5);
  assert.equal(overtimeDay(45, 3), 15);
  assert.equal(overtimeDay(20, 3), 0);
});

test('좀비 프로세스는 한 번 다시 일어나고, 두 번째로 쓰러질 때 SP 를 준다', () => {
  const s = waveState();
  const z = enemy(s, 'zombie', 3, 100);
  z.hp = 0;
  z.burnLeft = 3;
  z.burnDps = 50;
  step(s);
  assert.ok(s.enemies.includes(z), '다시 일어났다');
  assert.equal(z.hp, 30);
  assert.equal(z.revived, true);
  assert.equal(z.burnLeft, 0, '화상을 털어 낸다');
  assert.equal(s.kills, 0);
  assert.equal(s.money, 0);
  assert.ok(s.events.some((e) => e.t === 'revive' && e.id === z.id));
  s.events.length = 0;
  z.hp = 0;
  step(s);
  assert.ok(!s.enemies.includes(z), '두 번째에는 쓰러진다');
  assert.equal(s.kills, 1);
  assert.ok(s.money > 0);
  assert.ok(s.events.some((e) => e.t === 'kill' && e.id === z.id));
  assert.ok(!s.events.some((e) => e.t === 'revive'));
});

test('좀비 프로세스도 낭떠러지로 떨어지면 다시 일어나지 못한다', () => {
  const s = waveState();
  const z = enemy(s, 'zombie', 3, 100);
  z.hp = 0;
  z.fell = [1, 0];
  step(s);
  assert.ok(!s.enemies.includes(z));
  assert.ok(s.events.some((e) => e.t === 'fall'));
  assert.ok(!s.events.some((e) => e.t === 'revive'));
});

test('분산 모놀리스는 체력이 25% 씩 줄 때마다 서비스를 한 칸 앞에 떼어 낸다 (모두 셋)', () => {
  const s = waveState();
  const b = enemy(s, 'dist_monolith', 4, 1000);
  step(s);
  assert.equal(s.enemies.filter((e) => e.kind === 'service').length, 0);
  b.hp = 700;
  step(s);
  const first = s.enemies.filter((e) => e.kind === 'service');
  assert.equal(first.length, 1);
  assert.ok(first[0]!.dist > b.dist, '한 칸 앞(prod 쪽)에');
  assert.ok(s.events.some((e) => e.t === 'shed' && e.kind === 'service'));
  b.hp = 100; // 50% 와 25% 를 한 번에 넘었다
  step(s);
  assert.equal(s.enemies.filter((e) => e.kind === 'service').length, 3);
  b.hp = 0;
  step(s);
  assert.equal(s.enemies.filter((e) => e.kind === 'service').length, 3, '셋보다 많이 떼어 내지 않는다');
  assert.ok(!s.enemies.includes(b));
});

test('분산 모놀리스를 한 번에 쓰러뜨려도 남은 서비스는 모두 나온다', () => {
  const s = waveState();
  const b = enemy(s, 'dist_monolith', 4, 1000);
  b.hp = 0;
  step(s);
  assert.equal(s.enemies.filter((e) => e.kind === 'service').length, 3);
});

test('서비스는 쓰러지면 버그 둘로 갈라지고, N+1 쿼리는 걸으며 오타를 낳는다', () => {
  const s = waveState();
  const sv = enemy(s, 'service', 3, 50);
  sv.hp = 0;
  step(s);
  assert.equal(s.enemies.filter((e) => e.kind === 'bug').length, ENEMIES.service.splits!.count);
  const n = waveState();
  enemy(n, 'n_plus_one', 2, 1e9);
  for (let i = 0; i < 30 * (ENEMIES.n_plus_one.spawns!.every + 0.2); i++) step(n);
  assert.ok(n.enemies.some((e) => e.kind === 'typo'));
});

test('30 스프린트를 막으면 프리즈 성공, 40 스프린트를 막으면 새해 배포 성공 알림이 오고 판은 이어진다', () => {
  for (const [from, done, not] of [
    [WIN_WAVE - 1, 'freeze_done', 'deploy_done'],
    [DEPLOY_WAVE - 1, 'deploy_done', 'freeze_done'],
  ] as const) {
    const s = newGame();
    s.wave = from;
    startWave(s);
    s.queue = [];
    s.events.length = 0;
    step(s);
    assert.equal(s.status, 'build');
    assert.ok(s.events.some((e) => e.t === done), done);
    assert.ok(!s.events.some((e) => e.t === not), not);
    assert.ok(startWave(s), '다음 스프린트로 이어진다');
  }
});
