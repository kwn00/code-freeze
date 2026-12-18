import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COLS, DEFAULT_MAP, ENEMIES, MAPS, MAP_IDS, ROWS, START_LIVES, START_MONEY, WAVES, installCost, uninstallValue, type TowerId } from './content';
import { canBuildAt, install, mapGeo, newGame, pathPoint, startWave, step, uninstall, type State, type Tower } from './sim';
import { seededRng } from './rng';

function runWave(s: State, maxSteps = 30 * 600): void {
  for (let i = 0; i < maxSteps && s.status === 'wave'; i++) step(s);
}
/** 정한 도구를 정한 ★ 로 그 칸에 바로 세운다 (뽑기·돈을 거치지 않고 규칙만 볼 때). level 은 ★-1 */
function place(s: State, kind: TowerId, col: number, row: number, level = 0): Tower {
  assert.ok(canBuildAt(s, col, row), `${col},${row} 에 놓을 수 없다`);
  const t: Tower = { id: s.nextId++, kind, col, row, level, cd: 0, aim: Math.PI / 2 };
  s.towers.push(t);
  return t;
}

test('모든 맵: 길은 꺾임점마다 가로나 세로로만 움직이고, 맵 바로 바깥에서 들어와 맵 안에서 끝난다', () => {
  for (const id of MAP_IDS) {
    const { path } = MAPS[id];
    assert.equal(MAPS[id].id, id);
    assert.match(id, /^[a-z]{1,16}$/, '순위표 저장소에 남는 id');
    assert.ok(path.length >= 2, id);
    for (let i = 1; i < path.length; i++) {
      const [ax, ay] = path[i - 1]!;
      const [bx, by] = path[i]!;
      assert.ok(ax === bx || ay === by, `${id}: ${i}번째 구간이 대각선`);
      assert.ok(ax !== bx || ay !== by, `${id}: ${i}번째 구간의 길이가 0`);
    }
    const inside = ([c, r]: readonly [number, number]): boolean => c >= 0 && c < COLS && r >= 0 && r < ROWS;
    const [sx, sy] = path[0]!;
    assert.ok(!inside([sx, sy]) && sx >= -1 && sx <= COLS && sy >= -1 && sy <= ROWS, `${id}: 첫 점은 맵 바로 바깥`);
    for (const p of path.slice(1)) assert.ok(inside(p), `${id}: 꺾임점 ${p} 이 맵 밖`);
    const g = mapGeo(id);
    const [ex, ey] = path[path.length - 1]!;
    assert.deepEqual(pathPoint(id, 0), [sx + 0.5, sy + 0.5]);
    assert.deepEqual(pathPoint(id, g.length), [ex + 0.5, ey + 0.5]);
    assert.deepEqual(g.prod, [ex, ey]);
  }
});

test('모든 맵: 길은 겹쳐 달리지 않는다 (한 칸에서 수직으로 엇갈려 지나는 것만 된다)', () => {
  for (const id of MAP_IDS) {
    const { path } = MAPS[id];
    /** 칸 → 지난 방향들 ('h' 가로, 'v' 세로). 꺾임점은 'c' */
    const seen = new Map<string, string[]>();
    const mark = (k: string, how: string): void => void seen.set(k, [...(seen.get(k) ?? []), how]);
    for (let i = 1; i < path.length; i++) {
      const [ax, ay] = path[i - 1]!;
      const [bx, by] = path[i]!;
      const how = ay === by ? 'h' : 'v';
      let [x, y] = [ax, ay];
      while (x !== bx || y !== by) {
        x += Math.sign(bx - x);
        y += Math.sign(by - y);
        // 고리 맵 (4.0.0): 마지막 점은 고리가 시작되는 점으로 돌아온 것이라 따로 세지 않는다
        if (MAPS[id].loop !== undefined && i === path.length - 1 && x === bx && y === by) continue;
        mark(`${x},${y}`, x === bx && y === by && i < path.length - 1 ? 'c' : how);
      }
    }
    for (const [k, ways] of seen) {
      if (ways.length === 1) continue;
      assert.deepEqual([...ways].sort(), ['h', 'v'], `${id}: ${k} 에서 길이 겹친다 (${ways.join(',')})`);
    }
  }
});

test('길 위 거리 → 좌표: 꺾임점 사이를 고르게 걷는다', () => {
  for (const id of MAP_IDS) {
    const g = mapGeo(id);
    let [px, py] = pathPoint(id, 0);
    for (let d = 0.25; d <= g.length; d += 0.25) {
      const [x, y] = pathPoint(id, d);
      assert.ok(Math.abs(Math.abs(x - px) + Math.abs(y - py) - 0.25) < 1e-9, `${id}: ${d}`);
      [px, py] = [x, y];
    }
  }
});

test('길 위에는 지을 수 없고, 같은 칸에 두 번 지을 수 없다', () => {
  for (const id of MAP_IDS) {
    const s = newGame(id);
    assert.equal(s.map, id);
    const g = mapGeo(id);
    for (const key of g.tiles) {
      const [c, r] = key.split(',').map(Number) as [number, number];
      assert.equal(canBuildAt(s, c, r), false, `${id}: ${key}`);
    }
  }
  const s = newGame();
  assert.equal(s.map, DEFAULT_MAP);
  const rng = seededRng(1);
  assert.ok(install(s, rng, 0, 0));
  assert.equal(canBuildAt(s, 0, 0), false);
  assert.equal(install(s, rng, 0, 0), null);
  assert.equal(s.towers.length, 1);
  assert.equal(canBuildAt(s, -1, 0), false);
  assert.equal(canBuildAt(s, 0.5, 0), false);
});

test('main 맵의 길은 2.0.0 과 같다 (예전 기록과 같은 맵)', () => {
  assert.equal(DEFAULT_MAP, 'main');
  assert.deepEqual(MAPS.main.path, [[1, -1], [1, 2], [7, 2], [7, 5], [1, 5], [1, 8], [7, 8], [7, 10], [4, 10], [4, 12]]);
});

test('돈이 모자라면 깔지 못하고, 지우면 uninstallValue 만 돌려받는다 (시즌 3: 원가·70% 되돌리기는 없다)', () => {
  const s = newGame();
  const rng = seededRng(2);
  s.money = installCost(0) - 1;
  assert.equal(install(s, rng, 0, 0), null);
  assert.equal(s.money, installCost(0) - 1);
  s.money = 1000;
  const t = install(s, rng, 0, 0)!;
  assert.ok(t);
  assert.equal(s.money, 1000 - installCost(0));
  startWave(s);
  const before = s.money;
  assert.ok(uninstall(s, t.id));
  assert.equal(s.money, before + uninstallValue(t.level));
  assert.equal(s.towers.length, 0);
  assert.equal(uninstall(s, t.id), false, '이미 지운 것');
});

test('타워가 없으면 첫 웨이브 버그가 모두 prod 에 닿는다', () => {
  const s = newGame();
  assert.ok(startWave(s));
  assert.equal(startWave(s), false, '웨이브 중에는 다시 시작 못 함');
  runWave(s);
  const n = WAVES[0]!.groups.reduce((a, g) => a + g.count * ENEMIES[g.kind].leak, 0);
  assert.equal(s.lives, START_LIVES - n);
  assert.equal(s.status, 'build');
});

test('타워를 깔면 첫 웨이브를 하나도 새지 않고 막는다', () => {
  const s = newGame();
  place(s, 'log', 2, 1);
  place(s, 'log', 6, 3);
  startWave(s);
  runWave(s);
  assert.equal(s.lives, START_LIVES);
  assert.equal(s.status, 'build');
  assert.ok(s.money > START_MONEY, '잡은 SP 와 웨이브 보너스를 받았다');
});

test('머지 충돌은 쓰러지면 버그 둘로 갈라진다', () => {
  const s = newGame();
  s.wave = 1;
  s.status = 'wave';
  s.queue = [{ at: 0, kind: 'merge_conflict' }];
  s.money = 0;
  step(s);
  const e = s.enemies[0]!;
  e.dist = 3;
  e.hp = 0;
  step(s);
  assert.equal(s.enemies.filter((x) => x.kind === 'bug').length, 2);
  // 쓰러짐 일에는 그 버그의 id 가 적힌다 (화면이 그 버그의 마지막 모습을 그리려고. 3.1.0)
  const kill = s.events.filter((x) => x.t === 'kill');
  assert.deepEqual(kill.map((x) => x.id), [e.id]);
  assert.ok(!s.enemies.some((x) => x.id === e.id), '갈라져 나온 버그는 새 id');
});

test('같은 입력이면 같은 결과 (결정론)', () => {
  const play = (): string => {
    const s = newGame();
    place(s, 'log', 2, 1);
    place(s, 'duck', 6, 3);
    startWave(s);
    runWave(s);
    return JSON.stringify([s.lives, s.money, s.kills, s.time.toFixed(4)]);
  };
  assert.equal(play(), play());
});

test('타워 없이 버티기만 하면 진다', () => {
  const s = newGame();
  while (s.status === 'build') {
    startWave(s);
    runWave(s);
  }
  assert.equal(s.status, 'lost');
});

