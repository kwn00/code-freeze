import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  TOWERS,
  TOWER_IDS,
  ULIMIT,
  install,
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
  FX_CAPS,
  STAGGER_MS,
  TELLS,
  attackDelay,
  axisDir,
  cellKey,
  coffeeFirst,
  firewallEvery,
  fistGroups,
  glintOn,
  isLite,
  killPoints,
  lifeMs,
  lifeScale,
  lineMatches,
  linePts,
  nextPick,
  planAttacks,
  ringUnits,
  shooterOf,
  spokeAt,
  staggerMs,
  tellFrame,
  tellShift,
  towerAtCenter,
  type Attack,
  type Planned,
} from './attackfx';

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
  assert.equal(c.nearest(5, 5, 0.8), -1);
  assert.ok(c.any(1.2, 1, 0.2));
  assert.ok(!c.any(3, 3, 0.5));
  // 얼어 보이는가: 처음에는 얼어 있는 것 그대로
  assert.deepEqual([c.ice[0], c.ice[1], c.ice[2]], [0, 1, 1]);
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
