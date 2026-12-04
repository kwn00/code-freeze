import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAP_IDS,
  TOWERS,
  TOWER_IDS,
  ULIMIT,
  install,
  mapGeo,
  pathPoint,
  newGame,
  seededRng,
  snapshotOf,
  startWave,
  step,
  type GameEvent,
  type Tower,
  type TowerId,
} from '@code-freeze/shared';
import {
  BACKLOG_KEEP,
  BACKLOG_N,
  BURST_MS,
  BugCache,
  COFFEE_EVERY,
  FX_CAPS,
  HOLD_GAP,
  SHOT_NEAR,
  SHOT_STEP,
  SHOT_WAIT,
  STAGGER_MS,
  ShotWatch,
  TELLS,
  attackDelay,
  axisDir,
  barWidth,
  cellKey,
  coffeeFirst,
  coinCount,
  droppedRewards,
  evictAt,
  firewallEvery,
  fistGroups,
  glintOn,
  holdPulses,
  isLite,
  killPoints,
  matchRemoved,
  FROZEN_MATCH,
  MATCH_BEHIND,
  distOnPath,
  matchWindow,
  type Gone,
  lifeMs,
  lifeScale,
  lineMatches,
  linePts,
  nextPick,
  phaseNext,
  planAttacks,
  ringUnits,
  rowSpans,
  shooterOf,
  spansHit,
  spokeAt,
  staggerMs,
  tellFrame,
  tellShift,
  tickPulse,
  towerAtCenter,
  type Attack,
  type Planned,
  type Pulse,
} from './attackfx';
import { ENEMY_ART, PAL } from './art';
import { shoveSpots } from './shove';

const tower = (id: number, kind: TowerId, col: number, row: number, level = 0): Tower => ({ id, kind, col, row, level, cd: 0, aim: 0 });
const cells = (towers: Tower[]): Map<number, Tower> => new Map(towers.map((t) => [cellKey(t.col, t.row), t]));
const beam = (x1: number, y1: number, x2: number, y2: number, t: TowerId): GameEvent => ({ t: 'beam', x1, y1, x2, y2, tower: t });
const only = <K extends Attack['k']>(p: Planned[], k: K): Extract<Attack, { k: K }>[] => p.map((x) => x.a).filter((a): a is Extract<Attack, { k: K }> => a.k === k);

test('도구 칸 한가운데: 정확히 가운데 (반올림 여유 0.011) 이고 종류가 맞을 때만', () => {
  const t = tower(1, 'ai', 4, 3);
  const by = cells([t]);
  assert.equal(towerAtCenter(4.5, 3.5, by), t);
  assert.equal(towerAtCenter(4.5, 3.5, by, 'ai'), t);
  assert.equal(towerAtCenter(4.51, 3.49, by, 'ai'), t, '소수 둘째 자리 반올림');
  assert.equal(towerAtCenter(4.52, 3.5, by), null, '가운데가 아니다');
  assert.equal(towerAtCenter(4.5, 3.5, by, 'regex'), null, '다른 종류');
  assert.equal(towerAtCenter(5.5, 3.5, by), null, '빈 칸');
  assert.equal(towerAtCenter(NaN, 3.5, by), null);
});

test('탄을 쏜 도구 짐작: 같은 종류, 사거리 +0.6 안의 가장 가까운 것, 쉬는 것 먼저', () => {
  const r = TOWERS.log.levels[0]!.range;
  const a = tower(1, 'log', 2, 3);
  const b = tower(2, 'log', 3, 3);
  const far = tower(3, 'log', 8, 12);
  const other = tower(4, 'test', 4, 3);
  const all = [a, b, far, other];
  assert.equal(shooterOf(all, 'log', 4.5, 3.5), b, '가장 가까운 것');
  assert.equal(shooterOf(all, 'log', 4.5, 3.5, (id) => id === 2), a, '가까운 것이 바쁘면 쉬는 것');
  assert.equal(shooterOf(all, 'log', 4.5, 3.5, () => true), b, '모두 바쁘면 가장 가까운 것');
  assert.equal(shooterOf(all, 'test', 4.5, 3.5), other);
  assert.equal(shooterOf([a], 'log', 2.5 + r + 0.55, 3.5), a, '사거리 +0.6 안');
  assert.equal(shooterOf([a], 'log', 2.5 + r + 0.7, 3.5), null, '사거리 밖');
  assert.equal(shooterOf(all, 'ai', 4.5, 3.5), null, '그 종류가 없다');
});

test('튕기는 빔: 이어지는 마디는 한 묶음, 끊기면 새 묶음, 10 번 넘게 튕기면 자른다', () => {
  const lb = tower(1, 'lb', 4, 3);
  const lb2 = tower(2, 'lb', 2, 3);
  const ai = tower(3, 'ai', 6, 3);
  const ev: GameEvent[] = [
    beam(4.5, 3.5, 5, 2.5, 'lb'),
    beam(5, 2.5, 6, 2.5, 'lb'),
    beam(6, 2.5, 7, 2.5, 'lb'),
    beam(6.5, 3.5, 7, 2.5, 'ai'),
    beam(2.5, 3.5, 2, 2.5, 'lb'),
    beam(2, 2.5, 1.5, 2.5, 'lb'),
  ];
  const { attacks, used } = planAttacks(ev, [lb, lb2, ai]);
  const chains = only(attacks, 'chain');
  assert.equal(chains.length, 2);
  assert.deepEqual(chains[0]!.pts, [4.5, 3.5, 5, 2.5, 6, 2.5, 7, 2.5]);
  assert.equal(chains[0]!.src, lb);
  assert.deepEqual(chains[1]!.pts, [2.5, 3.5, 2, 2.5, 1.5, 2.5]);
  assert.equal(chains[1]!.src, lb2);
  assert.equal(only(attacks, 'ray')[0]!.src, ai);
  assert.deepEqual([...used], [1, 1, 1, 1, 1, 1]);
  // 앞 빔이 끝난 곳에서 시작하지 않으면 새 묶음
  const broken = planAttacks([beam(4.5, 3.5, 5, 2.5, 'lb'), beam(5.2, 2.5, 6, 2.5, 'lb')], [lb]);
  assert.equal(only(broken.attacks, 'chain').length, 2);
  assert.equal(only(broken.attacks, 'chain')[1]!.src, null, '도구 칸에서 시작하지 않은 묶음');
  // 15 번 이어져도 점은 11 개 (튕김 10 번) 까지
  const long: GameEvent[] = [beam(4.5, 3.5, 1, 1, 'lb')];
  for (let i = 1; i < 15; i++) long.push(beam(i, 1, i + 1, 1, 'lb'));
  const lp = planAttacks(long, [lb]);
  assert.equal(only(lp.attacks, 'chain').length, 1);
  assert.equal(only(lp.attacks, 'chain')[0]!.pts.length, 22);
  assert.ok(lp.used.every((u) => u === 1));
});

test('git revert: 맞힌 자리에서 시작하는 knock 은 그 빔에 붙고, 짝이 없는 knock 은 남는다', () => {
  const rv = tower(1, 'revert', 4, 3);
  const ev: GameEvent[] = [
    beam(4.5, 3.5, 5.5, 2.5, 'revert'),
    { t: 'knock', x1: 5.5, y1: 2.5, x2: 4.1, y2: 2.5 },
    { t: 'knock', x1: 1, y1: 1, x2: 0.5, y2: 1 },
    beam(4.5, 3.5, 3.5, 2.5, 'revert'),
  ];
  const { attacks, used } = planAttacks(ev, [rv]);
  const rays = only(attacks, 'ray');
  assert.equal(rays.length, 2);
  assert.deepEqual(rays[0]!.knock, { x1: 5.5, y1: 2.5, x2: 4.1, y2: 2.5 });
  assert.equal(rays[0]!.src, rv);
  assert.equal(rays[1]!.knock, undefined, '밀지 못했다 (면역 · 다 밀림)');
  assert.deepEqual([...used], [1, 1, 0, 1]);
});

test('git push --force: 밀치기 앞의 부딪힘과 뒤의 떨어짐을 그 밀치기에 붙인다', () => {
  const f1 = tower(1, 'force', 4, 3);
  const f2 = tower(2, 'force', 1, 6);
  const ev: GameEvent[] = [
    { t: 'slam', x: 4.5, y: 2.5, dx: 0, dy: -1, hazard: 'wall' },
    { t: 'slam', x: 5.2, y: 2.5, dx: 0, dy: -1, hazard: 'wall' },
    { t: 'slam', x: 8.5, y: 10.5, dx: 1, dy: 0, hazard: 'spike' },
    { t: 'shove', x: 4.5, y: 3.5, r: 1.1 },
    { t: 'slam', x: 1.5, y: 5.5, dx: 0, dy: -1, hazard: 'pit' },
    { t: 'shove', x: 1.5, y: 6.5, r: 1.1 },
    { t: 'kill', x: 7, y: 7, kind: 'bug', bounty: 3 },
    { t: 'fall', x: 3.6, y: 2.5, dx: 0, dy: -1, kind: 'bug', bounty: 4 },
  ];
  const { attacks, used } = planAttacks(ev, [f1, f2]);
  const sh = attacks.filter((p) => p.a.k === 'shove');
  assert.equal(sh.length, 2);
  const a1 = sh[0]!.a as Extract<Attack, { k: 'shove' }>;
  const a2 = sh[1]!.a as Extract<Attack, { k: 'shove' }>;
  assert.equal(sh[0]!.i, 0, '묶음은 첫 부딪힘에서 시작');
  assert.equal(a1.src, f1);
  assert.deepEqual(
    a1.hits.map((h) => [h.i, h.hazard]),
    [
      [0, 'wall'],
      [1, 'wall'],
      [7, 'fall'],
    ],
  );
  assert.equal(a1.hits[2]!.kind, 'bug');
  assert.equal(a1.hits[2]!.bounty, 4);
  assert.equal(a2.src, f2);
  assert.deepEqual(
    a2.hits.map((h) => h.i),
    [4],
  );
  assert.deepEqual([...used], [1, 1, 0, 1, 1, 1, 0, 1], '멀리 떨어진 부딪힘 · 쓰러짐은 따로');
});

test('띄우는 시간 나누기: 0 ~ 90ms, 순서대로, 쓰러뜨린 것은 바로, 너무 밀리면 앞쪽은 버린다', () => {
  assert.equal(staggerMs(0, 1), 45);
  let prev = -1;
  for (let i = 0; i < 51; i++) {
    const d = staggerMs(i, 51);
    assert.ok(d >= 0 && d <= STAGGER_MS, `${d}`);
    assert.ok(d >= prev, '앞의 일이 먼저');
    prev = d;
  }
  assert.equal(staggerMs(0, 0), 0);
  const hit = (x: number, y: number, i: number): Planned => ({ i, a: { k: 'hit', tower: 'log', x, y, splash: 0, src: null } });
  const ev: GameEvent[] = [
    { t: 'hit', x: 3, y: 2.5, splash: 0, tower: 'log' },
    { t: 'kill', x: 3.2, y: 2.6, kind: 'bug', bounty: 1 },
  ];
  const kills = killPoints(ev);
  assert.deepEqual(kills, [3.2, 2.6]);
  assert.equal(attackDelay(hit(3, 2.5, 0), 40, kills), 0, '0.35 칸 안에서 쓰러졌다');
  assert.equal(attackDelay(hit(5, 2.5, 0), 40, kills), staggerMs(0, 40));
  const ray: Planned = { i: 3, a: { k: 'ray', tower: 'regex', x1: 0, y1: 0, x2: 3.2, y2: 2.6, src: null } };
  assert.equal(attackDelay(ray, 40, kills), staggerMs(3, 40), '정규표현식은 줄 끝이라 맞추지 않는다');
  const chain: Planned = { i: 5, a: { k: 'chain', pts: [0, 0, 1, 1, 3.1, 2.5], src: null } };
  assert.equal(attackDelay(chain, 40, kills), 0, '튕김의 어느 점이든');
  const n = BACKLOG_N + 100;
  assert.equal(attackDelay(hit(9, 9, n - BACKLOG_KEEP - 1), n, []), null);
  assert.notEqual(attackDelay(hit(9, 9, n - BACKLOG_KEEP), n, []), null);
  assert.notEqual(attackDelay(hit(9, 9, 0), BACKLOG_N, []), null, '400 개까지는 모두 그린다');
});

test('정규표현식이 잡은 버그: 줄에서 0.6 칸 안, 줄 길이 안, 가까운 순, 최대 수', () => {
  const bugs = { n: 6, id: [1, 2, 3, 4, 5, 6], x: [1, 2, 3, -0.5, 6, 2.5], y: [0.4, 0.7, -0.3, 0, 0, 0.1] };
  const m = lineMatches(0, 0, 5, 0, bugs, 6);
  assert.deepEqual(m.ids, [1, 6, 3]);
  assert.deepEqual(
    m.fr.map((f) => Math.round(f * 100) / 100),
    [0.2, 0.5, 0.6],
  );
  assert.deepEqual(lineMatches(0, 0, 5, 0, bugs, 2).ids, [1, 6], '최대 수');
  assert.deepEqual(lineMatches(0, 0, 5, 0, bugs, 6, (i) => i !== 0).ids, [6, 3], '고르기');
  assert.deepEqual(lineMatches(0, 0, 0, 0, bugs, 6).ids, [], '길이 0');
});

test('선의 점: 두 끝을 지나고 8방향으로 이어지며, 점 수는 긴 축 길이 + 1', () => {
  const out: number[] = [];
  for (const [x0, y0, x1, y1] of [
    [0, 0, 7, 3],
    [5, 5, -4, 9],
    [2, 2, 2, -6],
    [0, 0, 3, 3],
  ] as const) {
    const n = linePts(x0, y0, x1, y1, 1, out);
    assert.equal(n, Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) + 1);
    assert.deepEqual([out[0], out[1]], [x0, y0]);
    assert.deepEqual([out[(n - 1) * 2], out[(n - 1) * 2 + 1]], [x1, y1]);
    for (let i = 1; i < n; i++) {
      assert.ok(Math.abs(out[i * 2]! - out[i * 2 - 2]!) <= 1 && Math.abs(out[i * 2 + 1]! - out[i * 2 - 1]!) <= 1, '이어진다');
      assert.ok(Number.isInteger(out[i * 2]) && Number.isInteger(out[i * 2 + 1]));
    }
  }
  assert.equal(linePts(0, 0, 10, 0, 3, out), 4, '3 픽셀마다');
  assert.equal(linePts(4, 4, 4, 4, 1, out), 1);
});

test('둘레의 점: n 개, 길이 1, 합은 0', () => {
  for (const n of [12, 16, 31, 48]) {
    const u = ringUnits(n);
    assert.equal(u.length, n * 2);
    let sx = 0;
    let sy = 0;
    for (let i = 0; i < n; i++) {
      assert.ok(Math.abs(Math.hypot(u[i * 2]!, u[i * 2 + 1]!) - 1) < 1e-6);
      sx += u[i * 2]!;
      sy += u[i * 2 + 1]!;
    }
    assert.ok(Math.abs(sx) < 1e-4 && Math.abs(sy) < 1e-4);
    assert.equal(ringUnits(n), u, '한 번 만들어 둔다');
  }
});

test('방향 · 길이 · 돌아가며 고르기', () => {
  assert.deepEqual(axisDir(3, -1), [1, 0]);
  assert.deepEqual(axisDir(-0.2, -1), [0, -1]);
  assert.deepEqual(axisDir(-2, 2), [-1, 0], '같으면 가로');
  assert.deepEqual(axisDir(0, 0), [0, 0]);
  assert.equal(lifeMs(220, 1), 220, '×1 은 그대로');
  assert.equal(lifeMs(220, 5), Math.round(220 * 0.65));
  assert.equal(lifeMs(90, 5), 90, '90ms 보다 짧게는 하지 않는다');
  assert.equal(lifeScale(2), 0.85);
  assert.equal(lifeScale(7), 0.65, '모르는 빠르기');
  assert.equal(nextPick([4, 7, 9], 0), 4);
  assert.equal(nextPick([4, 7, 9], 4), 7);
  assert.equal(nextPick([], 3), null);
  assert.ok(isLite(true, 1, 0) && isLite(false, 3, 0) && isLite(false, 1, 151));
  assert.ok(!isLite(false, 2, 150));
});

test('화면이 타는 박자: 방화벽은 0.3초보다 자주 번쩍이지 않고, 커피 머신 · 금화 반짝임은 도구마다 어긋난다', () => {
  assert.equal(firewallEvery(1), 500);
  assert.equal(firewallEvery(2), 300);
  assert.equal(firewallEvery(5), 300);
  const firsts = new Set([1, 2, 3, 4, 5].map(coffeeFirst));
  assert.equal(firsts.size, 5);
  for (const v of firsts) assert.ok(v >= 0 && v < 1100);
  let on = 0;
  for (let now = 0; now < 2400; now += 10) if (glintOn(now, 3)) on++;
  assert.equal(on, 12, '2.4초에 0.12초');
});

test('도구의 움찔: 공격하는 도구마다 장면이 있고, 길이 안에서만, 같은 도구는 guard 안에 다시 움찔하지 않는다', () => {
  for (const id of TOWER_IDS) {
    const spec = TELLS[id];
    if (id === 'bounty') {
      assert.equal(spec, undefined, '바운티는 박자 없이 반짝인다');
      continue;
    }
    assert.ok(spec, `${id} 움찔`);
    assert.ok(tellFrame(id, 0) >= 0, `${id} 처음 장면`);
    assert.equal(tellFrame(id, spec.len), -1, `${id} 길이 뒤`);
    assert.equal(tellFrame(id, -1), -1);
    // ×5 에서도 1초에 5 번까지만 깜빡인다
    if (spec.guard) assert.ok(spec.guard >= 200 && spec.guard >= spec.len, `${id} guard`);
  }
  assert.deepEqual([...tellShift('revert', 10, 0, 0)], [1, 0], '되돌리기는 감았다가');
  assert.deepEqual([...tellShift('revert', 70, 0, 0)], [-2, 0], '화살표 쪽으로');
  assert.deepEqual([...tellShift('revert', 200, 0, 0)], [0, 0]);
  assert.deepEqual([...tellShift('force', 20, 1, 0)], [-1, 0], '장갑 반대쪽으로 반동');
  assert.deepEqual([...tellShift('duck', 20, 0, 0)], [0, -1], '꽥 하며 폴짝');
  assert.deepEqual([...tellShift('log', 20, 0, 0)], [0, 0]);
});

test('장갑 묶음: 방향마다 하나 (최대 3), 맞은 순서, 도구 쪽이 0 이면 밀린 쪽', () => {
  const h = (x: number, y: number, dx = 0, dy = -1) => ({ i: 0, x, y, dx, dy, hazard: 'wall' as const });
  const g = fistGroups(4.5, 3.5, [h(4.6, 2.5), h(5, 2.5), h(3.5, 3.4), h(4.5, 4.5), h(5.5, 3.6), h(4.5, 3.5, 0, 1)]);
  assert.deepEqual(
    g.map((x) => [x.fx, x.fy, x.x, x.y]),
    [
      [0, -1, 4.6, 2.5],
      [-1, 0, 3.5, 3.4],
      [0, 1, 4.5, 4.5],
    ],
  );
  assert.deepEqual(
    fistGroups(4.5, 3.5, [h(4.5, 3.5, 1, 0)]).map((x) => [x.fx, x.fy]),
    [[1, 0]],
  );
  assert.deepEqual(fistGroups(4.5, 3.5, []), []);
});

test('버그 자리 모음: id 로 찾고, 맵에 들어온 가장 가까운 것 (얼어 있는 것만 · 뺄 것 빼고)', () => {
  const c = new BugCache();
  c.add(10, 'bug', 1, 1, 10, 8, 3, 0, 0);
  c.add(11, 'bug', 1.3, 1, 10, 8, 4, 0, 1);
  c.add(12, 'bug', 1, 1.05, 10, 8, 0.2, 0, 1);
  assert.equal(c.index(11), 1);
  assert.equal(c.index(99), -1);
  assert.equal(c.nearest(1, 1, 0.8), 0);
  assert.equal(c.nearest(1, 1, 0.8, true), 1, '얼어 있는 것만 (맵 밖의 12 는 빼고)');
  assert.equal(c.nearest(1, 1, 0.8, false, [10]), 1);
  assert.equal(c.nearest(1, 1, 0.8, false, new Set([10])), 1, '빼는 목록은 Set 으로도');
  assert.equal(c.nearest(5, 5, 0.8), -1);
  assert.equal(c.nearest(1, 1, 0.8, false, undefined, 'off_by_one'), -1, '그 종류만');
  c.add(14, 'off_by_one', 1.5, 1, 12, 12, 5, 0, 0);
  assert.equal(c.nearest(1, 1, 0.8, false, undefined, 'off_by_one'), 3);
  assert.equal(c.nearest(1, 1, 0.8, false, undefined, 'bug'), 0);
  assert.ok(c.any(1.2, 1, 0.2));
  assert.ok(!c.any(3, 3, 0.5));
  // 얼어 보이는가: 처음에는 얼어 있는 것 그대로
  assert.deepEqual([c.ice[0], c.ice[1], c.ice[2], c.ice[3]], [0, 1, 1, 0]);
  c.reset();
  assert.equal(c.n, 0);
  assert.equal(c.index(10), -1);
  // 다음 프레임: 자리가 바뀐 버그는 새 자리로, 빠진 버그는 (지난 자리에 다른 버그가 와도) 찾지 못한다
  c.add(12, 'bug', 1, 1, 10, 8, 0.3, 0, 0);
  c.add(13, 'bug', 2, 1, 10, 8, 1, 0, 0);
  assert.equal(c.index(12), 0);
  assert.equal(c.index(13), 1);
  assert.equal(c.index(10), -1);
  assert.equal(c.index(11), -1);
});

test('눈송이 갈래가 닿는 때: 한가운데는 0, 멀수록 늦고, 사거리 끝에서 BURST_MS, 그 밖도 BURST_MS', () => {
  const R = 32;
  assert.equal(spokeAt(0, R), 0);
  assert.equal(spokeAt(-5, R), 0);
  assert.equal(spokeAt(R, R), BURST_MS);
  assert.equal(spokeAt(R * 2, R), BURST_MS);
  assert.equal(spokeAt(10, 0), 0, '사거리 0');
  let prev = 0;
  for (let d = 1; d < R; d++) {
    const t = spokeAt(d, R);
    assert.ok(t > prev && t < BURST_MS, `${d}: ${t}`);
    // 거꾸로 풀기가 맞다: 그때 갈래 끝 = d
    const k = t / BURST_MS;
    assert.ok(Math.abs(R * (1 - (1 - k) * (1 - k)) - d) < 1e-9, `${d}`);
    prev = t;
  }
});

test('모양이 틀린 일은 던지지 않고 묶지 않는다', () => {
  const lb = tower(1, 'lb', 4, 3);
  const bad = [
    { t: 'beam', x1: NaN, y1: 3.5, x2: 1, y2: 1, tower: 'lb' },
    { t: 'beam', x1: 4.5, y1: 3.5, x2: 1, y2: 1, tower: 'nope' },
    { t: 'hit', x: 'a', y: 1, splash: 0, tower: 'log' },
    { t: 'hit', x: 1, y: 1, splash: 0, tower: 'nope' },
    { t: 'stun', x: 1, y: Infinity, r: 2 },
    { t: 'shove', x: 1, y: 1 },
    { t: 'slam', x: 1, y: 1, dx: 0, dy: 1, hazard: 'lava' },
    { t: 'shove', x: 1.5, y: 1.5, r: 1 },
    { t: 'fall', x: null, y: 1, dx: 0, dy: 1, kind: 'bug', bounty: 1 },
    null,
    { t: 'knock', x1: 1, y1: 1 },
  ] as unknown as GameEvent[];
  const { attacks, used } = planAttacks(bad, [lb]);
  assert.equal(attacks.length, 1, '마지막 밀치기 하나만');
  assert.equal(attacks[0]!.a.k, 'shove');
  assert.deepEqual((attacks[0]!.a as Extract<Attack, { k: 'shove' }>).hits, [], '모르는 hazard 는 붙이지 않는다');
  assert.deepEqual([...used], [0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0]);
});

test('효과 종류마다 한도가 있다 (새 효과 모두)', () => {
  for (const k of ['chip', 'splash', 'check', 'laser', 'lockon', 'bits', 'scan', 'burst', 'locks', 'chain', 'undo', 'rewind', 'fist', 'pow', 'ember', 'quack', 'cup', 'coin', 'stamp'] as const) {
    assert.ok((FX_CAPS[k] ?? 0) > 0, k);
  }
});

test('실제 시뮬레이션의 일로: 빔 · 얼림 · 밀치기는 모두 묶이고 쏜 도구를 찾는다', () => {
  // 12 종을 ★1 로 깔고 (실제로는 덱이 5 종이지만 규칙은 같다) 웨이브를 돌리며 상태 하나 (×1 이면 3 틱) 씩 묶어 본다
  const s = newGame('main');
  s.money = 1e12;
  const rng = seededRng(3);
  for (let i = 0; i < ULIMIT; i++) install(s, rng);
  s.towers.forEach((t, i) => {
    t.kind = TOWER_IDS[i % TOWER_IDS.length]!;
    t.level = 0;
  });
  // 버그가 도구들 사이까지 들어오는 웨이브 (탄 · 밀치기 · 되돌리기가 모두 나온다)
  s.wave = 14;
  s.lives = 1e6;
  const seen: Record<string, number> = {};
  for (let wave = 0; wave < 2; wave++) {
    if (s.status === 'build') startWave(s);
    for (let tick = 0; tick < 30 * 30 && s.status === 'wave'; tick += 3) {
      for (let k = 0; k < 3; k++) step(s);
      const events = snapshotOf(s, 1, false, s.events).events;
      s.events = [];
      const { attacks, used } = planAttacks(events, s.towers);
      events.forEach((e, i) => {
        if (e.t === 'beam' || e.t === 'stun' || e.t === 'shove' || e.t === 'hit') assert.equal(used[i], 1, `${e.t} 묶임`);
        if (e.t === 'slam') assert.equal(used[i], 1, 'slam 은 바로 뒤의 밀치기에');
        if (e.t === 'beam' && e.tower === 'revert') {
          const k = events[i + 1];
          if (k?.t === 'knock') assert.equal(used[i + 1], 1, 'knock 은 그 빔에');
        }
      });
      for (const p of attacks) {
        seen[p.a.k] = (seen[p.a.k] ?? 0) + 1;
        if (p.a.k === 'ray' && p.a.knock) seen.knock = (seen.knock ?? 0) + 1;
        if (p.a.k !== 'hit') assert.ok(p.a.src, `${p.a.k} 를 쏜 도구`);
        else assert.ok(p.a.src, `${p.a.tower} 탄을 쏜 도구 짐작`);
        if (p.a.k === 'chain') assert.ok(p.a.pts.length >= 4 && p.a.pts.length <= 22);
      }
    }
    if (s.status !== 'build') break;
  }
  for (const k of ['hit', 'ray', 'chain', 'stun', 'shove', 'knock']) assert.ok((seen[k] ?? 0) > 0, `${k} 가 나왔다 (${JSON.stringify(seen)})`);
});

test('git push --force 로 쓰러짐: 부딪힌 자리의 kill 은 그 밀치기에 붙고, 쓰러뜨린 밀치기는 늦추지 않는다', () => {
  const f1 = tower(1, 'force', 4, 3);
  const ev: GameEvent[] = [
    { t: 'hit', x: 1, y: 1, splash: 0, tower: 'log' },
    { t: 'slam', x: 4.5, y: 2.5, dx: 0, dy: -1, hazard: 'spike' },
    { t: 'slam', x: 4.5, y: 2.5, dx: 0, dy: -1, hazard: 'spike' },
    { t: 'slam', x: 5.2, y: 2.5, dx: 0, dy: -1, hazard: 'wall' },
    { t: 'shove', x: 4.5, y: 3.5, r: 1.1 },
    { t: 'kill', x: 4.5, y: 2.5, kind: 'bug', bounty: 4 },
    { t: 'kill', x: 4.5, y: 2.5, kind: 'off_by_one', bounty: 5 },
    { t: 'kill', x: 7, y: 7, kind: 'bug', bounty: 3 },
  ];
  const { attacks, used } = planAttacks(ev, [f1]);
  const p = attacks.find((x) => x.a.k === 'shove')!;
  const sh = p.a as Extract<Attack, { k: 'shove' }>;
  assert.deepEqual(
    sh.kills,
    [
      { i: 5, hit: 0, x: 4.5, y: 2.5, kind: 'bug', bounty: 4 },
      { i: 6, hit: 1, x: 4.5, y: 2.5, kind: 'off_by_one', bounty: 5 },
    ],
    '같은 자리에서 둘이 쓰러지면 부딪힘 하나에 하나씩',
  );
  assert.deepEqual([...used], [1, 1, 1, 1, 1, 1, 1, 0], '멀리서 쓰러진 것은 따로');
  assert.equal(attackDelay(p, ev.length, killPoints(ev)), 0, '쓰러뜨린 밀치기는 바로 (장갑이 늦게 빈자리를 치지 않게)');
  // 쓰러뜨리지 않은 밀치기는 순서대로 늦춘다
  const alive = planAttacks(ev.slice(0, 5), [f1]).attacks.find((x) => x.a.k === 'shove')!;
  assert.equal(attackDelay(alive, 40, []), staggerMs(alive.i, 40));
  // kill 이 붙지 않았어도 (다른 도구가 마무리) 부딪힌 자리 가까이서 쓰러졌으면 늦추지 않는다. 떨어짐만 가까우면 (버티는 시간이 있다) 늦춘다
  const hit = (hazard: 'wall' | 'fall') => ({ i: 8, x: 4.5, y: 2.5, dx: 0, dy: -1, hazard });
  const shove = (hazard: 'wall' | 'fall'): Planned => ({ i: 9, a: { k: 'shove', x: 4.5, y: 3.5, r: 1.1, src: null, hits: [hit(hazard)], kills: [] } });
  assert.equal(attackDelay(shove('wall'), 40, [4.6, 2.5]), 0);
  assert.equal(attackDelay(shove('fall'), 40, [4.6, 2.5]), staggerMs(9, 40));
  assert.equal(attackDelay(shove('wall'), 40, [6, 2.5]), staggerMs(9, 40));
});

test('떨어짐은 그 버그를 도구 반대쪽으로 민 밀치기에 붙는다 (겹친 두 도구)', () => {
  // 길 (y 2.5) 위의 버그에 위 (4,1) · 아래 (4,3) 두 도구가 함께 닿는다
  const up = tower(1, 'force', 4, 1);
  const down = tower(2, 'force', 4, 3);
  const plan = (dx: number, dy: number) => {
    const ev: GameEvent[] = [
      { t: 'shove', x: 4.5, y: 3.5, r: 1.1 },
      { t: 'shove', x: 4.5, y: 1.5, r: 1.1 },
      { t: 'fall', x: 4.5, y: 2.5, dx, dy, kind: 'bug', bounty: 4 },
    ];
    const r = planAttacks(ev, [up, down]);
    return { hits: only(r.attacks, 'shove').map((a) => a.hits.map((h) => h.i)), used: [...r.used] };
  };
  assert.deepEqual(plan(0, -1).hits, [[2], []], '위로 떨어졌다: 아래 도구가 밀었다 (더 늦은 위 도구가 아니라)');
  assert.deepEqual(plan(0, 1).hits, [[], [2]], '아래로 떨어졌다: 위 도구');
  const side = plan(1, 0);
  assert.deepEqual(side.hits, [[], []], '어느 도구에서도 멀어지는 쪽이 아니면 붙이지 않는다');
  assert.deepEqual(side.used, [1, 1, 0]);
});

test('실제 시뮬레이션: 낭떠러지 · 가시 맵에서 떨어짐은 모두 밀치기에 붙고, 부딪혀 쓰러진 kill 은 그 부딪힘에', () => {
  let falls = 0;
  let shoveKills = 0;
  for (const map of MAP_IDS) {
    const g = mapGeo(map);
    if (!g.pits.size && !g.spikes.size) continue;
    const s = newGame(map);
    s.money = 1e12;
    const rng = seededRng(5);
    for (const key of shoveSpots(map, 'force')) {
      const [col, row] = key.split(',').map(Number) as [number, number];
      const t = install(s, rng, col, row);
      if (t) {
        t.kind = 'force';
        t.level = 0;
      }
      if (s.towers.length >= ULIMIT) break;
    }
    s.wave = 4;
    s.lives = 1e6;
    startWave(s);
    for (let tick = 0; tick < 30 * 40 && s.status === 'wave'; tick += 3) {
      for (let k = 0; k < 3; k++) step(s);
      const events = snapshotOf(s, 1, false, s.events).events;
      s.events = [];
      const { attacks, used } = planAttacks(events, s.towers);
      events.forEach((e, i) => {
        if (e.t === 'fall') {
          falls++;
          assert.equal(used[i], 1, `${map}: 떨어짐이 밀치기에 붙었다`);
        }
      });
      for (const p of attacks) {
        if (p.a.k !== 'shove') continue;
        const a = p.a;
        for (const h of a.hits) {
          if (h.hazard === 'fall') assert.ok((h.x - a.x) * h.dx + (h.y - a.y) * h.dy > 0, '도구 반대쪽으로 밀었다');
        }
        for (const k of a.kills) {
          shoveKills++;
          const h = a.hits[k.hit]!;
          assert.ok(h.hazard !== 'fall' && h.x === k.x && h.y === k.y, '쓰러진 자리 = 부딪힌 자리');
        }
      }
    }
  }
  assert.ok(falls > 0, `떨어짐이 나왔다 (${falls})`);
  assert.ok(shoveKills > 0, `부딪혀 쓰러졌다 (${shoveKills})`);
});

test('효과 한도: 이미 보이기 시작한 것 가운데 가장 오래된 것만 지우고, 아직 보이지 않은 것은 지우지 않는다', () => {
  const list = [
    { kind: 'coin' as const, born: 100 },
    { kind: 'chip' as const, born: 50 },
    { kind: 'coin' as const, born: 80 },
    { kind: 'coin' as const, born: 120 },
    { kind: 'coin' as const, born: 200 },
  ];
  assert.equal(evictAt(list, 'coin', 150), 2, '가장 일찍 보인 금화');
  assert.equal(evictAt(list, 'chip', 150), 1);
  assert.equal(evictAt(list, 'coin', 80), -1, '지금 막 넣은 것 (born = now) 과 앞으로 띄울 것뿐이면 지우지 않는다');
  assert.equal(evictAt(list, 'pow', 999), -1);
});

test('웨이브를 마친 바운티의 금화: 받은 SP 에 따라 2 ~ 5, 바운티가 많으면 도구마다 줄여 모두 합쳐 한도 안', () => {
  assert.equal(coinCount(50, 1, false), 2);
  assert.equal(coinCount(160, 2, false), 3);
  assert.equal(coinCount(1000, 1, false), 5);
  assert.equal(coinCount(1000, 1, true), 2, '가벼운 모양은 반');
  assert.equal(coinCount(50, 1, true), 1);
  for (let tools = 1; tools <= ULIMIT; tools++) {
    for (const lite of [false, true]) {
      const n = coinCount(1000, tools, lite);
      assert.ok(n >= 1, `${tools} 개: 도구마다 적어도 하나`);
      assert.ok(n * tools <= FX_CAPS.coin!, `${tools} 개: 모두 ${n * tools} 개 ≤ 한도`);
    }
  }
  assert.ok((FX_CAPS.stamp ?? 0) >= ULIMIT, 'PAID 도장은 바운티마다 하나 (도구 수 한도만큼)');
});

test('화면이 타는 박자: 멈췄다 다시 움직여도 (창을 내렸다 와도) 도구마다 어긋난 박자 그대로 이어진다', () => {
  assert.equal(phaseNext(500, 1100, 200), 500);
  assert.equal(phaseNext(500, 1100, 500), 500);
  assert.equal(phaseNext(500, 1100, 501), 1600);
  assert.equal(phaseNext(500, 1100, 5000), 6000);
  const p: Pulse = { next: 100, at: -1, n: 0 };
  assert.equal(tickPulse(p, 99, 1100), false);
  assert.equal(tickPulse(p, 104, 1100), true);
  assert.deepEqual(p, { next: 1204, at: 104, n: 1 });
  assert.equal(holdPulses([p], 16, true), false, '흐르는 동안은 그대로');
  assert.equal(holdPulses([p], 16, false), true, '멈춘 동안은 미룬다');
  assert.equal(p.next, 1220);
  assert.equal(holdPulses([p], HOLD_GAP + 1, true), true, '그리지 않은 동안 (프레임 사이가 크게 벌어짐)');
  assert.equal(p.next, 1220 + HOLD_GAP + 1);

  // 커피 머신 둘 (어긋남 = coffeeFirst 의 차이) 을 60 fps 로 8초 돌린다. 2 ~ 5초에 멈춤, 또는 창을 내림
  const run = (gap: 'none' | 'pause' | 'hidden'): number[][] => {
    const ps: Pulse[] = [1, 2].map((id) => ({ next: coffeeFirst(id), at: -1e9, n: 0 }));
    const fired: number[][] = [[], []];
    let last = 0;
    for (let now = 16; now < 8000; now += 16) {
      const off = now >= 2000 && now < 5000;
      if (gap === 'hidden' && off) continue;
      const live = !(gap === 'pause' && off);
      holdPulses(ps, now - last, live);
      last = now;
      if (!live) continue;
      ps.forEach((q, k) => {
        if (tickPulse(q, now, COFFEE_EVERY)) fired[k]!.push(now);
      });
    }
    return fired;
  };
  const want = coffeeFirst(2) - coffeeFirst(1);
  assert.ok(want > 100);
  for (const gap of ['none', 'pause', 'hidden'] as const) {
    const f = run(gap);
    const n = Math.min(f[0]!.length, f[1]!.length);
    assert.ok(n >= 4, `${gap}: 박자를 탔다`);
    for (let j = 0; j < n; j++) {
      const d = f[1]![j]! - f[0]![j]!;
      assert.ok(Math.abs(d - want) <= 32, `${gap}: ${j} 번째 커피의 어긋남 ${d} (≈ ${want}), 한꺼번에 내리지 않는다`);
    }
    if (gap !== 'none') assert.ok(!f[0]!.some((t) => t >= 2000 && t < 5000), `${gap}: 멈춘 동안 타지 않는다`);
  }
});

test('막 나간 탄: 지난 상태에 없던 탄이 같은 종류 도구 가까이 있으면 그 도구가 막 쏜 것, 그 탄이 닿으면 다시 움찔하지 않는다', () => {
  const a = tower(1, 'log', 4, 3);
  const b = tower(2, 'log', 5, 3);
  const t = tower(3, 'test', 2, 3);
  const ai = tower(4, 'ai', 7, 3);
  const all = [a, b, t, ai];
  const sh = (kind: TowerId, x: number, y: number) => ({ tower: kind, x, y });
  const w = new ShotWatch();
  // 첫 상태: a 에서 위로 0.3 칸 (막 나감), t 에서 위로 0.6 칸 (막 나감), 멀리 날아가는 log 탄
  const s1 = () => [sh('log', 4.5, 3.2), sh('test', 2.5, 2.9), sh('log', 4.5, 1.5)];
  assert.deepEqual(
    w.update(s1(), all, 0).map((x) => x.id),
    [1, 3],
  );
  assert.deepEqual(w.update(s1(), all, 16), [], '같은 상태 (프레임마다 새로 만든 같은 목록)');
  // 다음 상태: 탄이 0.9 칸씩 갔다 (막 나간 것이 아니다)
  assert.deepEqual(w.update([sh('log', 4.5, 2.3), sh('test', 2.5, 2.0)], all, 100), []);
  assert.equal(w.flying, 2);
  assert.ok(SHOT_NEAR < 0.9, '세 틱 (×1 의 상태 하나) 간 탄은 막 나간 것으로 보지 않는다');
  // 닿음: 본 탄이면 (그 도구에서 나간 쪽 줄 위) 그 도구 id, 한 번만
  assert.equal(w.landed('test', 2.5, 5.5, 300), -1, '나간 쪽 반대');
  assert.equal(w.landed('ai', 4.6, 1.2, 300), -1, '다른 종류');
  assert.equal(w.landed('log', 4.6, 1.2, 300), 1);
  assert.equal(w.landed('log', 4.6, 1.2, 310), -1, '이미 닿았다: 보지 못한 탄은 닿을 때 움찔한다');
  assert.equal(w.landed('test', 2.6, 1.6, 320), 3);
  assert.equal(w.flying, 0);
  // 닿지 않으면 SHOT_WAIT 뒤에 잊는다
  assert.deepEqual(
    w.update([sh('log', 4.5, 3.8)], all, 2000).map((x) => x.id),
    [1],
  );
  assert.equal(w.landed('log', 4.5, 6, 2000 + SHOT_WAIT + 1), -1);
  assert.equal(w.flying, 0);
  // 같은 종류 두 도구 사이의 탄: 움찔하고 있지 않은 쪽
  assert.deepEqual(
    w.update([sh('log', 5, 3.17)], [a, b], 3100, (id) => id === 1).map((x) => x.id),
    [2],
    '두 도구에서 모두 0.6 (두 틱)',
  );
  assert.deepEqual(
    w.update([sh('log', 5, 3.83)], [a, b], 3200, (id) => id === 2).map((x) => x.id),
    [1],
  );
  // 그 종류 도구가 가까이 없으면 아무것도 (다른 종류 도구 옆의 탄)
  assert.deepEqual(w.update([sh('test', 4.5, 3.2)], [a, b], 3300), []);
  // 뒤 도구 (a2) 의 탄이 앞 도구 (b2) 위를 지나간다: 거리가 틱마다 가는 거리 (SHOT_STEP) 의 정수 배인 a2 가 쏜 것, b2 는 아니다
  const a2 = tower(5, 'log', 4, 1);
  const b2 = tower(6, 'log', 4, 2);
  const w3 = new ShotWatch();
  assert.deepEqual(
    w3.update([sh('log', 4.5, 2.1)], [a2, b2], 0).map((x) => x.id),
    [5],
    'a2 에서 0.6, b2 에서 0.4',
  );
  assert.deepEqual(w3.update([sh('log', 4.5, 3.0)], [a2, b2], 100), [], '그 탄이 b2 를 0.5 지났다');
  assert.deepEqual(w3.update([sh('log', 4.5, 2.4)], [a2, b2], 200), [], 'a2 에서 0.9 (세 틱): b2 에서 0.1 이지만 b2 가 쏜 것이 아니다');
  assert.equal(w3.landed('log', 4.5, 4.5, 250), 5, 'a2 의 탄이 닿았다');
  assert.equal(w3.flying, 0, 'b2 가 쏜 것으로 기억한 탄이 없다');
  // 움직이지 않은 탄 (지난 상태와 같은 자리) 은 막 나간 것이 아니다
  const w2 = new ShotWatch();
  w2.update([sh('log', 4.5, 3.2)], all, 0);
  assert.deepEqual(w2.update([sh('log', 4.5, 3.2), sh('log', 4.5, 1.0)], all, 100), []);
});

test('실제 시뮬레이션: 새 탄은 같은 종류 도구 한가운데에서 정확히 SHOT_STEP (한 틱) 떨어져 있다 (탄 빠르기가 바뀌면 SHOT_STEP 도 바꾼다)', () => {
  const s = newGame('main');
  s.money = 1e12;
  const rng = seededRng(5);
  for (let i = 0; i < ULIMIT; i++) install(s, rng);
  s.towers.forEach((t, i) => {
    t.kind = i % 2 ? 'log' : 'test';
    t.level = 0;
  });
  s.wave = 6;
  s.lives = 1e6;
  startWave(s);
  const seen = new Set<number>();
  let n = 0;
  for (let tick = 0; tick < 30 * 20 && s.status === 'wave'; tick++) {
    step(s);
    s.events = [];
    for (const sh of s.shots) {
      if (seen.has(sh.id)) continue;
      seen.add(sh.id);
      let near = Infinity;
      for (const t of s.towers) if (t.kind === sh.tower) near = Math.min(near, Math.abs(Math.hypot(sh.x - t.col - 0.5, sh.y - t.row - 0.5) - SHOT_STEP));
      assert.ok(near < 1e-9, `${sh.tower} 탄 ${sh.id}: 한 틱 뒤 쏜 도구에서 SHOT_STEP (어긋남 ${near})`);
      n++;
    }
  }
  assert.ok(n > 10, `탄이 나왔다 (${n})`);
});

test('멈췄다 다시 움직여 닿은 탄: 멈춘 동안 기다리는 시계도 멈춰서 (hold), 쏠 때 움찔한 도구가 닿을 때 또 움찔하지 않는다', () => {
  const a = tower(1, 'log', 4, 3);
  const fired = (): ShotWatch => {
    const w = new ShotWatch();
    assert.deepEqual(
      w.update([{ tower: 'log', x: 4.5, y: 3.2 }], [a], 0).map((t) => t.id),
      [1],
    );
    return w;
  };
  // 쏜 뒤 3초 멈춤 (60 fps 로 그리는 동안 프레임마다 미룬다), 다시 움직여 0.3초 뒤에 닿는다
  const w = fired();
  for (let now = 16; now <= 3000; now += 16) w.hold(16);
  w.hold(0);
  w.hold(NaN);
  assert.equal(w.landed('log', 4.5, 1.5, 3300), 1, '멈춘 만큼 기다린다');
  // 미루지 않으면 SHOT_WAIT 가 지나 잊는다 (그래서 닿을 때 또 움찔했다)
  assert.equal(fired().landed('log', 4.5, 1.5, 3300), -1);
  // 창을 내렸다 오면 한 번에 크게 미룬다
  const w2 = fired();
  w2.hold(60_000);
  assert.equal(w2.landed('log', 4.5, 1.5, 60_300), 1);
  // 멈춘 시간이 지나면 다시 SHOT_WAIT 뒤에 잊는다
  const w3 = fired();
  w3.hold(2000);
  assert.equal(w3.landed('log', 4.5, 1.5, 2000 + SHOT_WAIT + 1), -1);
});

test('너무 밀려 버린 밀치기 묶음: 거기 붙어 따로 그려지지 않는 쓰러짐 · 떨어짐의 +N 은 남긴다', () => {
  const f1 = tower(1, 'force', 4, 3);
  const ev: GameEvent[] = [
    { t: 'slam', x: 4.5, y: 2.5, dx: 0, dy: -1, hazard: 'spike' },
    { t: 'shove', x: 4.5, y: 3.5, r: 1.1 },
    { t: 'kill', x: 4.5, y: 2.5, kind: 'bug', bounty: 4 },
    { t: 'fall', x: 3.5, y: 3.5, dx: -1, dy: 0, kind: 'off_by_one', bounty: 6 },
  ];
  // 앞에 이것이 오고 뒤에 일이 많이 쌓였다
  const n = BACKLOG_N + 50;
  for (let i = ev.length; i < n; i++) ev.push({ t: 'hit', x: 9, y: 9, splash: 0, tower: 'log' });
  const { attacks, used } = planAttacks(ev, [f1]);
  const p = attacks.find((x) => x.a.k === 'shove')!;
  assert.equal(attackDelay(p, n, killPoints(ev)), null, '그리지 않는 묶음');
  assert.deepEqual([used[2], used[3]], [1, 1], '쓰러짐 · 떨어짐은 묶음에 들어가 따로 그리지 않는다');
  assert.deepEqual(droppedRewards(p.a), [
    { x: 4.5, y: 2.5, bounty: 4, kill: true },
    { x: 3.5, y: 3.5, bounty: 6, kill: false },
  ]);
  // 밀치기가 아닌 묶음에는 붙은 쓰러짐이 없다. 떨어짐의 돈이 수가 아니면 0
  const hit = attacks.find((x) => x.a.k === 'hit')!;
  assert.deepEqual(droppedRewards(hit.a), []);
  const odd: Attack = { k: 'shove', x: 4.5, y: 3.5, r: 1.1, src: null, kills: [], hits: [{ i: 0, x: 3.5, y: 3.5, dx: -1, dy: 0, hazard: 'fall', kind: 'bug' }] };
  assert.deepEqual(droppedRewards(odd), [{ x: 3.5, y: 3.5, bounty: 0, kill: false }]);
});

test('체력 막대가 뒤 버그에 덮이는가: 흔들림 · 부딪힘을 뺀 자리와 그림의 칠한 칸으로, 덮였던 막대는 1px 넓혀 본다', () => {
  const painted = (ch: string): boolean => !!PAL[ch];
  // bug: '.k......k.' 맨 윗줄은 1 ~ 8 만 칠한다
  const sp = rowSpans(ENEMY_ART.bug, painted);
  assert.equal(sp.length, ENEMY_ART.bug.length * 2);
  assert.deepEqual([sp[0], sp[1]], [1, 8]);
  assert.deepEqual([...rowSpans(['....', '.kk.'], painted)], [1, 0, 1, 2], '빈 줄은 처음 > 끝');
  assert.ok(!spansHit(rowSpans(['....'], painted), 0, 0, 0, 0, 4, 1));
  // 칠한 칸이 걸치면 덮인다, 투명한 귀퉁이만 걸치면 아니다
  assert.ok(spansHit(sp, 75, 86, 74, 84, 12, 4));
  assert.ok(!spansHit(sp, 85, 87, 74, 84, 12, 4), '왼쪽 위 투명한 칸만 막대 오른쪽 아래 귀퉁이에 걸친다');
  assert.ok(spansHit(sp, 84, 87, 74, 84, 12, 4));
  assert.ok(!spansHit(sp, 75, 88, 74, 84, 12, 4), '막대 바로 아래');

  const spanOf = (k: string) => rowSpans(ENEMY_ART[k as 'bug'], painted);
  // 0: 막대가 있는 버그 (5, 5) → 막대 (바탕) 는 x 74 ~ 86, y 84 ~ 88 (논리 픽셀). 1: 뒤에 그리는 버그
  assert.equal(barWidth(10), 10);
  assert.equal(barWidth(16), 14);
  const pair = (x1: number, y1: number, drawn = true): BugCache => {
    const c = new BugCache();
    c.add(10, 'bug', 5, 5, 10, 8, 4, 0, 0);
    c.add(11, 'bug', x1, y1, 10, 8, 5, 0, 0);
    // 그린 자리 (흔들림 ±1px 이 든 것) 는 그렸는지만 본다
    c.gx[0] = 0;
    c.gy[0] = 0;
    c.gx[1] = drawn ? 123 : NaN;
    c.gy[1] = drawn ? 456 : NaN;
    return c;
  };
  // 뒤 버그의 윗줄이 막대에 걸친다 (그림 왼쪽 위 75, 86)
  const over = pair(80 / 16, 90 / 16);
  assert.ok(over.barCovered(0, spanOf));
  over.gy[1] = 457;
  assert.ok(over.barCovered(0, spanOf), '흔들려 그린 자리가 바뀌어도 답은 같다');
  assert.ok(!over.barCovered(1, spanOf), '앞에 그린 버그는 막대를 덮지 않는다');
  assert.ok(!pair(80 / 16, 90 / 16, false).barCovered(0, spanOf), '그리지 않은 버그 (맵 밖)');
  // 투명한 귀퉁이만 걸친다 (그림 왼쪽 위 85, 87)
  assert.ok(!pair(90 / 16, 91 / 16).barCovered(0, spanOf));
  // 막대 바로 아래 (그림 위 88): 그냥은 덮이지 않고, 덮였던 막대 (1px 넓혀 본다) 는 덮인 그대로
  const below = pair(80 / 16, 92 / 16);
  assert.ok(!below.barCovered(0, spanOf, 0));
  assert.ok(below.barCovered(0, spanOf, 1));
  assert.ok(!pair(80 / 16, 93 / 16).barCovered(0, spanOf, 1), '1px 넘게 떨어지면 맨 위로');
});

test('distOnPath: 길 위의 점 → 길 위 거리 (pathPoint 의 반대)', () => {
  for (const map of MAP_IDS) {
    const geo = mapGeo(map);
    for (const d of [0.3, 2.9, 3, 4.37, geo.length / 2, geo.length - 0.2]) {
      const [x, y] = pathPoint(map, d);
      assert.ok(Math.abs(distOnPath(geo, x, y) - d) < 1e-6, `${map} ${d}`);
    }
  }
});

test('matchRemoved: 빠진 버그마다 지난 상태의 버그 하나 (앞서 간 만큼으로, 같이 쓰지 않고)', () => {
  const geo = mapGeo('main');
  const at = (d: number): [number, number] => pathPoint('main', d);
  const fall = (d: number, kind: 'typo' | 'flaky_test' | 'bug' = 'typo'): GameEvent => {
    const [x, y] = at(d);
    return { t: 'fall', x, y, dx: 0, dy: 1, kind, bounty: 1 };
  };
  const kill = (d: number, kind: 'typo' | 'bug' = 'typo'): GameEvent => {
    const [x, y] = at(d);
    return { t: 'kill', x, y, kind, bounty: 1 };
  };
  const gone = (...g: [number, Gone][]) => new Map<number, Gone>(g);
  const walk = (dist: number, kind: Gone['kind'] = 'typo'): Gone => ({ kind, dist, stun: false });
  const ice = (dist: number, kind: Gone['kind'] = 'typo'): Gone => ({ kind, dist, stun: true });

  // 같이 밀린 오타 둘 (0.44 칸 사이, 둘 다 0.3 칸 더 걸었다): 가까운 짝부터면 한 칸씩 밀려 짝지어진다
  const pair = gone([1, walk(5)], [2, walk(4.56)]);
  assert.deepEqual(matchRemoved([fall(5.3), fall(4.86)], pair, geo, 3), [1, 2]);
  assert.deepEqual(matchRemoved([fall(4.86), fall(5.3)], pair, geo, 3), [2, 1]);
  // 깨지는 테스트 둘 (앞 B 4.8, 뒤 A 4.0, 둘 다 0.5 칸): 서로 바뀌지 않는다
  const flaky = gone([7, walk(4.8, 'flaky_test')], [8, walk(4.0, 'flaky_test')]);
  assert.deepEqual(matchRemoved([fall(4.5, 'flaky_test'), fall(5.3, 'flaky_test')], flaky, geo, 3), [8, 7]);
  // 언 A 는 제자리, 걷던 B 는 A 를 앞질렀다: 둘 다 자기 짝 (B 가 A 의 얼음 모양을 빌리지 않는다)
  const passed = gone([1, ice(5)], [2, walk(4.8)]);
  assert.deepEqual(matchRemoved([fall(5), fall(5.3)], passed, geo, 3), [1, 2]);
  assert.deepEqual(matchRemoved([fall(5.3), fall(5)], passed, geo, 3), [2, 1]);
  // 언 버그는 FROZEN_MATCH 안에서만, 걷는 버그는 일보다 MATCH_BEHIND 넘게 앞서 있으면 짝이 아니다, 걸을 수 있는 만큼 (matchWindow) 넘게 뒤여도
  assert.deepEqual(matchRemoved([fall(5 + FROZEN_MATCH + 0.05)], gone([1, ice(5)]), geo, 3), [-1]);
  assert.deepEqual(matchRemoved([fall(5 - MATCH_BEHIND - 0.05)], gone([1, walk(5)]), geo, 3), [-1]);
  assert.deepEqual(matchRemoved([fall(5 + matchWindow('typo', 1) + 0.05)], gone([1, walk(5)]), geo, 1), [-1]);
  assert.deepEqual(matchRemoved([fall(5 + matchWindow('typo', 1) - 0.05)], gone([1, walk(5)]), geo, 1), [1]);
  // 다른 종류는 보지 않는다. 다른 도구에 쓰러진 버그 (kill) 도 자기 버그를 차지한다
  assert.deepEqual(matchRemoved([fall(5.3, 'bug')], pair, geo, 3), [-1]);
  assert.deepEqual(matchRemoved([kill(4.86), fall(5.3), { t: 'wave_start' } as GameEvent], pair, geo, 3), [2, 1, -1]);
  // 버그가 하나뿐이면 더 가까운 일만
  assert.deepEqual(matchRemoved([fall(5.4), fall(5.1)], gone([1, walk(5)]), geo, 1), [-1, 1]);
  // 빠진 버그가 없으면 모두 -1
  assert.deepEqual(matchRemoved([fall(5)], new Map(), geo, 1), [-1]);
  // 같은 종류가 아주 많이 함께 빠지면 가까운 짝부터 (모두 제 짝)
  const many = new Map<number, Gone>();
  const evs: GameEvent[] = [];
  for (let k = 0; k < 14; k++) {
    many.set(100 + k, walk(3.2 + k * 0.4));
    evs.push(fall(3.2 + k * 0.4 + 0.05));
  }
  assert.deepEqual(matchRemoved(evs, many, geo, 1), Array.from({ length: 14 }, (_, k) => 100 + k));
});
