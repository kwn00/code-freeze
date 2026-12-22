import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ENEMIES, ENEMY_IDS, MAPS, MAP_IDS, START_LIVES, normalHpScaleAt, waveAt, type EnemyId, type MapId } from './content';
import { lossReportOf, snapshotOf } from './protocol';
import { seededRng } from './rng';
import { canInstall, enemyHpAt, install, mapGeo, newGame, retire, startWave, step, type State } from './sim';

/** 장애 보고서와 미리 보기의 체력 (4.2.0) */
function runWave(s: State, each?: () => void): void {
  startWave(s);
  for (let k = 0; k < 90_000 && (s.status as string) === 'wave'; k++) {
    step(s);
    s.events.length = 0;
    each?.();
  }
}
const no = (k: EnemyId): number => ENEMY_IDS.indexOf(k);

test('미리 보기의 체력(enemyHpAt)은 판에 실제로 나온 버그의 체력과 같다 (1~60 스프린트, 종류마다)', () => {
  for (let n = 1; n <= 60; n++) {
    const s = newGame();
    s.wave = n - 1;
    s.lives = 1e9;
    startWave(s);
    const want = new Map(waveAt(n).groups.map((g) => [g.kind, enemyHpAt(g.kind, n)]));
    assert.equal(s.waveHpScale, normalHpScaleAt(n));
    // 나온 것 가운데 이 웨이브의 무리에 든 종류만 (갈라지고 낳은 것은 같은 배수를 쓴다)
    const seen = new Map<EnemyId, number>();
    while (s.queue.length) {
      step(s);
      for (const e of s.enemies) if (want.has(e.kind)) seen.set(e.kind, e.maxHp);
      s.events.length = 0;
    }
    assert.deepEqual([...seen].sort(), [...want].sort(), `${n} 스프린트`);
  }
});

test('장애 보고서: 지지 않은 판에는 없고, 상태 메시지에도 싣지 않는다', () => {
  const s = newGame();
  assert.equal(lossReportOf(s), undefined);
  startWave(s);
  step(s);
  assert.equal(lossReportOf(s), undefined);
  assert.ok(s.loss);
  assert.ok(!('loss' in snapshotOf(s, 1, false, [])));
  retire(s);
  assert.equal(lossReportOf(s), undefined);
});

test('장애 보고서: 깎인 가용성의 합이 맞고, 앞 스프린트의 것과 마지막 스프린트의 것을 나눈다 (다섯 맵)', () => {
  for (const map of MAP_IDS) {
    const s = newGame(map);
    const rng = seededRng(3);
    let before = 0;
    let from = START_LIVES;
    while (s.status === 'build') {
      while (canInstall(s)) install(s, rng);
      before = START_LIVES - s.lives;
      from = s.lives;
      runWave(s);
    }
    assert.equal(s.status, 'lost', map);
    const all = Object.values(s.loss!.wave).reduce((a, w) => a + w.amount, 0);
    assert.equal(s.loss!.from, from);
    assert.equal(all, from - s.lives, `${map}: 마지막 스프린트에서 깎인 합`);
    assert.equal(Object.values(s.loss!.before).reduce((a, n) => a + n, 0), before, `${map}: 앞에서 깎인 합`);
    const r = lossReportOf(s)!;
    assert.equal(r.from, from);
    assert.ok(r.leaks.length <= 2);
    const most = Math.max(...Object.values(s.loss!.wave).map((w) => w.amount));
    assert.equal(r.leaks[0]![1], most, '가장 많이 깎은 것이 먼저');
    assert.ok(r.leaks.every(([k, amount, count, hp]) => ENEMY_IDS[k] && amount >= 1 && count >= 1 && hp >= 1 && hp <= 100));
    assert.equal(r.before !== undefined, before > 0);
    assert.ok(JSON.stringify(r).length < 200, '작다');
  }
});

test('장애 보고서: 뚫은 보스와 졌을 때 맵에 남아 있던 보스', () => {
  const enemy = (id: number, kind: EnemyId, hp: number, dist: number): State['enemies'][number] => ({ id, kind, hp, maxHp: 100, dist, slow: 1, burnDps: 0, burnLeft: 0, flash: 0, stunLeft: 0, stunImmune: 0, age: 0, knockImmune: 0 });
  const lose = (map: MapId, list: State['enemies'], lives: number): State => {
    const s = newGame(map);
    startWave(s);
    s.queue = [];
    s.lives = lives;
    s.enemies = list;
    step(s);
    assert.equal(s.status, 'lost');
    return s;
  };
  const far = 1e4;
  // 왕버그 하나가 닿고(−10, 체력 38%), 둘이 남았다
  const a = lossReportOf(lose('main', [enemy(1, 'boss_bug', 37.5, far), enemy(2, 'god_class', 90, 5), enemy(3, 'god_class', 20, 4)], 5))!;
  assert.deepEqual(a.leaks, [[no('boss_bug'), 5, 1, 38]], '0 아래로는 깎이지 않으므로 실제로 깎인 5');
  assert.deepEqual(a.boss, [no('god_class'), 90, 2], '가장 많이 남은 체력과 마릿수');
  assert.equal(a.crowd, undefined);
  // 고리 맵: 한 바퀴 돈 보스는 맵에 그대로 있다. 체력은 바퀴를 돌 때가 아니라 졌을 때의 것
  const g = newGame('loop');
  startWave(g);
  g.queue = [];
  g.lives = 11;
  const lap = mapGeo('loop').loop!;
  g.enemies = [enemy(1, 'boss_bug', 50, lap.start + lap.len)];
  step(g);
  assert.equal(g.status, 'wave');
  assert.deepEqual([g.enemies[0]!.laps, g.lives], [1, 1]);
  g.enemies[0]!.hp = 7;
  g.enemies.push(enemy(2, 'bug', 90, lap.start + lap.len));
  step(g);
  assert.equal(g.status, 'lost');
  assert.equal(lossReportOf(g)!.leaks[0]![0], no('boss_bug'));
  assert.deepEqual(lossReportOf(g)!.boss, [no('boss_bug'), 7, 1]);
  // 같은 종류의 다른 보스는 적는다: 하나가 닿고(한 바퀴 돌고) 하나가 80% 로 남았으면 '조금 모자랐다' 가 아니다
  const two = lossReportOf(lose('main', [enemy(1, 'boss_bug', 8, far), enemy(2, 'boss_bug', 80, 5)], 5))!;
  assert.deepEqual([two.leaks[0]![3], two.boss], [8, [no('boss_bug'), 80, 1]]);
  const loop = lossReportOf(lose('loop', [enemy(1, 'boss_bug', 8, far), enemy(2, 'boss_bug', 80, 1)], 1))!;
  assert.deepEqual(loop.boss, [no('boss_bug'), 80, 2], '둘 다 맵에 있다');
});

test('장애 보고서: 판을 끝낸 보스는 깎은 양이 적어도 둘 안에 든다 (남은 가용성만큼만 세므로 뒤로 밀리기 쉽다)', () => {
  const s = newGame();
  s.status = 'lost';
  const w = (amount: number, hp = 0.5): { amount: number; count: number; hp: number } => ({ amount, count: 1, hp });
  s.loss = { from: 20, before: {}, wave: { typo: w(12), bug: w(7), legacy_code: w(1, 0.07) } };
  assert.deepEqual(lossReportOf(s)!.leaks, [[no('typo'), 12, 1, 50], [no('legacy_code'), 1, 1, 7]]);
  s.loss.wave = { typo: w(1), legacy_code: w(1, 0.07) };
  assert.equal(lossReportOf(s)!.leaks[0]![0], no('legacy_code'), '같으면 보스 먼저');
});

test('장애 보고서: OOM 이면 많이 쌓인 버그 둘을 적는다', () => {
  const s = newGame('loop');
  startWave(s);
  s.queue = [];
  const n = MAPS.loop.oom! + 1;
  s.enemies = Array.from({ length: n }, (_, i) => ({ id: i + 1, kind: (i < 50 ? 'typo' : i < 78 ? 'bug' : 'zombie') as EnemyId, hp: ENEMIES.bug.hp, maxHp: 100, dist: 1, slow: 1, burnDps: 0, burnLeft: 0, flash: 0, stunLeft: 0, stunImmune: 0, age: 0, knockImmune: 0 }));
  step(s);
  assert.equal(s.oom, true);
  const r = lossReportOf(s)!;
  assert.deepEqual(r.crowd, [[no('typo'), 50], [no('bug'), 28]]);
  assert.deepEqual(r.leaks, []);
});
