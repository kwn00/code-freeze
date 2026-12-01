/** 2.2.0 의 규칙: 뒤로 밀기(git revert), 옆으로 밀치기(git push --force), 낭떠러지·가시 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COLS, ENEMIES, MAPS, MAP_IDS, ROWS, TOWERS, type EnemyId, type MapId } from './content';
import { ENTER_DIST, KNOCK_RULES, SHOVE_RULES, build, canBuildAt, mapGeo, newGame, pathPoint, step, type Enemy, type GameEvent, type State } from './sim';

function enemy(s: State, kind: EnemyId, dist: number, hp?: number): Enemy {
  const h = hp ?? ENEMIES[kind].hp;
  const e: Enemy = { id: s.nextId++, kind, hp: h, maxHp: h, dist, slow: 1, burnDps: 0, burnLeft: 0, flash: 0, stunLeft: 0, stunImmune: 0, age: 0, knockImmune: 0 };
  s.enemies.push(e);
  return e;
}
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
  const t = build(s, 'revert', 0, 1)!; // main: 1열 세로 길(0~2행) 왼쪽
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
  build(s2, 'revert', 0, 1);
  const h = enemy(s2, 'tech_debt', 2.5, 1e6);
  step(s2);
  assert.ok(Math.abs(h.dist - (2.5 - lv.knock! * KNOCK_RULES.heavy + (ENEMIES.tech_debt.speed / 30))) < 1e-9, `${h.dist}`);
});

test('git revert: 맵 입구보다 뒤로는 밀지 않고, 밀 수 있는 버그를 먼저 고른다', () => {
  const s = waveState();
  build(s, 'revert', 0, 0);
  const e = enemy(s, 'bug', ENTER_DIST + 0.2, 1000);
  step(s);
  assert.ok(e.dist >= ENTER_DIST && e.dist < ENTER_DIST + 0.1, `${e.dist}`);
  // 앞의 버그가 면역이면 뒤의 버그를 민다
  const s2 = waveState();
  build(s2, 'revert', 0, 1);
  const front = enemy(s2, 'bug', 2.5, 1000);
  front.knockImmune = 1;
  const back = enemy(s2, 'bug', 1.5, 1000);
  step(s2);
  assert.ok(back.dist < 1.5, '뒤의 버그를 밀었다');
  assert.ok(front.dist > 2.5, '면역인 앞의 버그는 그대로 걸었다');
});

test('git push --force: 보통 맵에서는 벽에 부딪혀 다치고, 둘레에 아무도 없으면 아껴 둔다', () => {
  const s = waveState();
  const t = build(s, 'force', 0, 1)!;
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
    build(s, 'force', spot.tower[0], spot.tower[1]);
    const e = enemy(s, 'merge_conflict', spot.dist, 1e6);
    const money = s.money;
    const kills = s.kills;
    step(s);
    assert.ok(!s.enemies.includes(e), '떨어졌다');
    const fall = kinds(s, 'fall') as Extract<GameEvent, { t: 'fall' }>[];
    assert.equal(fall.length, 1);
    assert.equal(fall[0]!.kind, 'merge_conflict');
    assert.equal(s.kills, kills + 1);
    assert.equal(s.money, money + fall[0]!.bounty);
    if (!SHOVE_RULES.splitOnFall) assert.ok(!s.enemies.some((x) => x.kind === 'bug'), '갈라진 버그가 나오지 않는다');
    // 무거운 버그·보스
    for (const kind of ['tech_debt', 'boss_bug'] as const) {
      const s2 = waveState(map);
      build(s2, 'force', spot.tower[0], spot.tower[1]);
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
      build(s, 'force', spot.tower[0], spot.tower[1]);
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
