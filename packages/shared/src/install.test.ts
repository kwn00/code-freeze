/**
 * 3.0.0 (시즌 3) 의 규칙: package.json(덱), npm install(값·주머니·ulimit·자리), git merge, git mv, npm update,
 * 커피 머신(빠르게), 버그 바운티(웨이브마다 SP), npm uninstall, 무작위(rng)와 결정론.
 * 수치(★ 수치, INSTALL, ULIMIT, UPDATE, UNINSTALL, START_MONEY)는 밸런스를 맞추며 바뀌므로 여기에 숫자로 적지 않고 content.ts 에서 읽는다
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  COLS,
  DECK_SIZE,
  DEFAULT_DECK,
  INSTALL,
  MAPS,
  MAP_IDS,
  MAX_STAR,
  ROWS,
  START_MONEY,
  TOWERS,
  DECK_TOWER_IDS,
  ULIMIT,
  UPDATE,
  installCost,
  isDeck,
  uninstallValue,
  updateCost,
  waveBonusAt,
  type Cell,
  type EnemyId,
  type MapId,
  type TowerId,
} from './content';
import {
  STEP,
  canBuildAt,
  canInstall,
  canMerge,
  install,
  mapGeo,
  merge,
  mergePartners,
  move,
  newGame,
  nextSpot,
  powerOf,
  retire,
  spotOrder,
  startWave,
  step,
  uninstall,
  update,
  updateLevel,
  type Enemy,
  type GameEvent,
  type State,
  type Tower,
} from './sim';
import { seededRng, type Rng } from './rng';

// ── 도우미 ─────────────────────────────────────

/** 정한 도구를 정한 ★ 로 그 칸에 바로 세운다 (뽑기·돈을 거치지 않고 규칙만 볼 때). level 은 ★-1 */
function place(s: State, kind: TowerId, col: number, row: number, level = 0): Tower {
  assert.ok(canBuildAt(s, col, row), `${col},${row} 에 놓을 수 없다`);
  const t: Tower = { id: s.nextId++, kind, col, row, level, cd: 0, aim: Math.PI / 2 };
  s.towers.push(t);
  return t;
}

/** 버그 하나를 길 위 dist 에 둔다. stuck 이면 계속 얼어 있어 걷지 않는다 (밀기만 움직인다) */
function enemy(s: State, kind: EnemyId, dist: number, hp: number, stuck = false): Enemy {
  const e: Enemy = { id: s.nextId++, kind, hp, maxHp: hp, dist, slow: 1, burnDps: 0, burnLeft: 0, flash: 0, stunLeft: stuck ? 1e9 : 0, stunImmune: 0, age: 0, knockImmune: 0 };
  s.enemies.push(e);
  return e;
}

/** kinds 를 앞에 넣은 package.json (나머지는 DECK_TOWER_IDS 앞에서부터 채운다) */
function deckWith(...kinds: TowerId[]): TowerId[] {
  return [...kinds, ...DECK_TOWER_IDS.filter((k) => !kinds.includes(k))].slice(0, DECK_SIZE);
}

/** 웨이브 중인 판 (끝나지 않게 먼 뒤에 버그 하나를 걸어 둔다) */
function waveState(deck: readonly TowerId[] = DEFAULT_DECK, map: MapId = 'main'): State {
  const s = newGame(map, deck);
  s.status = 'wave';
  s.wave = 1;
  s.money = 1e9;
  s.queue = [{ at: 1e9, kind: 'bug' }];
  return s;
}

/** 부를 때마다 n 을 적어 두는 rng */
function recording(inner: Rng): { rng: Rng; calls: number[] } {
  const calls: number[] = [];
  return {
    calls,
    rng: (n) => {
      calls.push(n);
      return inner(n);
    },
  };
}

/** seconds 동안 돌리며 kind 가 쏜 빔 수 (AI 에이전트처럼 바로 맞히는 도구) */
function beams(s: State, kind: TowerId, seconds: number): number {
  let n = 0;
  for (let i = 0; i < Math.round(seconds / STEP); i++) {
    step(s);
    for (const ev of s.events) if (ev.t === 'beam' && ev.tower === kind) n++;
    s.events.length = 0;
  }
  return n;
}

const sorted = (kinds: readonly TowerId[]): TowerId[] => [...kinds].sort();
const key = ([c, r]: Cell): string => `${c},${r}`;
/** 공격하는 도구 (커피 머신·버그 바운티가 아닌 것) */
const ATTACKERS = DECK_TOWER_IDS.filter((k) => TOWERS[k].attack !== 'buff' && TOWERS[k].attack !== 'bank');
/** main 맵에서: 도구 자리 (0,1) 과 바로 옆 길 칸 (1,1) 의 가운데 (길 위 거리 2). 모든 공격 도구의 사거리 안 */
const SPOT: Cell = [0, 1];
const LANE_DIST = 2;

// ── package.json ───────────────────────────────

test('도구는 모두 ★1~★MAX_STAR 수치가 있고, 커피 머신은 모든 ★ 에 빠르게, 버그 바운티는 모든 ★ 에 SP 가 있다', () => {
  for (const k of DECK_TOWER_IDS) assert.equal(TOWERS[k].levels.length, MAX_STAR, k);
  for (const lv of TOWERS.coffee.levels) assert.ok((lv.haste ?? 0) > 0 && lv.range >= 1);
  for (const lv of TOWERS.bounty.levels) assert.ok((lv.payout ?? 0) > 0);
  assert.equal(TOWERS.coffee.attack, 'buff');
  assert.equal(TOWERS.bounty.attack, 'bank');
});

test('새 판: package.json 을 고르지 않으면 DEFAULT_DECK. 강화 단계는 모두 0, 주머니는 비어 있고, 깐 횟수는 0', () => {
  assert.ok(isDeck(DEFAULT_DECK));
  const keep = [...DEFAULT_DECK];
  const s = newGame();
  assert.deepEqual(s.deck, keep);
  assert.deepEqual(s.ups, new Array(DECK_SIZE).fill(0));
  assert.deepEqual(s.bag, []);
  assert.equal(s.installs, 0);
  assert.deepEqual(s.towers, []);
  assert.equal(s.money, START_MONEY);
  assert.ok(canInstall(s), '처음 돈으로 적어도 한 번은 깔 수 있다');
  s.deck.reverse();
  assert.deepEqual([...DEFAULT_DECK], keep, '판의 package.json 을 바꿔도 기본값은 그대로');
});

test('새 판: 고른 package.json 을 그대로 쓴다 (새 도구 커피 머신·버그 바운티도)', () => {
  const deck = DECK_TOWER_IDS.slice(-DECK_SIZE);
  assert.ok(deck.includes('coffee') && deck.includes('bounty'));
  for (const map of MAP_IDS) {
    const s = newGame(map, deck);
    assert.equal(s.map, map);
    assert.deepEqual(s.deck, deck);
    assert.deepEqual(s.ups, new Array(DECK_SIZE).fill(0));
  }
  const input = [...deck];
  const s = newGame('main', input);
  input.reverse();
  assert.deepEqual(s.deck, deck, '넘긴 배열을 나중에 바꿔도 판은 그대로');
});

test('새 판: 틀린 package.json 은 받지 않는다 (같은 도구 둘, 개수가 다름, 모르는 도구)', () => {
  const ok = [...DEFAULT_DECK];
  const bad: unknown[][] = [
    [ok[0], ...ok.slice(0, DECK_SIZE - 1)], // 같은 도구 둘
    ok.slice(0, DECK_SIZE - 1), // 모자람
    DECK_TOWER_IDS.slice(0, DECK_SIZE + 1), // 넘침
    [],
    [...ok.slice(0, DECK_SIZE - 1), 'npm'], // 모르는 도구
    [...ok.slice(0, DECK_SIZE - 1), undefined],
    [...ok.slice(0, DECK_SIZE - 1), 3],
  ];
  for (const d of bad) {
    assert.equal(isDeck(d), false, JSON.stringify(d));
    assert.throws(() => newGame('main', d as TowerId[]), /deck/, JSON.stringify(d));
  }
  assert.throws(() => newGame('nope' as MapId));
});

// ── npm install ────────────────────────────────

test('npm install: 값은 INSTALL.base 에서 깔 때마다 INSTALL.step 씩 오르고, 돈에서 빠지고, ★1 로 깔린다', () => {
  assert.equal(installCost(0), INSTALL.base);
  for (let n = 0; n < 100; n++) assert.equal(installCost(n + 1) - installCost(n), INSTALL.step);
  const s = newGame();
  s.money = 1e6;
  const rng = seededRng(6);
  for (let i = 0; i < ULIMIT; i++) {
    const cost = installCost(s.installs);
    assert.equal(cost, INSTALL.base + INSTALL.step * i);
    const money = s.money;
    const id = s.nextId;
    s.events.length = 0;
    const t = install(s, rng)!;
    assert.ok(t, `${i}번째`);
    assert.equal(s.money, money - cost);
    assert.equal(s.installs, i + 1);
    assert.equal(t.id, id);
    assert.equal(t.level, 0, '언제나 ★1');
    assert.ok(s.deck.includes(t.kind));
    assert.ok(s.towers.includes(t));
    assert.deepEqual(s.events, [{ t: 'install', col: t.col, row: t.row, kind: t.kind }]);
  }
});

test('npm install: 값은 웨이브가 지나도 내려가지 않고, 웨이브 중에도 깔 수 있다', () => {
  const s = newGame();
  s.money = 1e6;
  const rng = seededRng(9);
  for (let i = 0; i < 3; i++) assert.ok(install(s, rng));
  const cost = installCost(s.installs);
  startWave(s);
  assert.equal(s.status, 'wave');
  const money = s.money;
  assert.ok(install(s, rng), '웨이브 중');
  assert.equal(s.money, money - cost);
  s.queue = [];
  s.enemies = [];
  step(s);
  assert.equal(s.status, 'build');
  assert.equal(installCost(s.installs), cost + INSTALL.step);
  assert.equal(s.installs, 4);
});

test('npm install: 돈이 모자라면 깔 수 없다 (아무것도 바뀌지 않고 rng 도 쓰지 않는다)', () => {
  const s = newGame();
  const { rng, calls } = recording(seededRng(1));
  s.money = installCost(0) - 1;
  assert.equal(canInstall(s), false);
  const before = JSON.stringify(s);
  assert.equal(install(s, rng), null);
  assert.equal(install(s, rng, 0, 0), null);
  assert.equal(JSON.stringify(s), before);
  assert.deepEqual(calls, []);
  s.money = installCost(0);
  assert.ok(canInstall(s));
  assert.ok(install(s, rng));
  assert.equal(s.money, 0, '딱 맞으면 깔린다');
});

test(`ulimit: 도구가 ULIMIT(${ULIMIT})개 서 있으면 더 깔 수 없고, 지우거나 합치면 다시 깔 수 있다`, () => {
  for (const map of MAP_IDS) {
    const s = newGame(map);
    s.money = 1e9;
    const rng = seededRng(11);
    assert.ok(spotOrder(map).length > ULIMIT, `${map}: 빈칸이 한도보다 많다`);
    for (let i = 0; i < ULIMIT; i++) assert.ok(install(s, rng), `${map} ${i}`);
    assert.equal(s.towers.length, ULIMIT);
    assert.equal(canInstall(s), false);
    const free = nextSpot(s)!;
    assert.ok(free, '빈칸은 남아 있다');
    const before = JSON.stringify(s);
    assert.equal(install(s, rng), null);
    assert.equal(install(s, rng, free[0], free[1]), null);
    assert.equal(JSON.stringify(s), before, '아무것도 바뀌지 않는다');
    // 지우면 다시
    assert.ok(uninstall(s, s.towers[0]!.id));
    assert.ok(canInstall(s));
    assert.ok(install(s, rng));
    assert.equal(canInstall(s), false);
    // 합치면 다시 (주머니 방식이라 ULIMIT 개 중에는 늘 짝이 있다)
    const a = s.towers.find((t) => mergePartners(s, t).length > 0)!;
    assert.ok(a, '짝이 있다');
    assert.ok(merge(s, rng, a.id, mergePartners(s, a)[0]!.id));
    assert.ok(canInstall(s));
    assert.ok(install(s, rng));
  }
});

test('npm install: 길·낭떠러지·가시·다른 도구 위, 맵 밖, 정수가 아닌 칸에는 깔 수 없다 (아무것도 바뀌지 않고 rng 도 쓰지 않는다)', () => {
  const map: MapId = 'devnull';
  const def = MAPS[map];
  assert.ok(def.pits?.length && def.spikes?.length);
  const s = newGame(map);
  s.money = 1e6;
  const { rng, calls } = recording(seededRng(8));
  const taken = install(s, rng)!;
  const g = mapGeo(map);
  const lane = [...g.tiles].map((k) => k.split(',').map(Number) as [number, number]).find(([c, r]) => c >= 0 && r >= 0 && c < COLS && r < ROWS)!;
  const bad: [number, number][] = [
    lane,
    [...def.pits![0]!],
    [...def.spikes![0]!],
    [taken.col, taken.row],
    [-1, 0],
    [0, -1],
    [COLS, 0],
    [0, ROWS],
    [0.5, 0],
    [NaN, 0],
    [0, Infinity],
  ];
  const before = JSON.stringify(s);
  const n = calls.length;
  for (const [c, r] of bad) assert.equal(install(s, rng, c, r), null, `${c},${r}`);
  assert.equal(JSON.stringify(s), before);
  assert.equal(calls.length, n);
});

test('npm install: 판이 끝나면 깔 수 없다', () => {
  for (const end of ['lost', 'won', 'retired'] as const) {
    const s = newGame();
    s.money = 1e6;
    s.status = end;
    assert.equal(canInstall(s), false, end);
    assert.equal(install(s, seededRng(1)), null, end);
    assert.equal(install(s, seededRng(1), 0, 0), null, end);
    assert.equal(s.towers.length, 0);
  }
  const s = newGame();
  retire(s);
  assert.equal(install(s, seededRng(1)), null);
});

test('npm install: 자리를 주면 그 칸에, 주지 않으면 다음 자리(nextSpot)에 깐다', () => {
  for (const map of MAP_IDS) {
    const s = newGame(map);
    s.money = 1e6;
    const rng = seededRng(12);
    const order = spotOrder(map);
    assert.deepEqual(nextSpot(s), order[0]);
    const t = install(s, rng)!;
    assert.deepEqual([t.col, t.row], [...order[0]!]);
    const last = order[order.length - 1]!;
    const t2 = install(s, rng, last[0], last[1])!;
    assert.deepEqual([t2.col, t2.row], [...last]);
    assert.deepEqual(nextSpot(s), order[1]);
    // 다음 자리를 직접 골라 깔면, 그다음 자리로 넘어간다
    install(s, rng, order[1]![0], order[1]![1]);
    assert.deepEqual(nextSpot(s), order[2]);
    const t3 = install(s, rng)!;
    assert.deepEqual([t3.col, t3.row], [...order[2]!]);
  }
});

test('nextSpot: spotOrder 에서 아직 비어 있는 첫 칸이고, 빈칸이 없으면 null', () => {
  for (const map of MAP_IDS) {
    const s = newGame(map);
    const order = spotOrder(map);
    // 아무 순서로나 채운다 (시드를 준 섞기)
    const rng = seededRng(13);
    const cells = [...order];
    for (let i = cells.length - 1; i > 0; i--) {
      const j = rng(i + 1);
      [cells[i], cells[j]] = [cells[j]!, cells[i]!];
    }
    for (const c of cells) {
      assert.deepEqual(nextSpot(s), order.find(([x, y]) => canBuildAt(s, x, y)) ?? null);
      place(s, 'log', c[0], c[1]);
    }
    assert.equal(nextSpot(s), null);
  }
});

test('spotOrder: 맵마다 늘 같은 순서이고, 지을 수 있는 맵 안의 칸을 모두 한 번씩 담는다 (길·낭떠러지·가시는 없다). 첫 자리는 길 바로 옆', () => {
  for (const map of MAP_IDS) {
    const order = spotOrder(map);
    assert.deepEqual(spotOrder(map).map(key), order.map(key), '같은 순서');
    const keys = order.map(key);
    assert.equal(new Set(keys).size, keys.length, '겹치지 않는다');
    const s = newGame(map);
    const all: string[] = [];
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) if (canBuildAt(s, c, r)) all.push(`${c},${r}`);
    assert.deepEqual([...keys].sort(), all.sort(), '지을 수 있는 칸 모두');
    const g = mapGeo(map);
    for (const k of keys) assert.ok(!g.tiles.has(k) && !g.pits.has(k) && !g.spikes.has(k), `${map}: ${k}`);
    const [c0, r0] = order[0]!;
    assert.ok(
      [-1, 0, 1].some((dx) => [-1, 0, 1].some((dy) => g.tiles.has(`${c0 + dx},${r0 + dy}`))),
      `${map}: 첫 자리 ${c0},${r0} 이 길에서 떨어져 있다`,
    );
  }
});

// ── 주머니 ─────────────────────────────────────

test('주머니: 시드가 무엇이든 DECK_SIZE 번 깔 때마다 package.json 의 도구가 꼭 한 번씩 나온다 (지워도 주머니는 그대로)', () => {
  for (const deck of [[...DEFAULT_DECK], DECK_TOWER_IDS.slice(-DECK_SIZE)]) {
    for (let seed = 1; seed <= 40; seed++) {
      const s = newGame('main', deck);
      s.money = 1e9;
      const rng = seededRng(seed);
      const got: TowerId[] = [];
      for (let i = 0; i < DECK_SIZE * 6; i++) {
        const t = install(s, rng)!;
        got.push(t.kind);
        assert.ok(uninstall(s, t.id));
        // 주머니에는 이번 바퀴에 아직 안 나온 것만 있다
        const k = s.installs % DECK_SIZE;
        assert.equal(s.bag.length, (DECK_SIZE - k) % DECK_SIZE, `seed ${seed} #${i}`);
        assert.deepEqual(sorted([...s.bag, ...got.slice(got.length - (k || DECK_SIZE))]), sorted(deck), `seed ${seed} #${i}`);
      }
      for (let b = 0; b < got.length; b += DECK_SIZE) assert.deepEqual(sorted(got.slice(b, b + DECK_SIZE)), sorted(deck), `seed ${seed}: ${got.join(' ')}`);
    }
  }
});

test('주머니: 늘 같은 값(0 이나 n-1)을 주는 rng 로도 모든 도구가 돌아가며 나온다', () => {
  for (const rng of [(): number => 0, (n: number): number => n - 1]) {
    const s = newGame();
    s.money = 1e9;
    const got: TowerId[] = [];
    for (let i = 0; i < DECK_SIZE * 3; i++) {
      const t = install(s, rng)!;
      got.push(t.kind);
      uninstall(s, t.id);
    }
    for (let b = 0; b < got.length; b += DECK_SIZE) assert.deepEqual(sorted(got.slice(b, b + DECK_SIZE)), sorted(s.deck), got.join(' '));
  }
});

test('주머니: npm install 은 rng 에 주머니에 남은 수를 묻는다 (DECK_SIZE, …, 1 을 되풀이)', () => {
  const s = newGame();
  s.money = 1e9;
  const { rng, calls } = recording(seededRng(5));
  for (let i = 0; i < DECK_SIZE * 3; i++) uninstall(s, install(s, rng)!.id);
  assert.deepEqual(
    calls,
    Array.from({ length: DECK_SIZE * 3 }, (_, i) => DECK_SIZE - (i % DECK_SIZE)),
  );
});

test('주머니: 무엇이 나올지는 rng 에만 달렸다 (자리·맵과 상관없이 같은 rng 면 같은 순서, 시드가 다르면 달라진다)', () => {
  const kindsOf = (seed: number, map: MapId, far: boolean): TowerId[] => {
    const s = newGame(map);
    s.money = 1e9;
    const rng = seededRng(seed);
    const order = spotOrder(map);
    const cell = order[order.length - 1]!;
    const out: TowerId[] = [];
    for (let i = 0; i < DECK_SIZE * 4; i++) {
      const t = far ? install(s, rng, cell[0], cell[1])! : install(s, rng)!;
      out.push(t.kind);
      uninstall(s, t.id);
    }
    return out;
  };
  const seen = new Set<string>();
  for (let seed = 1; seed <= 10; seed++) {
    const base = kindsOf(seed, 'main', false);
    seen.add(base.join(' '));
    assert.deepEqual(kindsOf(seed, 'main', false), base);
    assert.deepEqual(kindsOf(seed, 'main', true), base, '자리를 골라도 같다');
    for (const map of MAP_IDS) assert.deepEqual(kindsOf(seed, map, false), base, `${map}: 맵이 달라도 같다`);
  }
  assert.ok(seen.size > 1, '시드가 다르면 순서가 다르다');
});

test('rng 가 범위 밖의 값이나 정수가 아닌 값을 주면 멈춘다 (서버의 실수를 조용히 넘기지 않는다)', () => {
  const bad: Rng[] = [(n) => n, (n) => n + 3, () => -1, () => 0.5, () => NaN, () => Infinity];
  for (const rng of bad) {
    const s = newGame();
    assert.throws(() => install(s, rng), /rng/);
    assert.equal(s.towers.length, 0);
    assert.equal(s.money, START_MONEY, '돈이 빠지지 않는다');
    assert.equal(s.installs, 0);
    const a = place(s, 'log', 0, 0);
    const b = place(s, 'log', 0, 1);
    assert.throws(() => merge(s, rng, a.id, b.id), /rng/);
    assert.equal(s.towers.length, 2, '합쳐지지 않는다');
    assert.equal(a.level, 0);
    assert.equal(a.kind, 'log');
  }
});

// ── git merge ──────────────────────────────────

test('git merge: 같은 도구 · 같은 ★ 둘 → ★ 하나 높은 도구 하나. 먼저 고른 칸에 서고 다른 하나는 사라진다 (돈은 들지 않는다)', () => {
  for (let lv = 0; lv < MAX_STAR - 1; lv++) {
    for (const firstA of [true, false]) {
      const s = newGame();
      const a = place(s, 'log', 2, 0, lv);
      const b = place(s, 'log', 6, 3, lv);
      const other = place(s, 'duck', 0, 0, lv);
      const [first, second] = firstA ? [a, b] : [b, a];
      const money = s.money;
      const nextId = s.nextId;
      const { rng, calls } = recording(() => 1);
      const m = merge(s, rng, first.id, second.id)!;
      assert.ok(m);
      assert.equal(m.id, first.id);
      assert.equal(m.level, lv + 1);
      assert.equal(m.kind, s.deck[1]);
      assert.deepEqual([m.col, m.row], [first.col, first.row]);
      assert.equal(m.cd, TOWERS[m.kind].levels[lv + 1]!.cooldown, '쿨다운을 처음부터');
      assert.deepEqual(
        s.towers.map((t) => t.id).sort(),
        [first.id, other.id].sort(),
      );
      assert.ok(canBuildAt(s, second.col, second.row), '다른 하나의 칸은 빈다');
      assert.equal(s.money, money);
      assert.equal(s.nextId, nextId, '새 id 를 쓰지 않는다');
      assert.deepEqual(calls, [DECK_SIZE], 'package.json 의 도구 수만큼에서 고른다');
      assert.deepEqual(
        s.events.filter((e) => e.t === 'merge'),
        [{ t: 'merge', col: first.col, row: first.row, col2: second.col, row2: second.row, kind: m.kind, level: lv + 1 }],
      );
    }
  }
});

test('git merge: 결과 종류는 package.json 의 도구 중 rng 가 고른 것 (같은 종류를 포함해 어느 도구든 나올 수 있다)', () => {
  for (const deck of [[...DEFAULT_DECK], DECK_TOWER_IDS.slice(-DECK_SIZE)]) {
    for (let i = 0; i < DECK_SIZE; i++) {
      const s = newGame('main', deck);
      const a = place(s, deck[0]!, 2, 0);
      const b = place(s, deck[0]!, 6, 3);
      assert.equal(merge(s, () => i, a.id, b.id)!.kind, deck[i]);
    }
  }
  // 시드를 준 rng 로 여러 번: 언제나 package.json 안에서, 모든 종류가 나온다
  const seen = new Set<TowerId>();
  const s = newGame();
  const rng = seededRng(7);
  for (let k = 0; k < 200; k++) {
    s.towers = [];
    const a = place(s, 'log', 2, 0);
    const b = place(s, 'log', 6, 3);
    const m = merge(s, rng, a.id, b.id)!;
    assert.ok(s.deck.includes(m.kind));
    seen.add(m.kind);
  }
  assert.equal(seen.size, DECK_SIZE);
});

test('git merge: 종류나 ★ 이 다르거나, 한 도구를 자기와, 없는 도구, 가장 높은 ★ 은 합칠 수 없다 (아무것도 바뀌지 않고 rng 도 쓰지 않는다)', () => {
  const s = newGame();
  const log0 = place(s, 'log', 0, 0);
  const log0b = place(s, 'log', 0, 1);
  const duck0 = place(s, 'duck', 0, 2);
  const log1 = place(s, 'log', 0, 3, 1);
  const top = place(s, 'log', 0, 4, MAX_STAR - 1);
  const top2 = place(s, 'log', 0, 6, MAX_STAR - 1);
  const near = place(s, 'log', 0, 7, MAX_STAR - 2);
  const near2 = place(s, 'log', 0, 9, MAX_STAR - 2);
  const { rng, calls } = recording(() => 0);
  const before = JSON.stringify(s);
  for (const [a, b] of [
    [log0, duck0],
    [log0, log1],
    [log0, log0],
    [top, top2],
  ] as const) {
    assert.equal(canMerge(a, b), false, `${a.kind}${a.level} + ${b.kind}${b.level}`);
    assert.equal(merge(s, rng, a.id, b.id), null);
  }
  assert.equal(merge(s, rng, log0.id, 9999), null);
  assert.equal(merge(s, rng, 9999, log0.id), null);
  assert.equal(JSON.stringify(s), before);
  assert.deepEqual(calls, []);
  assert.ok(canMerge(log0, log0b));
  assert.ok(canMerge(near, near2));
  assert.equal(merge(s, () => 0, near.id, near2.id)!.level, MAX_STAR - 1, '가장 높은 ★ 까지는 합칠 수 있다');
});

test('mergePartners: 같은 도구 · 같은 ★ 인 다른 도구들 (가장 높은 ★ 은 없다)', () => {
  const s = newGame();
  const a = place(s, 'log', 0, 0);
  const b = place(s, 'log', 0, 1);
  const c = place(s, 'log', 0, 2);
  const d = place(s, 'log', 0, 3, 1);
  const e = place(s, 'duck', 0, 4);
  const t1 = place(s, 'ai', 0, 6, MAX_STAR - 1);
  place(s, 'ai', 0, 7, MAX_STAR - 1);
  assert.deepEqual(mergePartners(s, a).map((t) => t.id), [b.id, c.id]);
  assert.deepEqual(mergePartners(s, b).map((t) => t.id), [a.id, c.id]);
  assert.deepEqual(mergePartners(s, d), []);
  assert.deepEqual(mergePartners(s, e), []);
  assert.deepEqual(mergePartners(s, t1), []);
});

test('git merge: 웨이브 중에도 되고, 판이 끝나면 안 된다', () => {
  const s = waveState();
  const a = place(s, 'log', 0, 0);
  const b = place(s, 'log', 0, 1);
  assert.ok(merge(s, () => 0, a.id, b.id));
  for (const end of ['lost', 'retired'] as const) {
    const t = newGame();
    const x = place(t, 'log', 0, 0);
    const y = place(t, 'log', 0, 1);
    if (end === 'retired') retire(t);
    else t.status = end;
    assert.equal(merge(t, () => 0, x.id, y.id), null, end);
    assert.equal(t.towers.length, 2);
    assert.equal(x.level, 0);
  }
});

test('git merge: 합친 도구는 쿨다운을 처음부터 기다린다 (합쳐서 바로 쏘지 못한다)', () => {
  const s = waveState(deckWith('ai'));
  const a = place(s, 'ai', SPOT[0], SPOT[1]);
  const b = place(s, 'ai', 0, 0);
  enemy(s, 'bug', LANE_DIST, 1e9, true);
  const m = merge(s, () => s.deck.indexOf('ai'), a.id, b.id)!;
  assert.equal(m.kind, 'ai');
  const cd = TOWERS.ai.levels[1]!.cooldown;
  let first = 0;
  for (let i = 1; i <= Math.ceil(cd / STEP) + 5 && !first; i++) {
    step(s);
    if (s.events.some((e) => e.t === 'beam')) first = i;
    s.events.length = 0;
  }
  assert.ok(first > 0, '언젠가는 쏜다');
  assert.ok(Math.abs(first * STEP - cd) <= STEP + 1e-9, `${first * STEP}초 뒤에 처음 쐈다 (쿨다운 ${cd})`);
  // 견주어: 그냥 깔린 도구는 바로 쏜다
  const s2 = waveState(deckWith('ai'));
  place(s2, 'ai', SPOT[0], SPOT[1], 1);
  enemy(s2, 'bug', LANE_DIST, 1e9, true);
  step(s2);
  assert.ok(s2.events.some((e) => e.t === 'beam'));
});

// ── git mv ─────────────────────────────────────

test('git mv: 짓는 시간에만, 지을 수 있는 빈칸으로 옮긴다 (공짜, 종류·★·쿨다운은 그대로)', () => {
  const map: MapId = 'devnull';
  const def = MAPS[map];
  const s = newGame(map);
  const t = place(s, 'log', 0, 0, 2);
  const other = place(s, 'duck', 8, 0);
  t.cd = 0.3;
  const money = s.money;
  assert.ok(move(s, t.id, 2, 5));
  assert.deepEqual([t.col, t.row, t.kind, t.level, t.cd], [2, 5, 'log', 2, 0.3]);
  assert.equal(s.money, money);
  assert.ok(canBuildAt(s, 0, 0), '떠난 칸은 빈다');
  // 못 가는 칸
  const lane = [...mapGeo(map).tiles].map((k) => k.split(',').map(Number) as [number, number]).find(([c, r]) => c >= 0 && r >= 0 && c < COLS && r < ROWS)!;
  const bad: [number, number][] = [lane, [...def.pits![0]!], [...def.spikes![0]!], [other.col, other.row], [-1, 0], [COLS, 0], [0, ROWS], [0.5, 1], [NaN, 1]];
  for (const [c, r] of bad) assert.equal(move(s, t.id, c, r), false, `${c},${r}`);
  assert.equal(move(s, 9999, 0, 0), false, '없는 도구');
  assert.deepEqual([t.col, t.row], [2, 5]);
  // 웨이브 중에는 못 옮긴다
  startWave(s);
  assert.equal(move(s, t.id, 0, 0), false);
  assert.deepEqual([t.col, t.row], [2, 5]);
  // 끝난 판
  retire(s);
  assert.equal(move(s, t.id, 0, 0), false);
});

// ── npm update ─────────────────────────────────

test('npm update: package.json 의 도구만, UPDATE.costs 순서대로 값을 내고, 끝까지 올리면 더 못 올린다', () => {
  // package.json 에 없는 도구는 돈이 넉넉해도 못 올린다 (어느 칸의 강화도 바뀌지 않는다)
  const fresh = newGame();
  fresh.money = 1e9;
  for (const k of DECK_TOWER_IDS.filter((x) => !fresh.deck.includes(x))) {
    assert.equal(update(fresh, k), false, k);
    assert.equal(powerOf(fresh, k), 1);
  }
  assert.equal(update(fresh, 'nope' as TowerId), false);
  assert.equal(fresh.money, 1e9);
  assert.deepEqual(fresh.ups, new Array(DECK_SIZE).fill(0));
  const s = newGame();
  s.money = 1e9;
  for (const [i, kind] of s.deck.entries()) {
    for (let lv = 0; lv < UPDATE.costs.length; lv++) {
      assert.equal(updateLevel(s, kind), lv);
      assert.equal(updateCost(lv), UPDATE.costs[lv]);
      const money = s.money;
      assert.ok(update(s, kind), `${kind} ${lv}`);
      assert.equal(s.money, money - UPDATE.costs[lv]!);
      assert.equal(s.ups[i], lv + 1);
      assert.ok(Math.abs(powerOf(s, kind) - (1 + UPDATE.bonus * (lv + 1))) < 1e-12);
    }
    assert.equal(updateCost(UPDATE.costs.length), null);
    const money = s.money;
    assert.equal(update(s, kind), false, '끝까지 올렸다');
    assert.equal(s.money, money);
    // 뒤의 종류는 아직 그대로
    for (const k of s.deck.slice(i + 1)) assert.equal(powerOf(s, k), 1);
  }
  const outside = DECK_TOWER_IDS.find((k) => !s.deck.includes(k))!;
  const money = s.money;
  assert.equal(update(s, outside), false, 'package.json 에 없는 도구');
  assert.equal(update(s, 'nope' as TowerId), false);
  assert.equal(s.money, money);
  assert.equal(updateLevel(s, outside), 0);
  assert.equal(powerOf(s, outside), 1);
});

test('npm update: 돈이 모자라거나 판이 끝나면 못 올리고, 웨이브 중에는 된다', () => {
  const s = newGame();
  const kind = s.deck[0]!;
  s.money = UPDATE.costs[0]! - 1;
  assert.equal(update(s, kind), false);
  assert.equal(s.money, UPDATE.costs[0]! - 1);
  assert.equal(updateLevel(s, kind), 0);
  s.money = UPDATE.costs[0]!;
  startWave(s);
  assert.ok(update(s, kind), '웨이브 중');
  assert.equal(s.money, 0);
  retire(s);
  s.money = 1e9;
  assert.equal(update(s, kind), false, '끝난 판');
  assert.equal(updateLevel(s, kind), 1);
});

test('npm update: 힘(powerOf)이 모든 공격 도구의 피해에 그대로 곱해진다 (이미 서 있는 도구까지)', () => {
  for (const kind of ATTACKERS) {
    const dealt = (ups: number): { dealt: number; pw: number } => {
      const s = waveState(deckWith(kind));
      place(s, kind, SPOT[0], SPOT[1]);
      for (let i = 0; i < ups; i++) assert.ok(update(s, kind));
      const e = enemy(s, 'bug', LANE_DIST, 1e6, true);
      for (let i = 0; i < 30 * 10; i++) step(s);
      return { dealt: 1e6 - e.hp, pw: powerOf(s, kind) };
    };
    const base = dealt(0);
    assert.ok(base.dealt > 0, `${kind}: 맞혔다`);
    assert.equal(base.pw, 1);
    for (let ups = 1; ups <= UPDATE.costs.length; ups++) {
      const up = dealt(ups);
      assert.ok(up.pw > 1);
      assert.ok(Math.abs(up.dealt / base.dealt - up.pw) < 1e-6, `${kind} 강화 ${ups}: 피해 ×${up.dealt / base.dealt}, 힘 ×${up.pw}`);
    }
  }
});

test('npm update: 방화벽의 화상(초당 피해)도 같은 배수로 세지고, 다른 종류는 그대로', () => {
  for (let ups = 0; ups <= UPDATE.costs.length; ups++) {
    const s = waveState(deckWith('firewall', 'log'));
    place(s, 'firewall', SPOT[0], SPOT[1]);
    s.ups[s.deck.indexOf('firewall')] = ups;
    const e = enemy(s, 'bug', LANE_DIST, 1e6, true);
    step(s);
    assert.ok(Math.abs(e.burnDps - TOWERS.firewall.levels[0]!.burn! * powerOf(s, 'firewall')) < 1e-9, `${ups}: ${e.burnDps}`);
    assert.equal(powerOf(s, 'log'), 1);
  }
});

// ── 커피 머신 ──────────────────────────────────

/** AI 에이전트(★ aiLevel) 하나와 커피 머신들을 세우고, 같은 시간 동안 AI 가 쏜 수 (커피의 강화 단계 ups) */
function aiShots(coffees: { level: number; at: Cell }[], aiLevel = 0, ups = 0): number {
  const s = waveState(deckWith('ai', 'coffee'));
  place(s, 'ai', SPOT[0], SPOT[1], aiLevel);
  for (const c of coffees) place(s, 'coffee', c.at[0], c.at[1], c.level);
  for (let i = 0; i < ups; i++) assert.ok(update(s, 'coffee'));
  enemy(s, 'bug', LANE_DIST, 1e12, true);
  // 쿨다운 100번쯤: 쏜 수의 비가 빠르기의 비와 거의 같다
  return beams(s, 'ai', 100 * TOWERS.ai.levels[aiLevel]!.cooldown);
}
const NEAR_A: Cell = [0, 2];
const NEAR_B: Cell = [0, 0];
const haste = (level: number): number => TOWERS.coffee.levels[level]!.haste!;

test('커피 머신: 둘레의 같은 ★ 도구가 haste 만큼 더 빨리 쏜다', () => {
  const base = aiShots([]);
  const fast = aiShots([{ level: 0, at: NEAR_A }]);
  assert.ok(fast > base, `${fast} <= ${base}`);
  assert.ok(Math.abs(fast / base - (1 + haste(0))) < 0.03, `×${fast / base}, haste ${haste(0)}`);
});

test('커피 머신: ★ 과 상관없이 둘레 도구에 듣는다 (자기보다 높은 ★ 에도)', () => {
  // 3.0.0 처음 규칙은 '같거나 낮은 ★ 에만' 이었는데, 그러면 셋에 하나꼴로 아무것도 돕지 못해 쓸모가 없었다
  const lower = aiShots([{ level: 2, at: NEAR_A }], 0);
  assert.ok(Math.abs(lower / aiShots([], 0) - (1 + haste(2))) < 0.03, '★3 커피 → ★1 AI');
  const higher = aiShots([{ level: 0, at: NEAR_A }], 3);
  assert.ok(Math.abs(higher / aiShots([], 3) - (1 + haste(0))) < 0.03, '★1 커피 → ★4 AI');
});

test('커피 머신: 여러 대는 겹치지 않고 가장 센 것 하나만 듣는다', () => {
  const one = aiShots([{ level: 0, at: NEAR_A }]);
  assert.equal(aiShots([{ level: 0, at: NEAR_A }, { level: 0, at: NEAR_B }]), one, '★1 둘 = ★1 하나');
  const strong = aiShots([{ level: 2, at: NEAR_A }]);
  assert.equal(aiShots([{ level: 0, at: NEAR_B }, { level: 2, at: NEAR_A }]), strong, '★1 + ★3 = ★3 하나');
  assert.ok(strong > one);
});

test('커피 머신: 사거리 밖의 도구에는 듣지 않는다', () => {
  for (let level = 0; level < MAX_STAR; level++) {
    const range = TOWERS.coffee.levels[level]!.range;
    const far: Cell = [SPOT[0], SPOT[1] + Math.floor(range) + 1];
    assert.ok(far[1] < ROWS);
    assert.equal(aiShots([{ level, at: far }], 0), aiShots([], 0), `★${level + 1} 커피, ${far[1] - SPOT[1]}칸 떨어짐`);
  }
});

test('커피 머신: npm update 하면 빠르게 하는 정도(haste)도 힘만큼 세진다', () => {
  const ups = UPDATE.costs.length;
  const base = aiShots([]);
  const fast = aiShots([{ level: 0, at: NEAR_A }], 0, ups);
  const pw = 1 + UPDATE.bonus * ups;
  assert.ok(Math.abs(fast / base - (1 + haste(0) * pw)) < 0.03, `×${fast / base}, haste ${haste(0)} × ${pw}`);
  assert.ok(fast > aiShots([{ level: 0, at: NEAR_A }]), '강화하지 않은 커피보다 빠르다');
});

test('커피 머신: 모든 공격 도구를 빠르게 한다 (둘레 공격·밀치기 포함)', () => {
  for (const kind of ATTACKERS) {
    const dealt = (coffee: boolean): number => {
      const s = waveState(deckWith(kind, 'coffee'));
      place(s, kind, SPOT[0], SPOT[1]);
      if (coffee) place(s, 'coffee', NEAR_A[0], NEAR_A[1]);
      const e = enemy(s, 'bug', LANE_DIST, 1e9, true);
      for (let i = 0; i < 30 * 30; i++) step(s);
      return 1e9 - e.hp;
    };
    const base = dealt(false);
    assert.ok(base > 0, kind);
    assert.ok(dealt(true) > base, `${kind}: 커피를 두어도 빨라지지 않았다`);
  }
});

test('커피 머신과 버그 바운티는 어느 ★ 이든, 강화해도 공격하지 않는다', () => {
  for (const kind of ['coffee', 'bounty'] as const) {
    for (let level = 0; level < MAX_STAR; level++) {
      const s = waveState(deckWith(kind));
      s.ups[0] = UPDATE.costs.length;
      place(s, kind, SPOT[0], SPOT[1], level);
      const e = enemy(s, 'bug', LANE_DIST, 1000, true);
      const seen = new Set<GameEvent['t']>();
      for (let i = 0; i < 30 * 10; i++) {
        step(s);
        for (const ev of s.events) seen.add(ev.t);
        s.events.length = 0;
        assert.equal(s.shots.length, 0);
      }
      assert.equal(e.hp, 1000, `${kind} ★${level + 1}`);
      assert.equal(e.burnDps, 0);
      assert.equal(e.knocks ?? 0, 0);
      assert.deepEqual([...seen], [], `${kind} ★${level + 1}: ${[...seen].join(',')}`);
    }
  }
});

// ── 버그 바운티 ────────────────────────────────

test('버그 바운티: 웨이브를 막으면 서 있는 바운티마다 ★ 의 payout × npm update 배수 (반올림) 를 더 받는다', () => {
  const levels = [0, 0, 2, MAX_STAR - 1];
  for (let ups = 0; ups <= UPDATE.costs.length; ups++) {
    const s = newGame('main', deckWith('bounty'));
    levels.forEach((lv, i) => place(s, 'bounty', 0, i, lv));
    s.ups[s.deck.indexOf('bounty')] = ups;
    const pw = powerOf(s, 'bounty');
    assert.ok(Math.abs(pw - (1 + UPDATE.bonus * ups)) < 1e-12);
    const want = levels.reduce((a, lv) => a + Math.round(TOWERS.bounty.levels[lv]!.payout! * pw), 0);
    startWave(s);
    s.queue = [];
    const money = s.money;
    step(s);
    assert.equal(s.status, 'build');
    const clear = s.events.find((e): e is Extract<GameEvent, { t: 'wave_clear' }> => e.t === 'wave_clear')!;
    assert.ok(clear);
    assert.deepEqual(clear, { t: 'wave_clear', wave: 1, bonus: waveBonusAt(1), payout: want });
    assert.equal(s.money, money + waveBonusAt(1) + want);
  }
});

test('버그 바운티: 없으면 0 이고, 웨이브를 막지 못하면(장애·퇴근) 받지 못한다', () => {
  const s = newGame();
  startWave(s);
  s.queue = [];
  step(s);
  const clear = s.events.find((e): e is Extract<GameEvent, { t: 'wave_clear' }> => e.t === 'wave_clear')!;
  assert.equal(clear.payout, 0);
  // 장애: 마지막 버그가 prod 에 닿아 진다
  const lost = newGame('main', deckWith('bounty'));
  place(lost, 'bounty', 0, 0, MAX_STAR - 1);
  startWave(lost);
  lost.queue = [];
  lost.lives = 1;
  enemy(lost, 'bug', mapGeo('main').length - 0.001, 1e6);
  const money = lost.money;
  step(lost);
  assert.equal(lost.status, 'lost');
  assert.equal(lost.money, money);
  assert.ok(!lost.events.some((e) => e.t === 'wave_clear'));
  // 퇴근
  const r = newGame('main', deckWith('bounty'));
  place(r, 'bounty', 0, 0, MAX_STAR - 1);
  startWave(r);
  const m2 = r.money;
  retire(r);
  step(r);
  assert.equal(r.money, m2);
  assert.ok(!r.events.some((e) => e.t === 'wave_clear'));
});

// ── npm uninstall ──────────────────────────────

test('npm uninstall: ★ 마다 uninstallValue 만 돌려받고, 그 값은 늘 그 ★ 을 만드는 데 든 값보다 적다', () => {
  for (let lv = 0; lv < MAX_STAR; lv++) {
    const s = newGame();
    const t = place(s, 'log', 0, 0, lv);
    const money = s.money;
    assert.ok(uninstall(s, t.id));
    assert.equal(s.money, money + uninstallValue(lv));
    assert.equal(s.towers.length, 0);
    assert.ok(canBuildAt(s, 0, 0));
    // ★(lv+1) 하나는 ★1 을 2^lv 개 깔아 합쳐야 나온다: 가장 싸게 깔았어도 그 값보다 적게 돌려받는다
    assert.ok(uninstallValue(lv) < 2 ** lv * installCost(0), `★${lv + 1}: ${uninstallValue(lv)} >= ${2 ** lv * installCost(0)}`);
  }
  const s = newGame();
  assert.equal(uninstall(s, 12345), false, '없는 도구');
  const t = place(s, 'log', 0, 0);
  s.status = 'lost';
  const money = s.money;
  assert.equal(uninstall(s, t.id), false, '끝난 판');
  assert.equal(s.towers.length, 1);
  assert.equal(s.money, money);
});

test('npm install → (git merge →) npm uninstall 을 몇 번 되풀이해도 돈이 늘지 않는다 (지우고 다시 뽑기로 SP 를 벌 수 없다)', () => {
  const s = newGame();
  s.money = 1e7;
  const rng = seededRng(3);
  let prev = s.money;
  for (let i = 0; i < 300; i++) {
    const t = install(s, rng)!;
    assert.ok(t);
    assert.ok(uninstall(s, t.id));
    assert.ok(s.money < prev, `${i}: ${s.money} >= ${prev}`);
    prev = s.money;
  }
  // 한도까지 깔고, 합칠 수 있는 것을 다 합치고, 모두 지우기를 되풀이해도
  for (let round = 0; round < 30; round++) {
    while (canInstall(s)) install(s, rng);
    for (;;) {
      const a = s.towers.find((t) => mergePartners(s, t).length > 0);
      if (!a) break;
      merge(s, rng, a.id, mergePartners(s, a)[0]!.id);
    }
    for (const t of [...s.towers]) uninstall(s, t.id);
    assert.ok(s.money < prev, `${round}: ${s.money} >= ${prev}`);
    prev = s.money;
  }
});

test('공짜 다시 뽑기는 없다: 짓는 시간에 깔고 바로 지워도 깐 값을 모두 돌려받지 못하고, 깐 횟수·주머니도 되돌아가지 않는다', () => {
  const s = newGame();
  const rng = seededRng(4);
  const cost = installCost(s.installs);
  const t = install(s, rng)!;
  assert.equal(s.status, 'build');
  const bag = [...s.bag];
  const money = s.money;
  assert.ok(uninstall(s, t.id));
  assert.equal(s.money, money + uninstallValue(0));
  assert.ok(s.money < START_MONEY, '처음보다 적다');
  assert.ok(uninstallValue(0) < cost);
  assert.equal(s.installs, 1, '다음 뽑기 값이 내려가지 않는다');
  assert.equal(installCost(s.installs), cost + INSTALL.step);
  assert.deepEqual(s.bag, bag, '지운 도구가 주머니로 돌아가지 않는다');
});

// ── 결정론 ─────────────────────────────────────

/**
 * 시드를 준 rng 로 정해진 방식대로 노는 봇: 짓는 시간에 짝이 있으면 합치고 없으면 뽑고, 강화하고, 하나를 다음 자리로 옮긴다.
 * 웨이브 중에도 3초마다 합치고 뽑는다
 */
function playBot(seed: number, map: MapId, deck: readonly TowerId[], waves: number): State {
  const s = newGame(map, deck);
  const rng = seededRng(seed);
  const act = (): void => {
    for (let guard = 0; guard < 100; guard++) {
      const a = s.towers.find((t) => mergePartners(s, t).length > 0);
      if (a && merge(s, rng, a.id, mergePartners(s, a)[0]!.id)) continue;
      if (canInstall(s) && install(s, rng)) continue;
      break;
    }
  };
  while (s.wave < waves && s.status === 'build') {
    act();
    update(s, s.deck[s.wave % DECK_SIZE]!);
    const spot = nextSpot(s);
    if (spot && s.towers[0]) move(s, s.towers[0].id, spot[0], spot[1]);
    s.events.length = 0;
    startWave(s);
    for (let i = 0; i < 30 * 600 && (s.status as string) === 'wave'; i++) {
      step(s);
      if (i % 90 === 0) act();
    }
  }
  return s;
}

test('결정론: 같은 시드 · 같은 명령이면 몇 웨이브가 지나도 상태가 똑같고, 시드가 다르면 달라진다', () => {
  const deck = deckWith('log', 'test', 'coffee', 'bounty', 'duck');
  const states = new Set<string>();
  for (const map of ['main', 'devnull'] as const) {
    for (let seed = 1; seed <= 4; seed++) {
      const a = playBot(seed, map, deck, 6);
      const b = playBot(seed, map, deck, 6);
      assert.ok(a.wave >= 3, `${map} ${seed}: ${a.wave} 웨이브`);
      assert.ok(a.installs > DECK_SIZE);
      assert.equal(JSON.stringify(a), JSON.stringify(b), `${map} 시드 ${seed}`);
      if (map === 'main') states.add(JSON.stringify(a));
    }
  }
  assert.ok(states.size > 1, '시드가 다르면 판이 달라진다');
});
