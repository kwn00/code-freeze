/**
 * 2.2.0 밸런스: 밀치는 타워(git revert·git push --force)와 위험한 칸(낭떠러지·가시).
 * balance.test.ts 의 봇(옛 타워 8종)에 새 타워를 섞어서, 맵마다 같은 기준을 넘는지 본다.
 * - revert·force 를 섞어 쓰는 잘하는 봇도 33~39 (새 타워가 새 메타가 되지 않는다). 보통 봇이 섞어 써도 30 스프린트는 막는다 (새 타워가 함정이 되지 않는다)
 * - revert 나 force 만 몰아 지으면 잘하는 봇보다 5 넘게 못 간다
 * - 새 타워를 섞어 판을 채워도 42 를 넘지 않는다 (2.1.0 의 가장 좋은 판 채우기 39 + 3)
 * - 천장: 새 타워를 섞어 빈칸을 모두 4단계로 채워도 야근은 25일, 30 스프린트 뒤 게임 안 시간 90분 안에 끝난다
 * - 낭떠러지가 있는 맵: 맞은편에 force 를 지으면 확실히 낫지만(더 막거나 가용성이 많이 남는다) 39 를 넘지 않는다
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COLS, MAPS, MAP_IDS, ROWS, TOWERS, WIN_WAVE, type MapId, type TowerId } from './content';
import { ENTER_DIST, build, canBuildAt, clearedOf, isUnlocked, mapGeo, newGame, pathPoint, startWave, step, upgrade, type State } from './sim';

type Cell = [number, number];
const key = ([c, r]: Cell): string => `${c},${r}`;

const cellsOf = new Map<string, Cell[]>();
function pathCells(map: MapId): Cell[] {
  let cells = cellsOf.get(map);
  if (!cells) cellsOf.set(map, (cells = [...mapGeo(map).tiles].map((k) => k.split(',').map(Number) as Cell).filter(([c, r]) => r >= 0 && c >= 0 && c < COLS && r < ROWS)));
  return cells;
}
/** 길을 가장 많이 덮는 칸 (balance.test.ts 와 같다). keep 의 칸은 비워 둔다 */
function bestSpot(s: State, kind: TowerId, keep: ReadonlySet<string>): Cell | null {
  const range = TOWERS[kind].levels[0]!.range;
  let best: Cell | null = null;
  let bestN = -1;
  for (let r = 0; r < ROWS; r++)
    for (let c = 0; c < COLS; c++) {
      if (!canBuildAt(s, c, r) || keep.has(`${c},${r}`)) continue;
      let n = r * 0.05;
      for (const [pc, pr] of pathCells(s.map)) if ((pc - c) ** 2 + (pr - r) ** 2 <= range * range) n++;
      if (n > bestN) {
        bestN = n;
        best = [c, r];
      }
    }
  return best;
}

/** 낭떠러지마다 바로 맞은편의 지을 수 있는 칸 (사이에 곧은 길 한 칸). 길에서 먼저 지나는 낭떠러지부터 */
function pitPlan(map: MapId): Cell[] {
  const g = mapGeo(map);
  const s = newGame(map);
  const out: [number, Cell][] = [];
  for (const [pc, pr] of MAPS[map].pits ?? []) {
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const lane: Cell = [pc - dx, pr - dy];
      const tower: Cell = [lane[0] - dx, lane[1] - dy];
      if (!g.tiles.has(key(lane)) || !canBuildAt(s, tower[0], tower[1])) continue;
      let at = -1;
      for (let d = ENTER_DIST; d <= g.length && at < 0; d += 0.5) {
        const [x, y] = pathPoint(map, d);
        const [x2, y2] = pathPoint(map, Math.min(g.length, d + 0.5));
        // 그 길 칸을 낭떠러지와 나란히 곧게 지나간다
        if (Math.abs(x - (lane[0] + 0.5)) < 1e-9 && Math.abs(y - (lane[1] + 0.5)) < 1e-9 && (dx === 0 ? y2 === y : x2 === x)) at = d;
      }
      if (at >= 0) out.push([at, tower]);
    }
  }
  return out.sort((a, b) => a[0] - b[0]).map(([, c]) => c);
}

/**
 * balance.test.ts 의 봇과 같다: 돌림 순서대로 길을 가장 많이 덮는 칸에 짓고, 남으면 낮은 단계부터 올린다.
 * plan: 돌림 순서가 force 일 때 이 칸들(낭떠러지 맞은편)에 차례로 짓고, 그 전까지 다른 타워는 이 칸을 비워 둔다. 다 지으면 force 는 건너뛴다
 */
function play(map: MapId, rotation: TowerId[], maxLevel: number, towersPerWave: (w: number) => number, plan?: Cell[]): { cleared: number; livesAt30: number } {
  const s = newGame(map);
  const todo = [...(plan ?? [])];
  const keep = new Set(todo.map(key));
  let rot = 0;
  let livesAt30 = -1;
  while (s.status === 'build' && s.wave < 90) {
    for (let guard = 0; guard < 300; guard++) {
      const kinds = rotation.filter((k) => isUnlocked(s, k));
      const kind = kinds.length ? kinds[rot % kinds.length]! : 'log';
      const wantBuild = s.towers.length < towersPerWave(s.wave + 1);
      if (plan && kind === 'force' && !todo.length) {
        rot++;
        continue;
      }
      if (wantBuild && s.money >= TOWERS[kind].levels[0]!.cost) {
        const spot = plan && kind === 'force' ? todo[0]! : bestSpot(s, kind, keep);
        if (spot && build(s, kind, spot[0], spot[1])) {
          if (plan && kind === 'force') keep.delete(key(todo.shift()!));
          rot++;
          continue;
        }
      }
      const up = [...s.towers]
        .filter((t) => t.level < maxLevel)
        .sort((a, b) => a.level - b.level || b.row - a.row)
        .find((t) => {
          const c = TOWERS[t.kind].levels[t.level + 1]?.cost;
          return c !== undefined && s.money >= c;
        });
      if (up && (!wantBuild || s.money >= TOWERS[kind].levels[0]!.cost * 2)) {
        upgrade(s, up.id);
        continue;
      }
      break;
    }
    startWave(s);
    for (let k = 0; k < 30 * 1500 && (s.status as string) === 'wave'; k++) step(s);
    s.events.length = 0;
    if (s.wave === 30) livesAt30 = s.lives;
  }
  return { cleared: clearedOf(s), livesAt30 };
}

/** 판을 채우는 봇 (balance.test.ts 와 같다). plan 이 있으면 force 는 그 칸에만 짓는다 */
function fill(map: MapId, rotation: TowerId[], plan?: Cell[]): number {
  const s = newGame(map);
  const keep = new Set((plan ?? []).map(key));
  let free = 0;
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) if (canBuildAt(s, c, r)) free++;
  let rot = 0;
  while (s.status === 'build' && s.wave < 90) {
    for (let guard = 0; guard < 500; guard++) {
      const kinds = rotation.filter((k) => isUnlocked(s, k));
      const kind = kinds.length ? kinds[rot % kinds.length]! : 'log';
      const up = [...s.towers]
        .sort((a, b) => a.level - b.level || b.row - a.row)
        .find((t) => {
          const c = TOWERS[t.kind].levels[t.level + 1]?.cost;
          return c !== undefined && s.money >= c;
        });
      const canBuild = s.money >= TOWERS[kind].levels[0]!.cost && s.towers.length < free;
      if (canBuild && (s.towers.length < 4 + s.wave * 1.5 || !up)) {
        const spot = plan && kind === 'force' ? (plan.find((c) => canBuildAt(s, c[0], c[1])) ?? null) : bestSpot(s, kind, keep);
        if (spot && build(s, kind, spot[0], spot[1])) {
          keep.delete(key(spot));
          rot++;
          continue;
        }
        if (!spot && plan && kind === 'force' && guard < 450) {
          rot++;
          continue;
        }
      }
      if (up) {
        upgrade(s, up.id);
        continue;
      }
      break;
    }
    startWave(s);
    for (let k = 0; k < 30 * 3000 && (s.status as string) === 'wave'; k++) step(s);
    s.events.length = 0;
  }
  return clearedOf(s);
}

/** 천장: 30 스프린트에 돈을 무한으로 주고 빈칸을 모두 4단계로 채운 판이 야근 며칠째에, 30 스프린트 뒤 게임 안 몇 분에 지는가 */
function ceiling(map: MapId, rotation: TowerId[], plan?: Cell[]): { day: number; minutes: number } {
  const s = newGame(map);
  s.wave = WIN_WAVE;
  s.money = 1e12;
  for (const c of plan ?? []) {
    const t = build(s, 'force', c[0], c[1]);
    if (t) while (upgrade(s, t.id));
  }
  const kinds = plan ? rotation.filter((k) => k !== 'force') : rotation;
  for (let rot = 0; rot < 200; rot++) {
    const kind = kinds[rot % kinds.length]!;
    const spot = bestSpot(s, kind, new Set());
    const t = spot && build(s, kind, spot[0], spot[1]);
    if (!t) break;
    while (upgrade(s, t.id));
  }
  const t0 = s.time;
  while (s.status === 'build' && s.wave < WIN_WAVE + 60) {
    startWave(s);
    for (let k = 0; k < 30 * 3000 && (s.status as string) === 'wave'; k++) step(s);
    s.events.length = 0;
  }
  return { day: s.wave - WIN_WAVE, minutes: (s.time - t0) / 60 };
}

const ALL8: TowerId[] = ['log', 'test', 'duck', 'ai', 'firewall', 'regex', 'freeze', 'lb'];
const ALL10: TowerId[] = ['log', 'test', 'duck', 'revert', 'ai', 'firewall', 'regex', 'force', 'freeze', 'lb'];
const EXPERT = (w: number): number => Math.min(40, 2 + Math.floor(w * 0.9));
const MID = (w: number): number => Math.min(40, 2 + Math.floor(w * 0.75));
const SPAM = (w: number): number => Math.min(60, 3 + w);
/** 2.1.0 의 가장 좋은 판 채우기 (러버덕+정규식) */
const BEST_OLD_FILL = 39;

for (const map of MAP_IDS) {
  const plan = pitPlan(map);
  const expert = play(map, ALL8, 3, EXPERT).cleared;

  test(`${map}: git revert·git push --force 를 섞어 쓰는 잘하는 봇도 33~39 스프린트 (새 메타가 되지 않는다). 보통 봇은 섞어 써도 30 을 막는다`, () => {
    const withRevert = play(map, ['log', 'test', 'duck', 'revert', 'ai', 'firewall', 'regex', 'freeze', 'lb'], 3, EXPERT).cleared;
    const withBoth = play(map, ALL10, 3, EXPERT).cleared;
    const mid10 = play(map, ['log', 'test', 'duck', 'revert', 'ai', 'regex', 'force', 'freeze', 'lb', 'firewall'], 2, MID).cleared;
    const detail = `옛 타워만 ${expert}, revert 섞기 ${withRevert}, 10종 섞기 ${withBoth}, 보통 봇 10종 섞기 ${mid10}`;
    for (const v of [withRevert, withBoth]) assert.ok(v >= 33 && v <= 39, detail);
    assert.ok(mid10 >= WIN_WAVE, detail);
    if (plan.length) {
      const withPit = play(map, ['log', 'force', 'test', 'duck', 'revert', 'ai', 'firewall', 'regex', 'freeze', 'lb'], 3, EXPERT, plan).cleared;
      assert.ok(withPit >= 33 && withPit <= 39, `${detail}, 낭떠러지 force + revert ${withPit}`);
    }
  });

  test(`${map}: git revert 나 git push --force 만 몰아 지으면 잘하는 봇보다 5 넘게 못 간다`, () => {
    const revert = play(map, ['log', 'revert'], 3, SPAM).cleared;
    const force = play(map, ['log', 'force'], 3, SPAM).cleared;
    assert.ok(revert < expert - 5 && force < expert - 5, `잘하는 봇 ${expert}, revert ${revert}, force ${force}`);
  });

  test(`${map}: 새 타워를 섞어 판을 채워도 ${BEST_OLD_FILL + 3} 스프린트를 넘지 않는다`, () => {
    const fills: Record<string, number> = {
      '10종 섞기': fill(map, ALL10),
      '러버덕+정규식+revert': fill(map, ['duck', 'regex', 'log', 'revert']),
      'revert+정규식': fill(map, ['revert', 'regex', 'log']),
      '얼리기+revert': fill(map, ['freeze', 'revert', 'regex', 'log']),
      'force+정규식': fill(map, ['force', 'regex', 'log', 'duck']),
    };
    if (plan.length) {
      fills['러버덕+정규식+낭떠러지 force'] = fill(map, ['duck', 'regex', 'log', 'force'], plan);
      fills['러버덕+정규식+낭떠러지 force+revert'] = fill(map, ['duck', 'regex', 'force', 'log', 'revert'], plan);
    }
    const detail = Object.entries(fills)
      .map(([k, v]) => `${k} ${v}`)
      .join(', ');
    assert.ok(Math.max(...Object.values(fills)) <= BEST_OLD_FILL + 3, detail);
  });

  test(`${map}: 천장: 새 타워를 섞어 빈칸을 모두 4단계로 채워도 야근은 25일, 게임 안 90분 안에 끝난다`, () => {
    const runs: Record<string, { day: number; minutes: number }> = {
      '10종 섞기': ceiling(map, ALL10),
      'revert+느리게+얼리기': ceiling(map, ['revert', 'duck', 'freeze', 'regex', 'lb']),
    };
    if (plan.length) runs['낭떠러지 force+섞기'] = ceiling(map, ['force', 'ai', 'regex', 'duck', 'revert', 'lb', 'freeze'], plan);
    const detail = Object.entries(runs)
      .map(([k, v]) => `${k} ${v.day}일 ${Math.round(v.minutes)}분`)
      .join(', ');
    for (const v of Object.values(runs)) assert.ok(v.day <= 25 && v.minutes <= 90, detail);
  });

  if (plan.length)
    test(`${map}: 낭떠러지 맞은편에 git push --force 를 지으면 확실히 낫지만 39 스프린트를 넘지 않는다`, () => {
      for (const [name, rot, lvl, tpw] of [
        ['잘하는 봇', ALL8, 3, EXPERT],
        ['보통 봇', ['log', 'test', 'duck', 'ai', 'regex', 'freeze', 'lb', 'firewall'], 2, MID],
      ] as const) {
        const without = play(map, [...rot], lvl, tpw);
        const withForce = play(map, [rot[0], 'force', ...rot.slice(1)], lvl, tpw, plan.slice(0, 1));
        const detail = `${name}: force 없이 ${without.cleared}(30 에서 가용성 ${without.livesAt30}), 낭떠러지 force ${withForce.cleared}(${withForce.livesAt30})`;
        assert.ok(withForce.cleared > without.cleared || (withForce.cleared === without.cleared && withForce.livesAt30 >= without.livesAt30 + 5), detail);
        assert.ok(withForce.cleared <= 39, detail);
      }
    });
}
