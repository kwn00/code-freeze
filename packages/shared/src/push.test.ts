/** 2.2.0 의 규칙: 뒤로 밀기(git revert), 옆으로 밀치기(git push --force), 낭떠러지·가시 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COLS, ENEMIES, MAPS, MAP_IDS, MAX_STAR, ROWS, TOWERS, type EnemyId, type MapId, type TowerId } from './content';
import { ENTER_DIST, KNOCK_RULES, SHOVE_RULES, canBuildAt, mapGeo, newGame, pathPoint, step, type Enemy, type GameEvent, type State, type Tower } from './sim';

function enemy(s: State, kind: EnemyId, dist: number, hp?: number): Enemy {
  const h = hp ?? ENEMIES[kind].hp;
  const e: Enemy = { id: s.nextId++, kind, hp: h, maxHp: h, dist, slow: 1, burnDps: 0, burnLeft: 0, flash: 0, stunLeft: 0, stunImmune: 0, age: 0, knockImmune: 0 };
  s.enemies.push(e);
  return e;
}
/** 정한 도구를 정한 ★ 로 그 칸에 바로 세운다 (뽑기·돈을 거치지 않고 규칙만 볼 때). level 은 ★-1. 놓을 수 없는 칸이면 null */
function place(s: State, kind: TowerId, col: number, row: number, level = 0): Tower | null {
  if (!canBuildAt(s, col, row)) return null;
  const t: Tower = { id: s.nextId++, kind, col, row, level, cd: 0, aim: Math.PI / 2 };
  s.towers.push(t);
  return t;
}
/** 가장 높은 ★ (level) */
const TOP = MAX_STAR - 1;
function waveState(map: MapId = 'main'): State {
  const s = newGame(map);
  s.status = 'wave';
  s.wave = 20;
  s.money = 1e6;
  s.queue = [{ at: 9999, kind: 'bug' }]; // 웨이브가 끝나지 않게
  return s;
}
/** 길 위에서 칸 (c, r) 의 가운데에 서는 거리와 그 자리의 걷는 방향 */
function distAt(map: MapId, c: number, r: number): { dist: number; dir: [number, number] } | null {
  const g = mapGeo(map);
  for (let d = ENTER_DIST; d <= g.length; d += 0.5) {
    const [x, y] = pathPoint(map, d);
    if (Math.abs(x - (c + 0.5)) < 1e-9 && Math.abs(y - (r + 0.5)) < 1e-9) {
      const [x2, y2] = pathPoint(map, Math.min(g.length, d + 0.5));
      const [x0, y0] = pathPoint(map, Math.max(0, d - 0.5));
      return { dist: d, dir: [Math.sign(x2 - x0), Math.sign(y2 - y0)] };
    }
  }
  return null;
}
const kinds = (s: State, t: GameEvent['t']): GameEvent[] => s.events.filter((e) => e.t === t);

/**
 * 위험한 칸 하나를 쓸 수 있는 자리: 그 칸 바로 옆의 길 칸(곧게 지나가는 곳)과, 길 건너편의 지을 수 있는 칸.
 * 반대편에 force 를 지으면 그 길 칸의 버그를 위험한 칸으로 밀칠 수 있다
 */
function hazardSpot(map: MapId, cell: readonly [number, number]): { lane: [number, number]; dist: number; tower: [number, number] } | null {
  const g = mapGeo(map);
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
    const lane: [number, number] = [cell[0] - dx, cell[1] - dy];
    if (!g.tiles.has(`${lane[0]},${lane[1]}`)) continue;
    const at = distAt(map, lane[0], lane[1]);
    if (!at) continue;
    // 길이 위험한 칸과 나란히(수직 방향으로 밀칠 수 있게) 지나가야 한다
    if ((at.dir[0] !== 0 && dx !== 0) || (at.dir[1] !== 0 && dy !== 0)) continue;
    const tower: [number, number] = [lane[0] - dx, lane[1] - dy];
    if (!canBuildAt(newGame(map), tower[0], tower[1])) continue;
    return { lane, dist: at.dist, tower };
  }
  return null;
}

test('git revert: 맞힌 버그를 길 뒤로 민다. 밀린 버그는 잠깐 다시 밀리지 않고, 무거운 버그는 절반만 밀린다', () => {
  const s = waveState();
  const t = place(s, 'revert', 0, 1)!; // main: 1열 세로 길(0~2행) 왼쪽
  assert.ok(t);
  const lv = TOWERS.revert.levels[0]!;
  const e = enemy(s, 'bug', 2.5, 1000);
  step(s);
  assert.ok(Math.abs(e.dist - (2.5 - lv.knock! + ENEMIES.bug.speed / 30)) < 1e-9, `${e.dist}`);
  assert.ok(e.knockImmune > 0);
  assert.equal(kinds(s, 'knock').length, 1);
  // 쿨다운이 돌아와도 면역이면 밀리지 않는다 (피해만)
  const before = e.dist;
  t.cd = 0;
  s.events.length = 0;
  step(s);
  assert.equal(kinds(s, 'knock').length, 0);
  assert.ok(e.dist > before);
  // 무거운 버그
  const s2 = waveState();
  place(s2, 'revert', 0, 1);
  const h = enemy(s2, 'tech_debt', 2.5, 1e6);
  step(s2);
  assert.ok(Math.abs(h.dist - (2.5 - lv.knock! * KNOCK_RULES.heavy + (ENEMIES.tech_debt.speed / 30))) < 1e-9, `${h.dist}`);
});

test('git revert: 맵 입구보다 뒤로는 밀지 않고, 밀 수 있는 버그를 먼저 고른다', () => {
  const s = waveState();
  place(s, 'revert', 0, 0);
  const gap = TOWERS.revert.levels[0]!.knock! * 0.6; // ★1 이 한 번 미는 거리보다 덜 남았다 (절반은 넘어서 밀 수는 있다)
  const e = enemy(s, 'bug', ENTER_DIST + gap, 1000);
  step(s);
  assert.ok(e.dist >= ENTER_DIST && e.dist < ENTER_DIST + 0.1, `${e.dist}`);
  assert.ok(Math.abs(e.knocked! - gap) < 1e-9, `${e.knocked}`);
  // 앞의 버그가 면역이면 뒤의 버그를 민다
  const s2 = waveState();
  place(s2, 'revert', 0, 1);
  const front = enemy(s2, 'bug', 2.5, 1000);
  front.knockImmune = 1;
  const back = enemy(s2, 'bug', 1.5, 1000);
  step(s2);
  assert.ok(back.dist < 1.5, '뒤의 버그를 밀었다');
  assert.ok(front.dist > 2.5, '면역인 앞의 버그는 그대로 걸었다');
});

test(`git revert: 한 버그는 모두 합쳐 ${KNOCK_RULES.budget}칸까지만 밀리고, 다 밀린 버그 대신 아직 밀 수 있는 버그를 고른다`, () => {
  // 가장 높은 ★ 로 쏜다. 칸 한도만 보려고 횟수 한도(pushes)는 잠깐 없앤다 (횟수 한도는 아래 테스트)
  const { pushes: realPushes } = KNOCK_RULES;
  try {
    KNOCK_RULES.pushes = Infinity;
    const s = waveState();
    const t = place(s, 'revert', 0, 1, TOP)!;
    const lv = TOWERS.revert.levels[t.level]!;
    const e = enemy(s, 'bug', 2.5, 1e9);
    let pushes = 0;
    for (let i = 0; i < 20; i++) {
      // 쿨다운·면역을 매번 풀고 같은 자리에 둔다: 그래도 budget 을 넘게 밀리지는 않는다
      t.cd = 0;
      e.knockImmune = 0;
      e.dist = 2.5;
      s.events.length = 0;
      step(s);
      pushes += kinds(s, 'knock').length;
    }
    assert.ok(Math.abs(e.knocked! - KNOCK_RULES.budget) < 1e-9, `${e.knocked}`);
    assert.equal(pushes, Math.ceil(KNOCK_RULES.budget / lv.knock! - 1e-9));
    // 다 밀린 앞 버그는 맞히기만 하고, 뒤에 아직 밀 수 있는 버그가 있으면 그쪽을 민다
    const back = enemy(s, 'bug', 1.5, 1e9);
    t.cd = 0;
    e.knockImmune = 0;
    step(s);
    assert.ok(back.dist < 1.5, '뒤의 버그를 밀었다');
  } finally {
    KNOCK_RULES.pushes = realPushes;
  }
  // 진짜 규칙(횟수 한도까지)에서도 가장 높은 ★ 이 한 버그를 칸 한도보다 더 밀지 못한다
  const s = waveState();
  const t = place(s, 'revert', 0, 1, TOP)!;
  const e = enemy(s, 'bug', 2.5, 1e9);
  for (let i = 0; i < 20; i++) {
    t.cd = 0;
    e.knockImmune = 0;
    e.dist = 2.5;
    step(s);
  }
  const knock = TOWERS.revert.levels[TOP]!.knock!;
  assert.ok(Math.abs(e.knocked! - Math.min(KNOCK_RULES.budget, KNOCK_RULES.pushes * knock)) < 1e-9, `${e.knocked}`);
  assert.equal(e.knocks, Math.min(KNOCK_RULES.pushes, Math.ceil(KNOCK_RULES.budget / knock - 1e-9)));
});

test(`git revert: 한 버그는 revert 가 몇 개든 모두 합쳐 ${KNOCK_RULES.pushes}번까지만 밀린다 (2.3.0). ★1 은 칸 한도보다 횟수 한도에 먼저 닿는다`, () => {
  const s = waveState();
  const a = place(s, 'revert', 0, 1)!; // main: 1열 세로 길(0~2행) 왼쪽
  const b = place(s, 'revert', 2, 1)!; // 같은 길의 오른쪽
  assert.ok(a && b);
  const lv = TOWERS.revert.levels[0]!;
  const e = enemy(s, 'bug', 2.5, 1e9);
  let pushes = 0;
  for (let i = 0; i < 10; i++) {
    // 면역을 매번 풀고 같은 자리에 둔다. 두 revert 가 번갈아 쏜다: 누가 밀었든 횟수는 함께 센다
    a.cd = i % 2 ? 99 : 0;
    b.cd = i % 2 ? 0 : 99;
    e.knockImmune = 0;
    e.dist = 2.5;
    s.events.length = 0;
    step(s);
    pushes += kinds(s, 'knock').length;
  }
  assert.equal(pushes, KNOCK_RULES.pushes);
  assert.equal(e.knocks, KNOCK_RULES.pushes);
  assert.ok(Math.abs(e.knocked! - KNOCK_RULES.pushes * lv.knock!) < 1e-9 && e.knocked! < KNOCK_RULES.budget, `${e.knocked}`);
  // 무거운 버그(보스)도 같다: 절반씩 두 번
  const s2 = waveState();
  const c = place(s2, 'revert', 0, 1)!;
  const boss = enemy(s2, 'boss_bug', 2.5, 1e9);
  for (let i = 0; i < 10; i++) {
    c.cd = 0;
    boss.knockImmune = 0;
    boss.dist = 2.5;
    step(s2);
  }
  assert.equal(boss.knocks, KNOCK_RULES.pushes);
  assert.ok(Math.abs(boss.knocked! - KNOCK_RULES.pushes * lv.knock! * KNOCK_RULES.heavy) < 1e-9, `${boss.knocked}`);
  // 다 밀린 버그 대신 아직 밀 수 있는 뒤의 버그를 민다
  const back = enemy(s, 'bug', 1.5, 1e9);
  a.cd = 0;
  b.cd = 99;
  e.knockImmune = 0;
  step(s);
  assert.ok(back.dist < 1.5, '뒤의 버그를 밀었다');
});

/**
 * 붙잡아 두기 판: 빈칸마다 revert·revert·러버덕·프리즈를 가장 높은 ★ 로 세우고 (ulimit 보다 훨씬 많다: 실제 판보다 센 판), 피해로는 쓰러지지 않는 버그 넷(회복하는 보스, 가장 느린 보스, 무거운 버그, 빠른 버그)을
 * 입구에 둔다. 넷이 모두 prod 에 닿을 때까지 걸린 게임 안 시간 (초, limit 에서 멈춘다). 고리 맵은 넷이 모두 한 바퀴를 돌 때까지.
 * rot 에 커피 머신을 넣으면 둘레의 프리즈·revert 가 더 자주 쏜다 (3.0.0)
 */
function holdSeconds(map: MapId, limit: number, rot: readonly TowerId[] = ['revert', 'revert', 'duck', 'freeze']): { sec: number; slow: Enemy[] } {
  const s = waveState(map);
  s.lives = 1e9;
  let i = 0;
  for (let r = 0; r < ROWS; r++)
    for (let c = 0; c < COLS; c++) if (canBuildAt(s, c, r)) place(s, rot[i++ % rot.length]!, c, r, TOP);
  const slow = [enemy(s, 'legacy_code', 0, 1e12), enemy(s, 'monolith', 0, 1e12), enemy(s, 'mem_leak', 0, 1e12), enemy(s, 'race_condition', 0, 1e12)];
  // 고리 맵 (4.0.0): prod 가 없다. 한 바퀴를 돌아 가용성을 깎으면 닿은 것으로 본다
  const reached = (e: Enemy): boolean => !s.enemies.includes(e) || (e.laps ?? 0) >= 1;
  let sec = 0;
  while (!slow.every(reached) && sec < limit) {
    for (let k = 0; k < 30; k++) step(s);
    s.events.length = 0;
    sec++;
  }
  return { sec, slow };
}

for (const map of MAP_IDS) {
  test(`${map}: 밀기·느리게·얼리기를 빈칸마다 가장 높은 ★ 로 쌓아도 버그는 10분 안에 prod 에 닿는다 (웨이브가 끝없이 길어지지 않는다)`, () => {
    const { sec, slow } = holdSeconds(map, 600);
    assert.ok(sec < 600, `${sec}초가 지나도 남아 있다`);
    for (const e of slow) assert.ok((e.knocked ?? 0) <= KNOCK_RULES.budget + 1e-9 && (e.knocks ?? 0) <= KNOCK_RULES.pushes, `${e.kind} ${e.knocked} ${e.knocks}`);
  });
}

test('커피 머신을 섞어 프리즈·revert 를 빠르게 해도 버그는 10분 안에 prod 에 닿는다 (3.0.0)', () => {
  const { sec, slow } = holdSeconds('main', 600, ['revert', 'coffee', 'freeze', 'duck', 'coffee', 'revert']);
  assert.ok(sec < 600, `${sec}초가 지나도 남아 있다`);
  for (const e of slow) assert.ok((e.knocked ?? 0) <= KNOCK_RULES.budget + 1e-9 && (e.knocks ?? 0) <= KNOCK_RULES.pushes, `${e.kind} ${e.knocked} ${e.knocks}`);
});

test('붙잡아 두기: 밀리는 거리와 횟수에 끝(KNOCK_RULES.budget·pushes)이 없으면 같은 판이 버그를 10분 넘게 붙잡는다 (그래서 이 규칙이 있다). 둘 중 하나만 있어도 웨이브는 끝난다', () => {
  const { budget, pushes } = KNOCK_RULES;
  try {
    KNOCK_RULES.budget = Infinity;
    KNOCK_RULES.pushes = Infinity;
    assert.equal(holdSeconds('main', 600).sec, 600);
    KNOCK_RULES.pushes = pushes;
    assert.ok(holdSeconds('main', 600).sec < 600, '횟수 한도만으로도 끝난다');
    KNOCK_RULES.budget = budget;
    KNOCK_RULES.pushes = Infinity;
    assert.ok(holdSeconds('main', 600).sec < 600, '칸 한도만으로도 끝난다');
  } finally {
    KNOCK_RULES.budget = budget;
    KNOCK_RULES.pushes = pushes;
  }
});

test('git revert: 입구 바로 앞(한 번 밀 거리의 절반이 안 남은 곳)의 버그는 밀지 않고 맞히기만 한다. 두 번 중 한 번을 거의 못 밀고 버리지 않는다 (2.3.0)', () => {
  const lv = TOWERS.revert.levels[0]!;
  for (const [kind, gap] of [['bug', 0], ['bug', 0.03], ['bug', lv.knock! / 2 - 0.01], ['tech_debt', (lv.knock! * KNOCK_RULES.heavy) / 2 - 0.01]] as const) {
    const s = waveState();
    place(s, 'revert', 0, 0);
    const e = enemy(s, kind, ENTER_DIST + gap, 1e6);
    step(s);
    assert.equal(kinds(s, 'knock').length, 0, `${kind} ${gap}: 밀리지 않는다`);
    assert.equal(e.knockImmune, 0);
    assert.equal(e.knocks ?? 0, 0);
    assert.ok(e.hp < 1e6, '맞기는 한다');
  }
  // 절반 이상 들어왔으면 남은 만큼(입구까지) 밀고 한 번으로 센다. 무거운 버그는 미는 거리가 절반이라 기준도 절반이다
  for (const [kind, gap] of [['bug', lv.knock! / 2 + 0.01], ['tech_debt', (lv.knock! * KNOCK_RULES.heavy) / 2 + 0.01]] as const) {
    const s = waveState();
    place(s, 'revert', 0, 0);
    const e = enemy(s, kind, ENTER_DIST + gap, 1e6);
    step(s);
    assert.equal(kinds(s, 'knock').length, 1, `${kind} ${gap}: 밀린다`);
    assert.ok(Math.abs(e.knocked! - gap) < 1e-9, `${e.knocked}`);
    assert.equal(e.knocks, 1);
  }
  // 입구 바로 앞의 버그는 두고, 사거리 안에서 밀 수 있는 다른 버그를 민다
  const s = waveState();
  place(s, 'revert', 0, 0);
  const fresh = enemy(s, 'bug', ENTER_DIST + 0.03, 1e6);
  const further = enemy(s, 'bug', ENTER_DIST + 0.9, 1e6);
  step(s);
  assert.equal(fresh.knocks ?? 0, 0);
  assert.equal(further.knocks, 1, '밀 수 있는 버그를 밀었다');
  // 겨냥할 때도 입구 기준을 본다: 더 앞선 보통 버그는 아직 절반이 안 들어와 못 밀고, 뒤의 무거운 버그는 (미는 거리가 절반이라) 밀 수 있다 → 무거운 버그를 민다
  const s3 = waveState();
  place(s3, 'revert', 0, 0);
  const front = enemy(s3, 'bug', ENTER_DIST + lv.knock! / 2 - 0.05, 1e6);
  const heavy = enemy(s3, 'tech_debt', ENTER_DIST + (lv.knock! * KNOCK_RULES.heavy) / 2 + 0.05, 1e6);
  step(s3);
  assert.equal(heavy.knocks, 1, '밀 수 있는 무거운 버그를 밀었다');
  assert.equal(front.knocks ?? 0, 0);
  assert.equal(front.hp, 1e6, '앞의 버그는 겨냥하지 않았다');
  // 밀 수 있는 버그가 없으면 가장 앞선 버그를 맞히기만 한다 (입구 바로 앞의 새 버그를 맞히지 않는다)
  const s4 = waveState();
  place(s4, 'revert', 0, 0);
  const spent = enemy(s4, 'bug', ENTER_DIST + 1.5, 1e6);
  spent.knocks = KNOCK_RULES.pushes;
  const gate = enemy(s4, 'bug', ENTER_DIST + 0.03, 1e6);
  step(s4);
  assert.equal(kinds(s4, 'knock').length, 0);
  assert.ok(spent.hp < 1e6, '다 밀린 앞 버그를 맞혔다');
  assert.equal(gate.hp, 1e6, '입구의 버그는 맞히지 않았다');
});

test('타워 설명의 숫자가 규칙과 같다 (revert 가 한 버그를 미는 칸 수와 횟수)', () => {
  assert.ok(TOWERS.revert.desc.includes(`${KNOCK_RULES.budget}칸`), TOWERS.revert.desc);
  assert.ok(TOWERS.revert.desc.includes(`${KNOCK_RULES.pushes}번`), TOWERS.revert.desc);
});

test('git push --force: 위아래·옆으로 붙은 길 칸의 버그만 민다 (대각선 칸이나 두 칸 떨어진 길에는 닿지 않는다)', () => {
  // 곧은 길이 대각선 칸을 지날 때 타워와 가장 가까운 거리는 √(1² + 0.5²). 사거리가 그보다 짧으면 붙은 칸에 있을 때만 닿는다
  for (const lv of TOWERS.force.levels) assert.ok(lv.range >= 1 && lv.range < Math.sqrt(1.25), `사거리 ${lv.range}`);
  const s = waveState();
  place(s, 'force', 0, 1); // main: 1열 세로 길(0~2행) 왼쪽
  const near = enemy(s, 'bug', 2.45, 1000); // (1,1) 칸 아래쪽: 타워 바로 옆
  const diag = enemy(s, 'bug', 1.0, 1000); // (1,0) 칸 가운데: 타워의 대각선
  step(s);
  assert.ok(near.hp < 1000, '붙은 칸의 버그는 밀려 부딪힌다');
  assert.equal(diag.hp, 1000, '대각선 칸의 버그에는 닿지 않는다');
});

test('git push --force: 보통 맵에서는 벽에 부딪혀 다치고, 둘레에 아무도 없으면 아껴 둔다', () => {
  const s = waveState();
  const t = place(s, 'force', 0, 1)!;
  step(s);
  assert.equal(t.cd, 0, '아무도 없으면 쿨다운을 쓰지 않는다');
  const e = enemy(s, 'bug', 2, 1000); // (1,1) 가운데
  const hp = e.hp;
  step(s);
  const slam = kinds(s, 'slam') as Extract<GameEvent, { t: 'slam' }>[];
  assert.equal(slam.length, 1);
  assert.equal(slam[0]!.hazard, 'wall');
  assert.deepEqual([slam[0]!.dx, slam[0]!.dy], [1, 0], '타워(왼쪽) 반대쪽인 오른쪽으로');
  assert.equal(e.hp, hp - TOWERS.force.levels[0]!.damage);
  assert.equal(kinds(s, 'shove').length, 1);
  assert.ok(t.cd > 0);
});

for (const map of MAP_IDS) {
  const def = MAPS[map];
  if (!def.pits?.length && !def.spikes?.length) continue;

  test(`${map}: 낭떠러지와 가시에는 지을 수 없다`, () => {
    const s = newGame(map);
    for (const [c, r] of [...(def.pits ?? []), ...(def.spikes ?? [])]) assert.equal(canBuildAt(s, c, r), false, `${c},${r}`);
  });

  test(`${map}: 낭떠러지로 밀치면 떨어진다 (SP 를 받고, 쓰러질 때 나오는 것은 나오지 않는다). 무거운 버그는 버틴다`, () => {
    const spot = (def.pits ?? []).map((p) => hazardSpot(map, p)).find(Boolean);
    assert.ok(spot, '낭떠러지를 쓸 수 있는 자리가 하나는 있다');
    const s = waveState(map);
    place(s, 'force', spot.tower[0], spot.tower[1]);
    const e = enemy(s, 'merge_conflict', spot.dist, 1e6);
    const money = s.money;
    const kills = s.kills;
    step(s);
    assert.ok(!s.enemies.includes(e), '떨어졌다');
    const fall = kinds(s, 'fall') as Extract<GameEvent, { t: 'fall' }>[];
    assert.equal(fall.length, 1);
    assert.equal(fall[0]!.kind, 'merge_conflict');
    assert.equal(fall[0]!.id, e.id, '떨어진 버그의 id (3.1.0)');
    assert.equal(s.kills, kills + 1);
    assert.equal(s.money, money + fall[0]!.bounty);
    if (!SHOVE_RULES.splitOnFall) assert.ok(!s.enemies.some((x) => x.kind === 'bug'), '갈라진 버그가 나오지 않는다');
    // 무거운 버그·보스
    for (const kind of ['tech_debt', 'mem_leak', 'boss_bug'] as const) {
      const s2 = waveState(map);
      place(s2, 'force', spot.tower[0], spot.tower[1]);
      const h = enemy(s2, kind, spot.dist, 1e6);
      step(s2);
      assert.ok(s2.enemies.includes(h), `${kind} 는 버틴다`);
      assert.equal((kinds(s2, 'slam')[0] as Extract<GameEvent, { t: 'slam' }>).hazard, 'pit');
    }
  });

  if (def.spikes?.length)
    test(`${map}: 가시로 밀치면 갑옷을 무시하고 ${SHOVE_RULES.spike}배로 다친다`, () => {
      const spot = def.spikes!.map((p) => hazardSpot(map, p)).find(Boolean);
      assert.ok(spot, '가시를 쓸 수 있는 자리가 하나는 있다');
      const s = waveState(map);
      place(s, 'force', spot.tower[0], spot.tower[1]);
      const e = enemy(s, 'null_ptr', spot.dist, 1e6);
      step(s);
      assert.equal(e.hp, 1e6 - TOWERS.force.levels[0]!.damage * SHOVE_RULES.spike);
      assert.equal((kinds(s, 'slam')[0] as Extract<GameEvent, { t: 'slam' }>).hazard, 'spike');
    });
}

test('모든 위험한 칸: 맵 안, 길 위가 아님, 길 바로 옆, 겹치지 않음, 그리고 밀쳐 넣을 수 있는 자리가 있다', () => {
  for (const map of MAP_IDS) {
    const def = MAPS[map];
    const g = mapGeo(map);
    const seen = new Set<string>();
    for (const [c, r] of [...(def.pits ?? []), ...(def.spikes ?? [])]) {
      const key = `${c},${r}`;
      assert.ok(c >= 0 && r >= 0 && c < COLS && r < ROWS, `${map}: ${key} 맵 밖`);
      assert.ok(!g.tiles.has(key), `${map}: ${key} 길 위`);
      assert.ok(!seen.has(key), `${map}: ${key} 겹침`);
      seen.add(key);
      assert.ok([[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => g.tiles.has(`${c + dx!},${r + dy!}`)), `${map}: ${key} 길 옆이 아님`);
      assert.ok(hazardSpot(map, [c, r]), `${map}: ${key} 에 밀쳐 넣을 자리가 없다`);
    }
  }
});
