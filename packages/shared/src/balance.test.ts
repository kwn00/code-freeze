/**
 * 밸런스: 실력이 다른 봇으로 난이도 곡선을 확인한다 (content.ts 의 DIFFICULTY 를 바꾸면 여기가 알려 준다).
 * - 잘하는 봇: 30 스프린트를 막고(프리즈 성공) 야근에 들어가지만, 야근은 결국 끝난다
 * - 대충 하는 봇(싼 타워, 2단계까지): 30 스프린트 전에 진다
 * - console.log() 만 짓는 봇: 30 스프린트 전에 진다 (새 타워와 섞어 써야 한다)
 * - 판을 꽉 채우는 봇: 한 종(시즌 1 의 AI 에이전트)만 몰아 지어도 여러 종을 섞어 짓기보다 멀리 가지 못한다
 * - 천장: 돈이 무한해서 빈칸을 모두 4단계로 채워도 야근은 끝난다 (판이 끝없이 길어지지 않게)
 * 맵마다 따로 확인한다 (2.1.0). 맵은 길만 다르고 같은 봇이 같은 기준을 넘어야 한다
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COLS, MAP_IDS, ROWS, TOWERS, WIN_WAVE, type MapId, type TowerId } from './content';
import { build, canBuildAt, clearedOf, isUnlocked, mapGeo, newGame, startWave, step, upgrade, type State } from './sim';

/** 맵 안에 있는 길 칸 (맵마다 한 번) */
const cellsOf = new Map<string, [number, number][]>();
function pathCells(s: State): [number, number][] {
  let cells = cellsOf.get(s.map);
  if (!cells) cellsOf.set(s.map, (cells = [...mapGeo(s.map).tiles].map((k) => k.split(',').map(Number) as [number, number]).filter(([c, r]) => r >= 0 && c >= 0 && c < COLS)));
  return cells;
}
function bestSpot(s: State, kind: TowerId): [number, number] | null {
  const range = TOWERS[kind].levels[0]!.range;
  const cells = pathCells(s);
  let best: [number, number] | null = null;
  let bestN = -1;
  for (let r = 0; r < ROWS; r++)
    for (let c = 0; c < COLS; c++) {
      if (!canBuildAt(s, c, r)) continue;
      let n = r * 0.05;
      for (const [pc, pr] of cells) if ((pc - c) ** 2 + (pr - r) ** 2 <= range * range) n++;
      if (n > bestN) {
        bestN = n;
        best = [c, r];
      }
    }
  return best;
}

/** 길을 가장 많이 덮는 칸에 돌아가며 짓고, 남으면 낮은 단계부터 올리는 봇 */
/** 30 스프린트를 시작할 때의 타워 단계 합계 (돈이 얼마나 넉넉했는지) */
let levelsAt30 = 0;
function play(map: MapId, rotation: TowerId[], maxLevel: number, towersPerWave: (w: number) => number, maxWave = 90): number {
  levelsAt30 = 0;
  const s = newGame(map);
  let rot = 0;
  while (s.status === 'build' && s.wave < maxWave) {
    for (let guard = 0; guard < 300; guard++) {
      const kinds = rotation.filter((k) => isUnlocked(s, k));
      const kind = kinds[rot % kinds.length]!;
      const wantBuild = s.towers.length < towersPerWave(s.wave + 1);
      if (wantBuild && s.money >= TOWERS[kind].levels[0]!.cost) {
        const spot = bestSpot(s, kind);
        if (spot && build(s, kind, spot[0], spot[1])) {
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
    if (s.wave + 1 === 30) levelsAt30 = s.towers.reduce((a, t) => a + t.level, 0);
    startWave(s);
    for (let k = 0; k < 30 * 1500 && (s.status as string) === 'wave'; k++) step(s);
  }
  return clearedOf(s);
}

/** 판을 채우는 봇 (시즌 1 상위 기록처럼): 돌아가며 짓고, 남으면 낮은 단계부터 끝까지 올린다 */
function fill(map: MapId, rotation: TowerId[], maxWave = 90): number {
  const s = newGame(map);
  let free = 0;
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) if (canBuildAt(s, c, r)) free++;
  let rot = 0;
  while (s.status === 'build' && s.wave < maxWave) {
    for (let guard = 0; guard < 500; guard++) {
      const kinds = rotation.filter((k) => isUnlocked(s, k));
      const kind = kinds[rot % kinds.length]!;
      const up = [...s.towers]
        .sort((a, b) => a.level - b.level || b.row - a.row)
        .find((t) => {
          const c = TOWERS[t.kind].levels[t.level + 1]?.cost;
          return c !== undefined && s.money >= c;
        });
      const canBuild = s.money >= TOWERS[kind].levels[0]!.cost && s.towers.length < free;
      if (canBuild && (s.towers.length < 4 + s.wave * 1.5 || !up)) {
        const spot = bestSpot(s, kind);
        if (spot && build(s, kind, spot[0], spot[1])) {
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
  }
  return clearedOf(s);
}

/** 천장: 30 스프린트에 돈을 무한으로 주고 빈칸을 모두 4단계로 채운 판이 야근 며칠째에 지는가 */
function ceilingDay(map: MapId, rotation: TowerId[], maxWave = WIN_WAVE + 60): number {
  const s = newGame(map);
  s.wave = WIN_WAVE;
  s.money = 1e12;
  for (let rot = 0; rot < 200; rot++) {
    const kind = rotation[rot % rotation.length]!;
    const spot = bestSpot(s, kind);
    const t = spot && build(s, kind, spot[0], spot[1]);
    if (!t) break;
    while (upgrade(s, t.id));
  }
  while (s.status === 'build' && s.wave < maxWave) {
    startWave(s);
    for (let k = 0; k < 30 * 3000 && (s.status as string) === 'wave'; k++) step(s);
  }
  return s.wave - WIN_WAVE;
}

const ALL8: TowerId[] = ['log', 'test', 'duck', 'ai', 'firewall', 'regex', 'freeze', 'lb'];

for (const map of MAP_IDS) {
  const EXPERT = (): number => play(map, ['log', 'test', 'duck', 'ai', 'firewall', 'regex', 'freeze', 'lb'], 3, (w) => Math.min(40, 2 + Math.floor(w * 0.9)));

  test(`${map}: 잘하는 봇은 프리즈에 성공하고 야근에 들어가지만, 야근은 끝이 있다`, () => {
    const cleared = EXPERT();
    assert.ok(cleared >= WIN_WAVE + 4, `막은 스프린트 ${cleared}`);
    assert.ok(cleared < WIN_WAVE + 30, `야근이 너무 길다: ${cleared}`);
  });

  test(`${map}: 보통 실력(3단계까지, 타워를 섞어 씀)이면 30 스프린트를 깰 수 있다`, () => {
    const mid = play(map, ['log', 'test', 'duck', 'ai', 'regex', 'freeze', 'lb', 'firewall'], 2, (w) => Math.min(40, 2 + Math.floor(w * 0.75)));
    assert.ok(mid >= WIN_WAVE, `보통: ${mid}`);
    const mid2 = play(map, ['log', 'test', 'ai', 'duck', 'lb', 'regex'], 2, (w) => Math.min(40, 2 + Math.floor(w * 0.6)));
    assert.ok(mid2 >= WIN_WAVE, `보통(타워 적게): ${mid2}`);
  });

  test(`${map}: 대충 하는 봇은 프리즈 전에 지고, console.log() 만 짓는 봇은 잘하는 봇보다 못 간다`, () => {
    const casual = play(map, ['log', 'test', 'log', 'duck'], 1, (w) => Math.min(40, 2 + Math.floor(w * 0.6)));
    assert.ok(casual >= 3 && casual < 20, `대충: ${casual}`);
    const spam = play(map, ['log'], 3, (w) => Math.min(60, 3 + w));
    assert.ok(spam >= 10 && spam < EXPERT() - 5, `log 만: ${spam}`);
  });

  test(`${map}: 돈: 잘하는 봇도 30 스프린트까지 모든 타워를 끝까지 올리지는 못한다 (고르는 재미가 남게)`, () => {
    EXPERT();
    // 1.1.0 에서는 30 스프린트에 타워 29개의 단계 합계가 82 (거의 다 3단계 이상)였다
    assert.ok(levelsAt30 > 0 && levelsAt30 <= 70, `30 스프린트의 단계 합계 ${levelsAt30}`);
  });

  test(`${map}: 판을 채워도 한 종만 몰아 짓기가 여러 종 섞기를 이기지 않는다 (시즌 1: AI 위주 32, 섞기 19)`, () => {
    const mixed = fill(map, ALL8);
    const aiHeavy = fill(map, ['log', 'ai', 'ai', 'ai', 'ai']);
    const noAi = fill(map, ['log', 'duck', 'test', 'firewall', 'regex', 'freeze', 'lb']);
    const testHeavy = fill(map, ['log', 'test', 'test', 'test']);
    const regexHeavy = fill(map, ['log', 'regex', 'regex', 'test']);
    const detail = `섞기 ${mixed}, AI 위주 ${aiHeavy}, AI 없이 ${noAi}, 테스트 위주 ${testHeavy}, 정규식 위주 ${regexHeavy}`;
    assert.ok(mixed >= WIN_WAVE, detail);
    assert.ok(Math.max(aiHeavy, testHeavy, regexHeavy) <= mixed + 2, detail);
    assert.ok(noAi >= aiHeavy - 6, detail);
  });

  test(`${map}: 천장: 빈칸을 모두 4단계로 채워도 야근은 25일 안에 끝난다`, () => {
    // 시즌 1 상위 기록과 비슷한 AI 위주 + 프리즈, 그리고 8종 섞기
    const meta = ceilingDay(map, ['ai', 'ai', 'ai', 'ai', 'ai', 'freeze', 'ai', 'regex', 'ai', 'ai', 'ai', 'ai', 'freeze', 'regex', 'ai', 'ai', 'ai', 'firewall', 'ai', 'regex', 'lb']);
    const mixed = ceilingDay(map, ALL8);
    const slowLock = ceilingDay(map, ['lb', 'regex', 'duck', 'freeze']);
    const detail = `AI 위주 ${meta}일, 섞기 ${mixed}일, 느리게+얼리기 ${slowLock}일`;
    for (const d of [meta, mixed, slowLock]) assert.ok(d >= 5 && d <= 25, detail);
    assert.ok(meta <= mixed, detail);
  });
}
