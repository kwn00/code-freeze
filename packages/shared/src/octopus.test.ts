/**
 * git merge --octopus (4.0.0): 조합법 재료 셋(서로 다른 도구, 모두 ★4 이상) → 전설 도구 하나.
 * 전설은 판에 하나만, 합치기 · 도박 · npm update 를 받지 않고, 지우면 SP 를 돌려받지 못한다
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DECK_TOWER_IDS,
  LEGEND_IDS,
  LEGEND_LIMIT,
  OCTOPUS_MIN_LEVEL,
  RECIPES,
  TOWERS,
  TOWER_IDS,
  isDeck,
  isDeckIndex,
  recipeOf,
  recipeWith,
  type EnemyId,
  type LegendId,
  type TowerId,
} from './content';
import {
  ENTER_DIST,
  canAudit,
  canBuildAt,
  canMerge,
  canOctopus,
  legendCount,
  merge,
  newGame,
  nextSpot,
  octopus,
  octopusSet,
  pathPoint,
  mapGeo,
  retire,
  step,
  uninstall,
  update,
  type Enemy,
  type State,
  type Tower,
} from './sim';
import { seededRng } from './rng';

/** 조합법 재료 셋 + 다른 도구 둘로 채운 package.json */
function deckFor(legend: LegendId): TowerId[] {
  const need = RECIPES[legend] as readonly TowerId[];
  return [...need, ...DECK_TOWER_IDS.filter((k) => !need.includes(k))].slice(0, 5);
}

/** 다음 자리에 정한 도구를 정한 ★ 로 바로 세운다 (level 은 ★-1) */
function put(s: State, kind: TowerId, level: number): Tower {
  const [col, row] = nextSpot(s)!;
  const t: Tower = { id: s.nextId++, kind, col, row, level, cd: 0, aim: 0 };
  s.towers.push(t);
  return t;
}

/** 재료 셋을 ★4 로 세운 판 */
function ready(legend: LegendId = 'cicd', level = OCTOPUS_MIN_LEVEL): { s: State; ts: Tower[] } {
  const s = newGame('main', deckFor(legend));
  s.money = 1e6;
  const ts = RECIPES[legend].map((k) => put(s, k, level));
  return { s, ts };
}

function enemy(s: State, kind: EnemyId, dist: number, hp: number): Enemy {
  const e: Enemy = { id: s.nextId++, kind, hp, maxHp: hp, dist, slow: 1, burnDps: 0, burnLeft: 0, flash: 0, stunLeft: 1e9, stunImmune: 0, age: 0, knockImmune: 0 };
  s.enemies.push(e);
  return e;
}

/** 웨이브 중으로 (끝나지 않게 먼 뒤에 버그 하나를 걸어 둔다) */
function wave(s: State): void {
  s.status = 'wave';
  s.wave = 1;
  s.queue = [{ at: 1e9, kind: 'bug' }];
}

test('조합법: 도구 12 종이 꼭 하나씩, 전설은 도구 번호 끝에 붙어 예전 기록의 번호가 그대로다', () => {
  const used = LEGEND_IDS.flatMap((id) => RECIPES[id]);
  assert.equal(used.length, DECK_TOWER_IDS.length);
  assert.deepEqual([...used].sort(), [...DECK_TOWER_IDS].sort());
  for (const k of DECK_TOWER_IDS) assert.ok(recipeWith(k));
  for (const id of LEGEND_IDS) {
    assert.equal(recipeWith(id), null);
    assert.equal(recipeOf(deckFor(id)), id);
    assert.equal(TOWERS[id].levels.length, 1);
  }
  assert.deepEqual(TOWER_IDS.slice(0, DECK_TOWER_IDS.length), DECK_TOWER_IDS);
  assert.deepEqual(TOWER_IDS.slice(DECK_TOWER_IDS.length), LEGEND_IDS);
  // 조합법이 없는 덱도 있다 (재료가 둘만 든 덱)
  assert.equal(recipeOf(['test', 'ai', 'log', 'duck', 'firewall']), null);
});

test('전설 도구는 package.json 에 넣을 수 없다 (이름으로도, 번호로도)', () => {
  for (const id of LEGEND_IDS) {
    assert.equal(isDeck([id, 'log', 'test', 'duck', 'ai']), false);
    assert.equal(isDeckIndex([TOWER_IDS.indexOf(id), 0, 1, 2, 3]), false);
    assert.throws(() => newGame('main', [id, 'log', 'test', 'duck', 'ai']));
  }
});

test('셋을 합치면 첫 도구의 칸에 전설이 서고 나머지 두 칸은 빈다', () => {
  for (const legend of LEGEND_IDS) {
    const { s, ts } = ready(legend);
    const [a, b, c] = ts as [Tower, Tower, Tower];
    assert.deepEqual(octopusSet(s, b)?.map((t) => t.id).sort(), [a.id, b.id, c.id].sort());
    assert.ok(canOctopus(s, b, a, c));
    const money = s.money;
    const r = octopus(s, b.id, a.id, c.id);
    assert.equal(r, b);
    assert.deepEqual([b.kind, b.level, b.cd], [legend, 0, TOWERS[legend].levels[0]!.cooldown]);
    assert.deepEqual(s.towers, [b]);
    assert.equal(s.money, money, '값은 들지 않는다');
    assert.equal(legendCount(s), 1);
    assert.deepEqual(s.events, [{ t: 'octopus', col: b.col, row: b.row, col2: a.col, row2: a.row, col3: c.col, row3: c.row, kind: legend }]);
  }
});

test('웨이브 중에도 된다. 판이 끝나면 안 된다', () => {
  const { s, ts } = ready();
  wave(s);
  assert.ok(octopus(s, ts[0]!.id, ts[1]!.id, ts[2]!.id));
  const o = ready();
  retire(o.s);
  assert.equal(octopus(o.s, o.ts[0]!.id, o.ts[1]!.id, o.ts[2]!.id), null);
});

test('★4 가 안 된 재료, 같은 도구 둘, 조합법에 없는 도구, 없는 id 는 안 된다', () => {
  // ★3 하나
  {
    const { s, ts } = ready();
    ts[2]!.level = OCTOPUS_MIN_LEVEL - 1;
    assert.equal(octopusSet(s, ts[0]!), null);
    assert.equal(octopus(s, ts[0]!.id, ts[1]!.id, ts[2]!.id), null);
    assert.equal(s.towers.length, 3);
  }
  // 같은 종류 둘 (test, test, ai)
  {
    const { s, ts } = ready();
    const extra = put(s, 'test', OCTOPUS_MIN_LEVEL);
    assert.equal(octopus(s, ts[0]!.id, extra.id, ts[1]!.id), null);
    // 같은 id 를 두 번
    assert.equal(octopus(s, ts[0]!.id, ts[0]!.id, ts[1]!.id), null);
    assert.equal(octopus(s, ts[0]!.id, ts[1]!.id, 999), null);
  }
  // 조합법 밖의 도구 (log) 를 셋째로
  {
    const { s, ts } = ready();
    const other = put(s, 'log', OCTOPUS_MIN_LEVEL);
    assert.equal(octopus(s, ts[0]!.id, ts[1]!.id, other.id), null);
    assert.equal(octopusSet(s, other), null);
  }
  // 덱에 조합법이 없으면 판 위의 재료가 ★6 이어도 안 된다 (재료를 손으로 놓은 판)
  {
    const s = newGame('main', ['test', 'ai', 'log', 'duck', 'firewall']);
    const a = put(s, 'test', 5);
    const b = put(s, 'ai', 5);
    const c = put(s, 'revert', 5);
    assert.equal(octopus(s, a.id, b.id, c.id), null);
    assert.equal(octopusSet(s, a), null);
  }
});

test('재료는 ★4 이상 가운데 가장 낮은 것 (같으면 먼저 깐 것): 높은 ★ 은 남긴다', () => {
  const { s, ts } = ready('cicd', 5);
  const low = put(s, 'ai', OCTOPUS_MIN_LEVEL);
  const low2 = put(s, 'ai', OCTOPUS_MIN_LEVEL);
  put(s, 'revert', OCTOPUS_MIN_LEVEL - 1);
  const set = octopusSet(s, ts[0]!)!;
  assert.deepEqual(set.map((t) => t.id), [ts[0]!.id, low.id, ts[2]!.id]);
  assert.notEqual(set[1]!.id, low2.id);
});

test('전설은 판에 하나만', () => {
  const { s, ts } = ready();
  assert.ok(octopus(s, ts[0]!.id, ts[1]!.id, ts[2]!.id));
  const more = RECIPES.cicd.map((k) => put(s, k, 5));
  assert.equal(LEGEND_LIMIT, 1);
  assert.equal(canOctopus(s, more[0]!, more[1]!, more[2]!), false);
  assert.equal(octopus(s, more[0]!.id, more[1]!.id, more[2]!.id), null);
  // 지우면 다시 만들 수 있다
  assert.ok(uninstall(s, ts[0]!.id));
  assert.ok(octopus(s, more[0]!.id, more[1]!.id, more[2]!.id));
});

test('전설은 합치기 · 도박 · npm update 를 받지 않고, 지우면 SP 를 돌려받지 못한다', () => {
  const { s, ts } = ready();
  const l = octopus(s, ts[0]!.id, ts[1]!.id, ts[2]!.id)!;
  const twin: Tower = { ...l, id: s.nextId++, col: l.col + 20, row: l.row };
  assert.equal(canMerge(l, twin), false);
  assert.equal(merge(s, seededRng(1), l.id, twin.id), null);
  assert.equal(canAudit(s, l), false);
  assert.equal(update(s, l.kind), false);
  const money = s.money;
  assert.ok(uninstall(s, l.id));
  assert.equal(s.money, money);
});

test('CI/CD 파이프라인: 맵 어디든, 가장 앞선 버그 여럿을 갑옷 무시로', () => {
  const s = newGame('main', deckFor('cicd'));
  const l = put(s, 'cicd', 0);
  wave(s);
  const lv = TOWERS.cicd.levels[0]!;
  const n = lv.targets! + 2;
  // 갑옷 있는 버그를 맵 여기저기에 (먼 곳 포함)
  const es = Array.from({ length: n }, (_, i) => enemy(s, 'service', ENTER_DIST + 1 + i * 2, 1e6));
  step(s);
  const hit = es.filter((e) => e.hp < 1e6);
  assert.equal(hit.length, lv.targets);
  // 가장 앞선(멀리 간) 버그들
  assert.deepEqual(
    hit.map((e) => e.id),
    es.slice(-lv.targets!).map((e) => e.id),
  );
  for (const e of hit) assert.equal(1e6 - e.hp, lv.damage, '갑옷 무시');
  assert.equal(s.events.filter((e) => e.t === 'beam' && e.tower === 'cicd').length, lv.targets);
  assert.ok(l);
});

/** t 의 사거리 안에 드는 길 위 거리 (가장 먼저 찾은 것) */
function distNear(s: State, t: Tower, range: number): number {
  const len = mapGeo(s.map).length;
  for (let d = ENTER_DIST + 0.5; d < len; d += 0.25) {
    const [x, y] = pathPoint(s.map, d);
    if ((x - t.col - 0.5) ** 2 + (y - t.row - 0.5) ** 2 <= (range * 0.9) ** 2) return d;
  }
  throw new Error('사거리 안의 길이 없다');
}

/** t 둘레(가로세로 한 칸)의 빈칸 */
function besideOf(s: State, t: Tower): [number, number] {
  for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]] as const)
    if (canBuildAt(s, t.col + dc, t.row + dr)) return [t.col + dc, t.row + dr];
  throw new Error('둘레에 빈칸이 없다');
}

/** AI 에이전트 하나가 한 틱에 버그 하나에게 준 피해. with 를 AI 옆에 (쏘지 않게) 세운다 */
function aiHit(legend: LegendId, withKind: TowerId | null, enemyKind: EnemyId = 'bug'): number {
  const s = newGame('main', deckFor(legend));
  const ai = put(s, 'ai', 0);
  if (withKind) {
    const [col, row] = besideOf(s, ai);
    s.towers.push({ id: s.nextId++, kind: withKind, col, row, level: 0, cd: 1e9, aim: 0 });
  }
  wave(s);
  const e = enemy(s, enemyKind, distNear(s, ai, TOWERS.ai.levels[0]!.range), 1e6);
  step(s);
  return 1e6 - e.hp;
}

test('쿠버네티스: 둘레 도구의 피해 +amp. 옵저버빌리티: 맵 위 모든 버그가 받는 피해 +vuln', () => {
  const base = aiHit('k8s', null);
  assert.ok(base > 0);
  assert.ok(Math.abs(aiHit('k8s', 'k8s') - base * (1 + TOWERS.k8s.levels[0]!.amp!)) < 1e-6);
  assert.ok(Math.abs(aiHit('observ', 'observ') - base * (1 + TOWERS.observ.levels[0]!.vuln!)) < 1e-6);
});

test('옵저버빌리티: 사라진 깨지는 테스트도 겨냥한다', () => {
  for (const withObserv of [false, true]) {
    const s = newGame('main', deckFor('observ'));
    const ai = put(s, 'ai', 0);
    if (withObserv) {
      const [col, row] = besideOf(s, ai);
      s.towers.push({ id: s.nextId++, kind: 'observ', col, row, level: 0, cd: 1e9, aim: 0 });
    }
    wave(s);
    const e = enemy(s, 'flaky_test', distNear(s, ai, TOWERS.ai.levels[0]!.range), 1e6);
    e.age = 2.5; // 사라져 있는 동안 (phase [2, 1])
    step(s);
    assert.equal(e.hp < 1e6, withObserv);
  }
});

test('제로 트러스트: 보스에게는 bossCut 만큼만, 웨이브를 막으면 SP', () => {
  const lv = TOWERS.zerotrust.levels[0]!;
  const hitOn = (kind: EnemyId): number => {
    const s = newGame('main', deckFor('zerotrust'));
    const z = put(s, 'zerotrust', 0);
    wave(s);
    const e = enemy(s, kind, distNear(s, z, lv.range), 1e6);
    step(s);
    return e.burnDps;
  };
  assert.equal(hitOn('bug'), lv.burn);
  assert.equal(hitOn('boss_bug'), lv.burn! * lv.bossCut!);
  assert.ok(lv.payout && lv.payout > 0);
});
