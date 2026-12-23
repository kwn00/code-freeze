import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  COLS,
  DECK_SIZE,
  DEFAULT_DECK,
  IDLE_LIMIT_MS,
  MAP_IDS,
  MAX_STAR,
  RESUME_WINDOW_MS,
  ROWS,
  START_MONEY,
  TOWERS,
  DECK_TOWER_IDS, TOWER_IDS,
  ULIMIT,
  UPDATE,
  canBuildAt,
  auditCost,
  canMerge,
  deckIndexOf,
  deckOfIndex,
  installCost,
  isBoardTowers,
  isDeckIndex,
  kitOf,
  newGame,
  nextSpot,
  seededRng,
  uninstallValue,
  isOver,
  updateCost,
  type Cell,
  type GameEvent,
  type Kit,
  type MapId,
  type Rng,
  type ServerMsg,
  type Snapshot,
  type State,
  type Tower,
  type TowerId,
} from '@code-freeze/shared';
import { Game, GameManager, secureRng, type RunReport } from './game';
import { Leaderboard, MemoryStore, compareRuns, isValidEntry } from './leaderboard';

type Ranked = { rank: number | null; best: number | null; prev: number | null } | null;
/** 기본 package.json 의 도구 번호 */
const DECK_IX = deckIndexOf(DEFAULT_DECK);
/** 가장 큰 번호 DECK_SIZE 개 (새 도구 coffee·bounty 가 들어 있다) */
const TOP_IX = DECK_TOWER_IDS.map((_, i) => i).slice(-DECK_SIZE);

function setup(record: (r: RunReport) => Promise<Ranked> = async () => null, opts: { map?: MapId; deck?: readonly TowerId[]; rng?: Rng } = {}) {
  const out: ServerMsg[] = [];
  const g = new Game('tester', (m) => out.push(m), record, 0, opts.map, opts.deck, opts.rng ?? seededRng(1));
  const snaps = (): Snapshot[] => out.filter((m): m is Snapshot => m.t === 'state');
  // 타워·kit 은 바뀔 때만 오므로, 마지막으로 받은 것을 함께 돌려준다
  const last = (): Snapshot & { towers: NonNullable<Snapshot['towers']>; kit: Kit | undefined } => {
    const all = snaps();
    return { ...all.at(-1)!, towers: all.filter((m) => m.towers).at(-1)?.towers ?? [], kit: all.filter((m) => m.kit).at(-1)?.kit };
  };
  const events = (): GameEvent[] => snaps().flatMap((m) => m.events);
  return { g, out, snaps, last, events };
}

/** 길·낭떠러지 같은, 도구를 놓을 수 없는 칸 하나 */
function blockedCell(s: State): Cell {
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) if (!canBuildAt(s, c, r)) return [c, r];
  throw new Error('no blocked cell');
}
/** 비어 있는 칸 하나 (skip 에 든 칸은 빼고) */
function freeCell(s: State, skip: readonly Cell[] = []): Cell {
  for (let r = 0; r < ROWS; r++)
    for (let c = 0; c < COLS; c++) if (canBuildAt(s, c, r) && !skip.some(([x, y]) => x === c && y === r)) return [c, r];
  throw new Error('no free cell');
}
/** 같은 도구 · 같은 ★ 둘 (한 바퀴 DECK_SIZE 번 + 1 번 깔면 반드시 생긴다) */
function installPair(g: Game): [Tower, Tower] {
  g.state.money = Math.max(g.state.money, 1e6);
  for (let i = 0; i <= DECK_SIZE; i++) g.handle({ t: 'install' });
  const b = g.state.towers.at(-1)!;
  const a = g.state.towers.find((t) => canMerge(t, b))!;
  assert.ok(a, '같은 도구 둘');
  return [a, b];
}
const settle = (): Promise<void> => new Promise((r) => setImmediate(r));

test('클라이언트는 의도만 보내고, 돈과 무엇이 나올지는 서버가 정한다 (npm install)', () => {
  const { g, last } = setup();
  const spot = nextSpot(g.state)!;
  g.handle({ t: 'install' });
  g.tick(0);
  assert.equal(last().money, START_MONEY - installCost(0));
  assert.equal(last().towers.length, 1);
  const [id, kind, col, row, level] = last().towers[0]!;
  assert.deepEqual([col, row, level], [spot[0], spot[1], 0], '칸을 주지 않으면 서버가 고른 다음 자리에 ★1');
  assert.ok(DEFAULT_DECK.includes(DECK_TOWER_IDS[kind]!), 'package.json 의 도구');
  assert.equal(g.state.towers[0]!.id, id);
  // 길 위, 이미 깐 칸은 서버가 무시한다
  const path = blockedCell(g.state);
  g.handle({ t: 'install', col: path[0], row: path[1] });
  g.handle({ t: 'install', col: spot[0], row: spot[1] });
  g.tick(0);
  assert.equal(last().towers.length, 1);
  assert.equal(last().money, START_MONEY - installCost(0));
  // 칸을 주면 그 칸
  let money = START_MONEY - installCost(0);
  let n = 1;
  if (money >= installCost(n)) {
    const cell = freeCell(g.state);
    g.handle({ t: 'install', col: cell[0], row: cell[1] });
    g.tick(0);
    assert.deepEqual(last().towers.at(-1)!.slice(2), [cell[0], cell[1], 0]);
    money -= installCost(n++);
  }
  // 돈이 모자란 설치는 무시한다 (몇 번 깔 수 있는지는 content.ts 의 값으로 센다)
  while (n < ULIMIT && money >= installCost(n)) money -= installCost(n++);
  for (let i = 0; i < 2 * ULIMIT; i++) g.handle({ t: 'install' });
  g.tick(0);
  assert.equal(last().towers.length, n);
  assert.equal(last().money, money);
  assert.ok(last().money >= 0);
  assert.equal(last().kit?.installs, n);
});

test('3.0.0: ulimit 만큼만 서 있을 수 있고, 지우면 다시 깔 수 있다', () => {
  const { g } = setup();
  g.state.money = 1e9;
  for (let i = 0; i < ULIMIT + 5; i++) g.handle({ t: 'install' });
  assert.equal(g.state.towers.length, ULIMIT);
  assert.equal(g.state.installs, ULIMIT);
  g.handle({ t: 'uninstall', id: g.state.towers[0]!.id });
  g.handle({ t: 'install' });
  g.handle({ t: 'install' });
  assert.equal(g.state.towers.length, ULIMIT);
  assert.equal(g.state.installs, ULIMIT + 1);
});

test('4.0.0: npm audit fix --force 는 서버가 뽑고 판정한다 (값 · ★6 · 없는 도구)', () => {
  // 깔기 0, 그다음 0 → 붙는다 (40% 아래), 그다음 99 → 안 붙고 다른 종류의 첫 번째(0)
  const rolls = [0, 0, 99, 0];
  const { g, last, events } = setup(undefined, { rng: (n) => Math.min(rolls.length ? rolls.shift()! : 0, n - 1) });
  const s = g.state;
  g.handle({ t: 'install' });
  const t = s.towers[0]!;
  const kind = t.kind;
  const m0 = s.money;
  const c0 = auditCost(s.installs, 0, 0);
  g.handle({ t: 'audit', id: t.id });
  g.tick(0);
  assert.deepEqual([t.kind, t.level, s.audits], [kind, 1, 1]);
  assert.equal(s.money, m0 - c0);
  assert.deepEqual(events().find((e) => e.t === 'audit'), { t: 'audit', col: t.col, row: t.row, kind, level: 1, ok: true });
  assert.equal(last().kit?.audits, 1);
  assert.deepEqual(last().towers.find((r) => r[0] === t.id), [t.id, TOWER_IDS.indexOf(kind), t.col, t.row, 1]);
  // 안 붙으면 ★ 은 그대로, 다른 종류
  const c1 = auditCost(s.installs, 1, 1);
  const m1 = s.money;
  g.handle({ t: 'audit', id: t.id });
  g.tick(0);
  assert.equal(t.level, 1);
  assert.equal(t.kind, s.deck.filter((k) => k !== kind)[0]);
  assert.equal(s.money, m1 - c1);
  // 없는 도구, ★6, SP 가 모자라면 무시한다
  g.handle({ t: 'audit', id: 99999 });
  t.level = MAX_STAR - 1;
  g.handle({ t: 'audit', id: t.id });
  t.level = 1;
  s.money = auditCost(s.installs, 1, s.audits) - 1;
  g.handle({ t: 'audit', id: t.id });
  assert.deepEqual([t.level, s.audits], [1, 2]);
});

test('4.0.0: git merge --octopus 는 서버가 판정한다 (조합법 · ★4 · 하나만)', () => {
  const deck: TowerId[] = ['test', 'ai', 'revert', 'log', 'duck'];
  const { g, last, events } = setup(undefined, { deck });
  const s = g.state;
  const put = (kind: TowerId, level: number): Tower => {
    const [col, row] = nextSpot(s)!;
    const t: Tower = { id: s.nextId++, kind, col, row, level, cd: 0, aim: 0 };
    s.towers.push(t);
    return t;
  };
  const [a, b, c] = [put('test', 3), put('ai', 3), put('revert', 2)];
  const other = put('log', 5);
  const m0 = s.money;
  // ★3 이 섞이면, 조합법 밖의 도구면, 없는 도구면 무시한다
  g.handle({ t: 'octopus', id: a.id, a: b.id, b: c.id });
  g.handle({ t: 'octopus', id: a.id, a: b.id, b: other.id });
  g.handle({ t: 'octopus', id: a.id, a: b.id, b: 99999 });
  g.tick(0);
  assert.equal(s.towers.length, 4);
  assert.equal(events().filter((e) => e.t === 'octopus').length, 0);
  c.level = 3;
  g.handle({ t: 'octopus', id: c.id, a: a.id, b: b.id });
  g.tick(0);
  assert.deepEqual(
    s.towers.map((t) => t.id),
    [c.id, other.id],
  );
  assert.equal(c.kind, 'cicd');
  assert.equal(s.money, m0);
  assert.deepEqual(events().find((e) => e.t === 'octopus'), { t: 'octopus', col: c.col, row: c.row, col2: a.col, row2: a.row, col3: b.col, row3: b.row, kind: 'cicd' });
  assert.deepEqual(last().towers.find((r) => r[0] === c.id), [c.id, TOWER_IDS.indexOf('cicd'), c.col, c.row, 0]);
  // 둘째 전설은 안 된다
  const more = [put('test', 5), put('ai', 5), put('revert', 5)];
  g.handle({ t: 'octopus', id: more[0]!.id, a: more[1]!.id, b: more[2]!.id });
  g.tick(0);
  assert.equal(s.towers.filter((t) => t.kind === 'cicd').length, 1);
  assert.equal(s.towers.length, 5);
});

test('3.0.0: git merge · git mv · npm update · npm uninstall 을 서버가 판정한다', () => {
  const { g, last, events } = setup();
  const s = g.state;
  const [a, b] = installPair(g);
  assert.equal(s.towers.length, DECK_SIZE + 1);
  assert.equal(new Set(s.towers.map((t) => t.kind)).size, DECK_SIZE, '한 바퀴에 모든 도구가 한 번씩');
  const [ac, ar, bc, br] = [a.col, a.row, b.col, b.row];
  // 다른 종류와는 합칠 수 없다
  const other = s.towers.find((t) => t.kind !== a.kind)!;
  g.handle({ t: 'merge', id: a.id, other: other.id });
  g.handle({ t: 'merge', id: a.id, other: a.id });
  g.handle({ t: 'merge', id: a.id, other: 99999 });
  assert.equal(s.towers.length, DECK_SIZE + 1);
  // 합치기: 결과는 id 의 칸에 ★2, 종류는 package.json 중 하나, 공짜, 쿨다운은 처음부터
  const money = s.money;
  g.handle({ t: 'merge', id: a.id, other: b.id });
  g.tick(0);
  assert.equal(s.towers.length, DECK_SIZE);
  assert.ok(!s.towers.includes(b));
  assert.deepEqual([a.col, a.row, a.level], [ac, ar, 1]);
  assert.ok(DEFAULT_DECK.includes(a.kind));
  assert.equal(s.money, money, '합치기는 공짜');
  assert.equal(a.cd, TOWERS[a.kind].levels[1]!.cooldown);
  assert.deepEqual(last().towers.find((r) => r[0] === a.id), [a.id, TOWER_IDS.indexOf(a.kind), ac, ar, 1]);
  assert.ok(!last().towers.some((r) => r[0] === b.id));
  assert.deepEqual(
    events().find((e) => e.t === 'merge'),
    { t: 'merge', col: ac, row: ar, col2: bc, row2: br, kind: a.kind, level: 1 },
  );
  // 이미 없는 도구, ★ 이 다른 도구와는 합칠 수 없다
  g.handle({ t: 'merge', id: a.id, other: b.id });
  const low = s.towers.find((t) => t !== a)!;
  const kind = a.kind;
  a.kind = low.kind; // 종류만 같게 (★ 은 다르다)
  g.handle({ t: 'merge', id: a.id, other: low.id });
  a.kind = kind;
  assert.equal(s.towers.length, DECK_SIZE);
  // git mv: 빈칸으로, 공짜로. 남의 칸·길 위로는 안 된다
  const free = freeCell(s);
  g.handle({ t: 'move', id: a.id, col: free[0], row: free[1] });
  assert.deepEqual([a.col, a.row], free);
  assert.equal(s.money, money);
  const path = blockedCell(s);
  g.handle({ t: 'move', id: a.id, col: other.col, row: other.row });
  g.handle({ t: 'move', id: a.id, col: path[0], row: path[1] });
  g.handle({ t: 'move', id: 99999, col: ac, row: ar });
  assert.deepEqual([a.col, a.row], free);
  g.tick(0);
  assert.deepEqual(last().towers.find((r) => r[0] === a.id)!.slice(2, 4), free);
  // npm update: 한 종류 전체를 강화 (package.json 에 없는 도구는 무시)
  const up = DEFAULT_DECK[2]!;
  const m0 = s.money;
  g.handle({ t: 'update', kind: up });
  g.tick(0);
  assert.equal(s.money, m0 - updateCost(0)!);
  assert.deepEqual(last().kit?.ups, DEFAULT_DECK.map((_, i) => (i === 2 ? 1 : 0)));
  const outside = DECK_TOWER_IDS.find((k) => !DEFAULT_DECK.includes(k))!;
  g.handle({ t: 'update', kind: outside });
  assert.equal(s.money, m0 - updateCost(0)!);
  for (let i = 0; i < UPDATE.costs.length + 3; i++) g.handle({ t: 'update', kind: up });
  assert.equal(s.ups[2], UPDATE.costs.length, '끝까지 올리면 더 오르지 않는다');
  assert.equal(s.money, m0 - UPDATE.costs.reduce((x, y) => x + y, 0));
  // npm uninstall: 지우고 uninstallValue 만 돌려받는다
  const m1 = s.money;
  g.handle({ t: 'uninstall', id: a.id });
  assert.equal(s.money, m1 + uninstallValue(1));
  assert.ok(!s.towers.includes(a));
  g.handle({ t: 'uninstall', id: a.id });
  g.handle({ t: 'uninstall', id: 99999 });
  assert.equal(s.money, m1 + uninstallValue(1));
  assert.equal(s.towers.length, DECK_SIZE - 1);
});

test('3.0.0: 웨이브 중에도 깔기·합치기·강화는 되고, 옮기기는 웨이브 사이에만. 끝난 판은 손댈 수 없다', () => {
  const { g } = setup();
  const s = g.state;
  const [a, b] = installPair(g);
  g.handle({ t: 'wave' });
  assert.equal(s.status, 'wave');
  const [ac, ar] = [a.col, a.row];
  const free = freeCell(s);
  g.handle({ t: 'move', id: a.id, col: free[0], row: free[1] });
  assert.deepEqual([a.col, a.row], [ac, ar], '웨이브 중에는 옮기지 못한다');
  g.handle({ t: 'merge', id: a.id, other: b.id });
  assert.equal(a.level, 1, '웨이브 중에도 합친다');
  g.handle({ t: 'install' });
  assert.equal(s.towers.length, DECK_SIZE + 1);
  g.handle({ t: 'update', kind: DEFAULT_DECK[0]! });
  assert.equal(s.ups[0], 1);
  g.handle({ t: 'retire' });
  assert.equal(s.status, 'retired');
  const before = JSON.stringify(s);
  const c = s.towers.find((t) => t !== a)!;
  for (const msg of [
    { t: 'install' },
    { t: 'install', col: free[0], row: free[1] },
    { t: 'merge', id: a.id, other: c.id },
    { t: 'move', id: a.id, col: free[0], row: free[1] },
    { t: 'update', kind: DEFAULT_DECK[1]! },
    { t: 'uninstall', id: a.id },
    { t: 'wave' },
  ] as const)
    g.handle(msg);
  assert.equal(JSON.stringify(s), before);
});

test('3.0.0: 아무 순서로 명령을 보내도 웨이브 사이에는 SP 가 늘지 않고, 칸·한도·★·package.json 규칙이 지켜진다', () => {
  const rnd = seededRng(2026);
  for (const seed of [1, 2, 3, 4]) {
    const map = MAP_IDS[seed % MAP_IDS.length]!;
    const deck = deckOfIndex(seed % 2 ? TOP_IX : DECK_IX);
    const g = new Game('퍼즈', () => {}, async () => null, 0, map, deck, seededRng(seed));
    const s = g.state;
    const start = 5000;
    s.money = start;
    const empty = newGame(map, deck);
    let merges = 0;
    for (let i = 0; i < 1500; i++) {
      const ids = s.towers.map((t) => t.id);
      const anyId = (): number => (ids.length && rnd(4) ? ids[rnd(ids.length)]! : 1 + rnd(60));
      switch (rnd(7)) {
        case 0:
          g.handle({ t: 'install' });
          break;
        case 1:
          g.handle({ t: 'install', col: rnd(COLS), row: rnd(ROWS) });
          break;
        case 2:
          g.handle({ t: 'merge', id: anyId(), other: anyId() });
          break;
        case 3: {
          // 합칠 수 있는 짝이 있으면 합친다 (높은 ★ 을 만들어 지우기까지 해 본다)
          const t = s.towers.find((x) => s.towers.some((y) => canMerge(x, y)));
          const u = t && s.towers.find((y) => canMerge(t, y));
          if (t && u) {
            g.handle({ t: 'merge', id: t.id, other: u.id });
            merges++;
          }
          break;
        }
        case 4:
          g.handle({ t: 'move', id: anyId(), col: rnd(COLS), row: rnd(ROWS) });
          break;
        case 5:
          g.handle({ t: 'update', kind: DECK_TOWER_IDS[rnd(DECK_TOWER_IDS.length)]! });
          break;
        case 6:
          g.handle({ t: 'uninstall', id: anyId() });
          break;
      }
      const where = `seed ${seed} step ${i}`;
      assert.ok(s.money >= 0 && s.money <= start, `${where}: SP ${s.money}`);
      assert.ok(s.towers.length <= ULIMIT, where);
      assert.equal(new Set(s.towers.map((t) => `${t.col},${t.row}`)).size, s.towers.length, `${where}: 한 칸에 하나`);
      assert.equal(new Set(s.towers.map((t) => t.id)).size, s.towers.length, where);
      for (const t of s.towers) {
        assert.ok(canBuildAt(empty, t.col, t.row), `${where}: 놓을 수 있는 칸`);
        assert.ok(Number.isInteger(t.level) && t.level >= 0 && t.level < MAX_STAR, where);
        assert.ok(s.deck.includes(t.kind), where);
      }
      assert.ok(s.bag.every((k) => s.deck.includes(k)) && new Set(s.bag).size === s.bag.length, where);
      assert.ok(s.ups.every((u) => Number.isInteger(u) && u >= 0 && u <= UPDATE.costs.length), where);
      assert.equal(s.status, 'build');
    }
    assert.ok(merges > 0, `seed ${seed}: 합치기를 해 봤다`);
  }
});

test('3.0.0: 같은 시드의 무작위를 넣으면 같은 판 (테스트·봇용), 시드가 다르면 다른 판이 나온다', () => {
  const play = (seed: number): string => {
    const out: ServerMsg[] = [];
    const g = new Game('봇', (m) => out.push(m), async () => null, 0, 'main', DEFAULT_DECK, seededRng(seed));
    g.state.money = 1e6;
    for (let i = 0; i < 12; i++) g.handle({ t: 'install' });
    for (let round = 0; round < 8; round++) {
      const t = g.state.towers.find((x) => g.state.towers.some((y) => canMerge(x, y)));
      const u = t && g.state.towers.find((y) => canMerge(t, y));
      if (!t || !u) break;
      g.handle({ t: 'merge', id: t.id, other: u.id });
    }
    g.tick(0);
    return JSON.stringify([g.state.towers.map((t) => [t.id, t.kind, t.col, t.row, t.level]), kitOf(g.state), out]);
  };
  assert.equal(play(42), play(42));
  assert.ok(new Set([1, 2, 3, 4, 5, 6, 7, 8].map(play)).size > 1, '시드에 따라 나오는 도구가 달라진다');
});

test('3.0.0: 실제 판의 무작위는 운영체제 CSPRNG 이고, 시드 있는 난수는 서버 코드에 없다', () => {
  const g = new Game('x', () => {}, async () => null, 0);
  assert.equal((g as unknown as { rng: Rng }).rng, secureRng, '무작위를 넘기지 않으면 secureRng');
  const read = (f: string): string => readFileSync(new URL(f, import.meta.url), 'utf8');
  for (const f of ['./game.ts', './index.ts']) {
    const src = read(f);
    assert.ok(!src.includes('seededRng'), `${f} 에 seededRng 가 없다`);
    assert.ok(!src.includes('Math.random'), `${f} 에 Math.random 이 없다`);
  }
  const src = read('./game.ts');
  assert.match(src, /import\s*\{[^}]*\brandomInt\b[^}]*\}\s*from\s*'node:crypto'/);
  assert.match(src, /secureRng\s*:\s*Rng\s*=\s*\(n\)\s*=>\s*randomInt\(n\)/);
  const seen = new Set<number>();
  for (let i = 0; i < 2000; i++) {
    const v = secureRng(DECK_SIZE);
    assert.ok(Number.isInteger(v) && v >= 0 && v < DECK_SIZE, String(v));
    seen.add(v);
  }
  assert.equal(seen.size, DECK_SIZE);
  // 실제 판도 깔기·합치기가 된다
  const [a, b] = installPair(g);
  g.handle({ t: 'merge', id: a.id, other: b.id });
  assert.equal(a.level, 1);
  assert.ok(g.state.deck.includes(a.kind));
});

test('3.0.0: package.json·뽑기 상태(kit)는 바뀔 때만 보내고, 다시 붙으면 다시 보낸다', () => {
  const deck = deckOfIndex(TOP_IX);
  const { g, snaps } = setup(undefined, { deck });
  g.tick(0);
  assert.deepEqual(snaps()[0]!.kit, { deck: TOP_IX, ups: TOP_IX.map(() => 0), bag: [], installs: 0, audits: 0 }, '첫 상태에는 들어 있다');
  g.handle({ t: 'speed', s: 2 });
  g.tick(0);
  assert.equal(snaps().length, 2);
  assert.ok(!('kit' in snaps()[1]!), '바뀌지 않았으면 빠진다');
  g.state.money = 1e6;
  g.handle({ t: 'install' });
  g.tick(0);
  const k = snaps().at(-1)!.kit!;
  assert.equal(k.installs, 1);
  assert.equal(k.bag.length, DECK_SIZE - 1);
  assert.deepEqual(k, kitOf(g.state));
  // 웨이브 중의 상태에도 바뀌지 않으면 빠진다
  const from = snaps().length;
  g.handle({ t: 'wave' });
  for (let i = 0; i < 60; i++) g.tick(0);
  assert.ok(snaps().length > from + 1);
  assert.ok(snaps().slice(from).every((m) => !('kit' in m)), '웨이브 중에도 같으면 빠진다');
  // 강화하면 다음 상태에 다시 온다 (한 번만)
  const at = snaps().length;
  g.handle({ t: 'update', kind: deck[0]! });
  for (let i = 0; i < 9; i++) g.tick(0);
  const withKit = snaps().slice(at).filter((m) => m.kit);
  assert.equal(withKit.length, 1);
  assert.deepEqual(withKit[0]!.kit!.ups, TOP_IX.map((_, i) => (i === 0 ? 1 : 0)));
  assert.equal(snaps().slice(at)[0], withKit[0], '바로 다음 상태에');
  // 새 연결의 화면은 kit 을 모른다: 다시 붙으면 바로 보낸다
  g.detach(0);
  const out2: ServerMsg[] = [];
  g.attach((m) => out2.push(m), 0);
  const first = out2.find((m): m is Snapshot => m.t === 'state')!;
  assert.deepEqual(first.kit, kitOf(g.state));
  assert.ok(first.towers, '타워도 다시 보낸다');
});

test('3.0.0: 다시 시작하면 같은 package.json, 고르면 그것으로. 이어 하기는 하던 판의 것 그대로', () => {
  const deck = deckOfIndex(TOP_IX);
  const { g, snaps } = setup(undefined, { deck });
  assert.deepEqual(g.state.deck, deck);
  g.state.money = 1e6;
  g.handle({ t: 'install' });
  g.handle({ t: 'install' });
  g.handle({ t: 'update', kind: deck[0]! });
  g.handle({ t: 'restart' });
  assert.deepEqual(g.state.deck, deck, '고르지 않으면 하던 판의 package.json');
  assert.deepEqual([g.state.towers, g.state.bag, g.state.installs, g.state.ups], [[], [], 0, deck.map(() => 0)], '새 판');
  g.tick(0);
  assert.deepEqual(snaps().at(-1)!.kit?.deck, TOP_IX);
  g.handle({ t: 'restart', deck: DECK_IX });
  assert.deepEqual(g.state.deck, [...DEFAULT_DECK], '고르면 그것으로');
  g.tick(0);
  assert.deepEqual(snaps().at(-1)!.kit?.deck, DECK_IX);
  g.handle({ t: 'restart', map: 'hotfix' });
  assert.deepEqual([g.state.map, g.state.deck], ['hotfix', [...DEFAULT_DECK]], '맵만 고르면 package.json 은 그대로');
  g.handle({ t: 'restart', map: 'devnull', deck: TOP_IX });
  assert.deepEqual([g.state.map, g.state.deck], ['devnull', deck]);
  // 이어 하기: 끊겼다 다시 붙어도 package.json·주머니·강화·설치 횟수·도구가 그대로
  g.state.money = 1e6;
  g.handle({ t: 'install' });
  g.handle({ t: 'update', kind: deck[1]! });
  const before = JSON.stringify([g.state.deck, g.state.bag, g.state.ups, g.state.installs, g.state.towers]);
  g.detach(1000);
  for (let i = 0; i < 10; i++) g.tick(1000);
  const out2: ServerMsg[] = [];
  g.attach((m) => out2.push(m), 2000);
  assert.equal(JSON.stringify([g.state.deck, g.state.bag, g.state.ups, g.state.installs, g.state.towers]), before);
  assert.deepEqual(out2.find((m): m is Snapshot => m.t === 'state')!.kit, kitOf(g.state));
});

test('4.2.0: 진 판의 결과에만 장애 보고서를, 이전 최고가 있으면 prev 를 싣는다. 기록(RunReport)은 그대로', async () => {
  const reports: RunReport[] = [];
  const { g, out } = setup(async (r) => (reports.push(r), { rank: 2, best: null, prev: 9 }));
  // 도구 없이: 첫 스프린트에 깎이고, 그다음에 진다
  for (let w = 0; w < 5 && !isOver(g.state); w++) {
    g.handle({ t: 'wave' });
    for (let k = 0; k < 90_000 && g.state.status === 'wave'; k++) g.tick(0);
  }
  assert.equal(g.state.status, 'lost');
  await settle();
  const res = out.find((m) => m.t === 'result');
  assert.ok(res && res.t === 'result');
  assert.equal(res.result.prev, 9);
  assert.ok(res.result.loss!.from < 20 && res.result.loss!.before, '앞 스프린트에서 이미 깎였다');
  assert.ok(res.result.loss!.leaks.length >= 1);
  assert.ok(!('loss' in reports[0]!) && !('prev' in reports[0]!), '저장되는 기록에는 없다');
  assert.ok(out.every((m) => m.t !== 'state' || !('loss' in m)), '상태 메시지에도 없다');
});

test('4.2.0: 내 최고 스프린트는 불러온 뒤에만, 그 맵의 같은 닉네임 것만', async () => {
  const lb = new Leaderboard(new MemoryStore(), 4);
  const run = (name: string, map: 'main' | 'loop', cleared: number): void => void lb.record({ map, name, won: false, cleared, lives: 0, kills: 1, time: 10, simSeconds: 10, wallSeconds: 10, towers: [], deck: DECK_IX });
  run('가', 'main', 12);
  assert.equal(lb.topCleared('가', 'main'), null, '아직 불러오지 못했으면 말하지 않는다');
  await lb.init();
  assert.equal(lb.topCleared('가', 'main'), 12);
  run('가', 'main', 9);
  assert.equal(lb.topCleared('가', 'main'), 12);
  assert.equal(lb.topCleared('가', 'loop'), null);
  assert.equal(lb.topCleared('나', 'main'), null);
});

test('4.3.0: 닉네임의 맵별 최고 스프린트. 순위표(50등) 밖이어도, 불러오기 전에는 비어 있다', async () => {
  const lb = new Leaderboard(new MemoryStore(), 4);
  const run = (name: string, map: 'main' | 'loop', cleared: number): void => void lb.record({ map, name, won: false, cleared, lives: 0, kills: 1, time: 10, simSeconds: 10, wallSeconds: 10, towers: [], deck: DECK_IX });
  run('가', 'main', 12);
  assert.deepEqual(lb.bestsOf('가'), {});
  await lb.init();
  run('가', 'main', 9);
  run('가', 'loop', 3);
  for (let i = 0; i < 60; i++) run(`고수${i}`, 'main', 25);
  assert.deepEqual(lb.bestsOf('가'), { main: 12, loop: 3 });
  assert.deepEqual(lb.bestsOf('나'), {});
});

test('4.2.0: prev 는 이 판을 더하기 전의 최고다 (새 최고를 세워도 옛 최고를 돌려준다). 남기지 않은 판이면 없다', async () => {
  const lb = new Leaderboard(new MemoryStore(), 4);
  await lb.init();
  const run = (name: string, cleared: number): ReturnType<Leaderboard['recordWithPrev']> => lb.recordWithPrev({ map: 'main', name, won: false, cleared, lives: 0, kills: 1, time: 10, simSeconds: 10, wallSeconds: 10, towers: [], deck: DECK_IX });
  assert.deepEqual(run('가', 5), { rank: 1, best: 1, prev: null });
  assert.deepEqual(run('가', 12), { rank: 1, best: 1, prev: 5 });
  assert.deepEqual(run('가', 9), { rank: 2, best: null, prev: 12 });
  assert.equal(run('가', 0), null);
  // 순위표(50등) 밖의 새 최고: 순위는 없어도 옛 최고는 있다
  for (let i = 0; i < 50; i++) run(`고수${i}`, 25);
  assert.deepEqual(run('가', 14), { rank: null, best: null, prev: 12 });
});

test('3.0.0: 기록(RunReport)에 그 판의 package.json 을 번호로(고른 순서대로) 남기고, 결과(RunResult)의 모양은 그대로', async () => {
  const deck = deckOfIndex([...TOP_IX].reverse());
  const reports: RunReport[] = [];
  const { g, out } = setup(async (r) => (reports.push(r), { rank: 1, best: 1, prev: null }), { deck });
  const [a, b] = installPair(g);
  g.handle({ t: 'merge', id: a.id, other: b.id });
  g.state.wave = 3;
  g.handle({ t: 'retire' });
  g.tick(0);
  await settle();
  assert.equal(reports.length, 1);
  assert.deepEqual(reports[0]!.deck, deckIndexOf(deck));
  assert.ok(isDeckIndex(reports[0]!.deck));
  assert.ok(isBoardTowers(reports[0]!.towers));
  assert.ok(reports[0]!.towers.some(([, level]) => level === 1), '합친 ★2 도 남는다');
  const res = out.find((m) => m.t === 'result');
  assert.ok(res && res.t === 'result');
  assert.deepEqual(Object.keys(res.result).sort(), ['best', 'cleared', 'kills', 'lives', 'map', 'rank', 'reason', 'won']);
  // 기록은 그대로 순위표에 남는다
  const lb = new Leaderboard(new MemoryStore(), 3);
  assert.deepEqual(lb.record(reports[0]!), { rank: 1, best: 1 });
  assert.deepEqual(lb.top('all')[0]!.deck, deckIndexOf(deck));
});

test('웨이브는 서버 틱으로만 흐르고, 빠르기는 ×5 를 넘지 않는다', () => {
  const { g } = setup();
  g.handle({ t: 'wave' });
  g.handle({ t: 'speed', s: 5 });
  for (let i = 0; i < 30; i++) g.tick(0);
  assert.ok(Math.abs(g.state.time - 5) < 1e-6, `서버 1초(30틱)에 sim 5초: ${g.state.time}`);
});

test('멈추면 시간이 흐르지 않고, 멈춘 동안 웨이브를 시작하지 못한다', () => {
  const { g } = setup();
  g.handle({ t: 'pause', on: true });
  g.handle({ t: 'wave' });
  assert.equal(g.state.status, 'build');
  g.handle({ t: 'pause', on: false });
  g.handle({ t: 'wave' });
  g.handle({ t: 'pause', on: true });
  const t = g.state.time;
  for (let i = 0; i < 30; i++) g.tick(0);
  assert.equal(g.state.time, t);
});

test('끊기면 멈추고, 다시 붙으면 멈춤 상태로 이어 간다. 오래 끊기면 닫는다', () => {
  const { g } = setup();
  g.handle({ t: 'wave' });
  g.tick(0);
  g.detach(1000);
  const t = g.state.time;
  for (let i = 0; i < 30; i++) g.tick(1000);
  assert.equal(g.state.time, t, '끊긴 동안 멈춤');
  assert.equal(g.expired(1000 + RESUME_WINDOW_MS - 1), null);
  const out: ServerMsg[] = [];
  g.attach((m) => out.push(m), 2000);
  assert.equal(g.paused, true);
  assert.equal(out[0]?.t, 'state');
  g.detach(3000);
  assert.equal(g.expired(3000 + RESUME_WINDOW_MS + 1), 'away');
});

test('아무것도 안 하면 닫힌다 (서버 메모리를 붙잡아 두지 못한다)', () => {
  const { g } = setup();
  assert.equal(g.expired(IDLE_LIMIT_MS + 1), 'idle');
  g.handle({ t: 'ping' }, IDLE_LIMIT_MS);
  assert.equal(g.expired(IDLE_LIMIT_MS + 1), null, '메시지가 오면 다시 센다');
});

test('판이 끝나면 결과를 한 번만 남기고 보낸다 (웨이브를 막을 때마다 보너스·바운티를 알린다)', async () => {
  const reports: RunReport[] = [];
  const { g, out, events } = setup(async (r) => {
    reports.push(r);
    return { rank: 1, best: 1, prev: null };
  });
  g.handle({ t: 'wave' });
  for (let i = 0; i < 30 * 600 && g.state.status !== 'build'; i++) g.tick(i * 33);
  // 타워가 없어서 새어 나가지만 첫 웨이브만으로는 지지 않는다 → 계속
  while ((g.state.status as string) === 'build') {
    g.handle({ t: 'wave' });
    for (let i = 0; i < 30 * 600 && (g.state.status as string) === 'wave'; i++) g.tick(1e6);
  }
  assert.equal(g.state.status, 'lost');
  for (let i = 0; i < 5; i++) g.tick(1e6);
  await settle();
  assert.equal(reports.length, 1);
  assert.equal(reports[0]!.won, false);
  assert.deepEqual(reports[0]!.deck, DECK_IX);
  assert.equal(out.filter((m) => m.t === 'result').length, 1);
  const clears = events().filter((e): e is Extract<GameEvent, { t: 'wave_clear' }> => e.t === 'wave_clear');
  assert.ok(clears.length >= 1);
  for (const e of clears) assert.deepEqual(Object.keys(e).sort(), ['bonus', 'payout', 't', 'wave']);
  assert.ok(clears.every((e) => e.payout === 0), '바운티가 없으면 0');
});

test('리더보드: 서버가 만든 기록만, 순위대로, 스프린트 0 은 제외', () => {
  const lb = new Leaderboard(new MemoryStore(), 0);
  const base = { map: 'main' as const, name: 'a', won: false, lives: 5, kills: 10, time: 100, simSeconds: 100, wallSeconds: 100, towers: [[0, 2], [1, 0]] as [number, number][], deck: DECK_IX };
  assert.equal(lb.record({ ...base, cleared: 0 }), null);
  assert.equal(lb.record({ ...base, cleared: 3 })?.rank, 1);
  assert.equal(lb.record({ ...base, name: 'b', cleared: 5 })?.rank, 1);
  assert.equal(lb.record({ ...base, name: 'c', cleared: 5, lives: 1 })?.rank, 2);
  // 서버 시간보다 빠른 판(빨리 감기 ×5 초과)은 버린다
  assert.equal(lb.record({ ...base, cleared: 9, simSeconds: 1000, wallSeconds: 10 }), null);
  // 이기지 않았는데 이겼다고 적힌 판, 이상한 이름은 버린다
  assert.equal(lb.record({ ...base, cleared: 3, won: true }), null);
  assert.equal(lb.record({ ...base, cleared: 3, name: '<b>' }), null);
  assert.deepEqual(lb.top('all').map((e) => e.name), ['b', 'c', 'a']);
});

test('3.0.0 리더보드: package.json 이 틀린 기록은 남기지 않고, 맞으면 순위표에 함께 나오며 다시 떠도 그대로 읽힌다', async () => {
  const store = new MemoryStore();
  const lb = new Leaderboard(store, 3);
  await lb.init();
  const base = { map: 'main' as const, won: false, lives: 5, kills: 10, time: 100, simSeconds: 100, wallSeconds: 100, towers: [] as [number, number][] };
  const rest = DECK_IX.slice(1);
  const bad: unknown[] = [
    [],
    DECK_IX.slice(0, -1),
    [...DECK_IX, DECK_TOWER_IDS.findIndex((_, i) => !DECK_IX.includes(i))],
    [DECK_IX[0], ...DECK_IX.slice(0, -1)],
    [-1, ...rest],
    [DECK_TOWER_IDS.length, ...rest],
    [0.5, ...rest],
    [...DEFAULT_DECK],
    DECK_IX.map(String),
    null,
    'main',
    {},
  ];
  for (const deck of bad) {
    assert.equal(lb.record({ ...base, name: '틀림', cleared: 3, deck: deck as never }), null, JSON.stringify(deck));
    assert.equal(isValidEntry({ name: '틀림', cleared: 3, lives: 5, kills: 10, won: false, endedAt: 1, deck: deck as never }), false, JSON.stringify(deck));
  }
  assert.deepEqual(lb.top('all'), []);
  // 시즌 3 의 판: 새 도구, ★6, 고른 package.json
  const towers: [number, number][] = [
    [0, 4],
    [TOWER_IDS.indexOf('coffee'), MAX_STAR - 1],
    [TOWER_IDS.indexOf('bounty'), 0],
  ];
  assert.deepEqual(lb.record({ ...base, name: '덱', cleared: 3, deck: TOP_IX, towers }), { rank: 1, best: 1 });
  assert.deepEqual(lb.record({ ...base, name: '기본덱', cleared: 2, deck: DECK_IX }), { rank: 2, best: 2 });
  assert.deepEqual(lb.top('all').map((e) => [e.name, e.deck, e.towers]), [['덱', TOP_IX, towers], ['기본덱', DECK_IX, []]]);
  assert.deepEqual(lb.top('best')[0]!.deck, TOP_IX);
  await lb.flush();
  const again = new Leaderboard(store, 3);
  await again.init();
  assert.deepEqual(again.top('all').map((e) => [e.name, e.deck]), [['덱', TOP_IX], ['기본덱', DECK_IX]]);
  // 다음 시즌에서 지난 시즌으로 읽어도
  const next = new Leaderboard(store, 4);
  assert.deepEqual((await next.pastTop(3, 'all')).map((e) => [e.rank, e.name, e.deck]), [[1, '덱', TOP_IX], [2, '기본덱', DECK_IX]]);
});

test('3.0.0 리더보드: 예전 시즌의 기록(package.json 없음, 도구 번호 0~9, 단계 0~3)도 그대로 읽고 내보낸다', async () => {
  const store = new MemoryStore();
  const season2: [number, number][] = [];
  for (let k = 0; k < 10; k++) for (let l = 3; l >= 0; l--) season2.push([k, l]);
  const old = { lives: 3, kills: 50, won: false, endedAt: 1, version: '2.3.0', season: 2 };
  await store.save({ ...old, id: 'o1', map: 'main', name: '옛기록', cleared: 25, towers: season2, time: 900 });
  await store.save({ ...old, id: 'o2', map: 'main', name: '옛성공', cleared: 31, won: true, towers: [[8, 3], [9, 3]] });
  await store.save({ ...old, id: 'o3', map: 'devnull', name: '널', cleared: 5, towers: [[9, 0]] });
  await store.save({ id: 'o4', map: 'main', season: 0, version: '0.1.1', name: '아주옛날', cleared: 10, lives: 2, kills: 9, won: true, endedAt: 1 });
  for (const r of await store.top(2, 50)) assert.ok(isValidEntry(r), r.name);
  const lb = new Leaderboard(store, 3);
  await lb.init();
  assert.deepEqual(lb.top('all'), [], '지금 시즌(3) 순위표는 따로');
  const past = await lb.pastTop(2, 'all');
  assert.deepEqual(past.map((e) => [e.rank, e.name, e.cleared, e.towers]), [[1, '옛성공', 31, [[8, 3], [9, 3]]], [2, '옛기록', 25, season2]]);
  assert.ok(past.every((e) => !('deck' in e)), 'package.json 이 없던 기록은 없이');
  assert.deepEqual((await lb.pastTop(2, 'best', 'devnull')).map((e) => e.name), ['널']);
  assert.deepEqual((await lb.pastTop(0)).map((e) => e.name), ['아주옛날']);
  assert.deepEqual(await lb.seasons(), [0, 2, 3]);
  // 시즌 2 서버(배포 전)로 읽어도 그대로
  const s2 = new Leaderboard(store, 2);
  await s2.init();
  assert.deepEqual(s2.top('all').map((e) => e.name), ['옛성공', '옛기록']);
});

test('리더보드: 종료할 때 돌고 있던 저장을 기다리고 남은 기록까지 쓴 뒤 저장소를 닫는다', async () => {
  const saved: string[] = [];
  let closed = false;
  const store = {
    persistent: true,
    top: async () => [],
    save: async (r: { name: string }) => {
      await new Promise((res) => setTimeout(res, 30));
      if (closed) throw new Error('closed');
      saved.push(r.name);
    },
    close: async () => {
      closed = true;
    },
  };
  const lb = new Leaderboard(store as never, 0);
  const base = { map: 'main' as const, won: false, lives: 5, kills: 10, time: 100, simSeconds: 100, wallSeconds: 100, cleared: 2, towers: [] as [number, number][], deck: DECK_IX };
  for (const name of ['a', 'b', 'c']) lb.record({ ...base, name });
  await lb.close();
  assert.deepEqual(saved, ['a', 'b', 'c']);
  assert.equal(closed, true);
});

test('healthz: 저장소 상태는 DB 에 묻지 않고 마지막 불러오기 · 저장 결과로 정한다', async () => {
  // DATABASE_URL 이 없으면 메모리
  const mem = new Leaderboard(new MemoryStore(), 3);
  assert.equal(mem.storeState, 'memory');
  await mem.init();
  assert.equal(mem.storeState, 'memory', '불러와도 메모리는 메모리');

  let failLoad = true;
  let failSave = true;
  let asked = 0;
  const store = {
    persistent: true,
    top: async () => {
      asked++;
      if (failLoad) throw new Error('postgres://user:secret@host/db 연결 실패');
      return [];
    },
    seasons: async () => [],
    save: async () => {
      if (failSave) throw new Error('db down');
    },
    close: async () => {},
  };
  const lb = new Leaderboard(store as never, 3);
  assert.equal(lb.storeState, 'connecting', '처음 불러오기 전');
  await lb.init();
  assert.equal(lb.storeState, 'retrying', '불러오기 실패 → 다시 시도 중');
  const before = asked;
  assert.equal(lb.storeState, 'retrying');
  assert.equal(asked, before, '상태를 볼 때 저장소에 묻지 않는다');
  failLoad = false;
  await lb.init();
  assert.equal(lb.storeState, 'ok', '다시 불러오면 ok');

  // 저장이 실패하면 retrying, 못 쓴 기록 수를 센다
  const base = { map: 'main' as const, won: false, lives: 5, kills: 10, time: 100, simSeconds: 100, wallSeconds: 100, cleared: 2, towers: [] as [number, number][], deck: DECK_IX };
  lb.record({ ...base, name: 'a' });
  await lb.flush();
  assert.equal(lb.storeState, 'retrying');
  assert.equal(lb.unsaved, 1);
  failSave = false;
  await lb.flush();
  assert.equal(lb.storeState, 'ok', '남은 기록을 다 쓰면 ok');
  assert.equal(lb.unsaved, 0);
  await lb.close();
});

test('판 하나의 오류는 그 판만 닫고 소켓 정리 콜백을 부른다', () => {
  const expired: string[] = [];
  const m = new GameManager((_g, why) => expired.push(why));
  const g = new Game('x', () => {}, async () => null, 0);
  g.tick = () => {
    throw new Error('boom');
  };
  m.add(g);
  m.tickAll(0);
  m.stop();
  assert.equal(m.count, 0);
  assert.deepEqual(expired, ['idle']);
});

test('0.2.0: 퇴근하면 막은 스프린트로 결과를 남긴다', async () => {
  const reports: RunReport[] = [];
  const { g, out } = setup(async (r) => {
    reports.push(r);
    return { rank: 3, best: 2, prev: null };
  });
  g.state.wave = 33;
  g.handle({ t: 'retire' });
  g.tick(1e6);
  await settle();
  assert.equal(reports.length, 1);
  assert.equal(reports[0]!.cleared, 33);
  assert.equal(reports[0]!.won, true, '30 스프린트를 넘겼으면 프리즈 성공');
  const res = out.find((m) => m.t === 'result');
  assert.ok(res && res.t === 'result' && res.result.reason === 'retired' && res.result.rank === 3 && res.result.best === 2);
});

test('0.2.0: 다시 시작하거나 판이 닫혀도 막은 스프린트는 기록된다 (결과 메시지는 보내지 않는다)', async () => {
  const reports: RunReport[] = [];
  const rec = async (r: RunReport): Promise<Ranked> => {
    reports.push(r);
    return null;
  };
  const { g, out } = setup(rec);
  g.state.wave = 7;
  g.handle({ t: 'restart' });
  await settle();
  assert.equal(reports.at(-1)?.cleared, 7);
  assert.equal(out.filter((m) => m.t === 'result').length, 0);
  assert.equal(g.state.wave, 0);
  // 닫히는 판
  const m = new GameManager();
  const g2 = new Game('y', () => {}, rec, 0);
  g2.state.wave = 4;
  m.add(g2);
  g2.detach(0);
  m.tickAll(RESUME_WINDOW_MS + 1000);
  m.stop();
  await settle();
  assert.equal(reports.at(-1)?.cleared, 4);
  assert.equal(reports.length, 2, '한 판에 한 번');
});

test('리더보드: 0.1.x 의 프리즈 성공 기록(10 스프린트)은 그대로 읽고, 30 스프린트부터는 반드시 성공', () => {
  const lb = new Leaderboard(new MemoryStore(), 0);
  const base = { map: 'main' as const, name: 'a', lives: 5, kills: 10, time: 100, simSeconds: 100, wallSeconds: 100, towers: [] as [number, number][], deck: DECK_IX };
  assert.equal(lb.record({ ...base, cleared: 30, won: false }), null, '30 인데 성공이 아니면 버린다');
  assert.equal(lb.record({ ...base, cleared: 31, won: true })?.rank, 1);
  assert.ok(lb.record({ ...base, cleared: 10, won: false }));
});

test('리더보드: 저장소에서 읽은 0.1.x 기록(10 스프린트 성공)도 모양 검사를 통과한다', () => {
  assert.equal(isValidEntry({ name: '옛기록', cleared: 10, lives: 3, kills: 100, won: true, endedAt: 1 }), true);
  assert.equal(isValidEntry({ name: '옛기록', cleared: 9, lives: 3, kills: 100, won: true, endedAt: 1 }), false);
});

test('서버가 꺼질 때 진행 중인 판도 기록한다', async () => {
  const reports: RunReport[] = [];
  const m = new GameManager();
  const g = new Game('z', () => {}, async (r) => {
    reports.push(r);
    return null;
  }, 0);
  g.state.wave = 9;
  m.add(g);
  m.finishAll(1000);
  m.stop();
  await settle();
  assert.equal(reports.length, 1);
  assert.equal(reports[0]!.cleared, 9);
});

test('시즌: 지난 시즌 순위표는 저장소에서 읽고, 시즌 목록에는 지금 시즌이 늘 들어 있다', async () => {
  const store = new MemoryStore();
  const base = { map: 'main' as const, lives: 3, kills: 5, won: false, endedAt: 1, version: '0.1.1' };
  await store.save({ ...base, id: 'a', season: 0, name: '옛1', cleared: 5 });
  await store.save({ ...base, id: 'b', season: 0, name: '옛2', cleared: 9 });
  await store.save({ ...base, id: 'c', season: 0, name: '<x>', cleared: 9 });
  const lb = new Leaderboard(store, 1);
  await lb.init();
  assert.deepEqual(lb.top(), [], '시즌 1 은 비어 있다');
  assert.deepEqual(await lb.seasons(), [0, 1]);
  const past = await lb.pastTop(0);
  assert.deepEqual(past.map((e) => [e.rank, e.name]), [[1, '옛2'], [2, '옛1']], '모양이 틀린 기록은 빼고 순위대로');
  // 지난 시즌을 읽는 동안 지금 시즌 기록은 섞이지 않는다
  lb.record({ map: 'main', name: '새', won: false, cleared: 2, lives: 5, kills: 1, time: 10, simSeconds: 10, wallSeconds: 10, towers: [], deck: DECK_IX });
  assert.deepEqual(lb.top().map((e) => e.name), ['새']);
  assert.equal((await lb.pastTop(0)).length, 2);
});

test('시즌: 저장소가 시즌 목록을 못 읽으면 null (지금 시즌 순위표는 그대로 답한다)', async () => {
  const store = new MemoryStore();
  store.seasons = async () => {
    throw new Error('db down');
  };
  const lb = new Leaderboard(store, 1);
  assert.equal(await lb.seasons(), null);
});

test('1.2.1: 같은 점수(스프린트·가용성)면 클리어 시간이 짧은 쪽이 위, 시간이 없는 예전 기록은 그 뒤', () => {
  const e = (name: string, cleared: number, lives: number, time: number | undefined, kills = 10) => ({ name, cleared, lives, kills, won: false, endedAt: 1, ...(time !== undefined ? { time } : {}) });
  const rows = [e('느림', 12, 5, 900), e('옛기록', 12, 5, undefined, 999), e('빠름', 12, 5, 600), e('가용성↑', 12, 9, 2000), e('스프린트↑', 13, 1, 5000)].sort(compareRuns);
  assert.deepEqual(rows.map((r) => r.name), ['스프린트↑', '가용성↑', '빠름', '느림', '옛기록']);
  assert.equal(isValidEntry(e('a', 3, 1, -1)), false);
  assert.equal(isValidEntry(e('a', 3, 1, 1.5)), false);
});

test('1.2.1: 결과에 클리어 시간을 남긴다 (웨이브 중에 끝나면 그 웨이브는 빼고)', async () => {
  const reports: RunReport[] = [];
  const { g } = setup(async (r) => {
    reports.push(r);
    return null;
  });
  g.state.wave = 4;
  g.state.time = 321.4;
  g.handle({ t: 'wave' }); // 5 스프린트 시작 (그때 time 321.4)
  g.state.time = 400;
  g.handle({ t: 'retire' });
  g.tick(1e6);
  await settle();
  assert.equal(reports[0]!.cleared, 4);
  assert.equal(reports[0]!.time, 321);
});

test('2.0.0: 사람별 최고 기록 — 같은 닉네임은 가장 좋은 판 하나만, 모든 판 보기에는 다 나온다', async () => {
  const lb = new Leaderboard(new MemoryStore(), 2);
  const base = { map: 'main' as const, won: false, lives: 5, kills: 10, time: 100, simSeconds: 100, wallSeconds: 100, towers: [] as [number, number][], deck: DECK_IX };
  const r1 = lb.record({ ...base, name: '두아이', cleared: 12 });
  assert.deepEqual(r1, { rank: 1, best: 1 });
  const r2 = lb.record({ ...base, name: '두아이', cleared: 8 });
  assert.equal(r2?.best, null, '최고 기록이 아니면 사람별 순위는 그대로');
  assert.equal(r2?.rank, 2);
  lb.record({ ...base, name: '불닭', cleared: 10 });
  const r4 = lb.record({ ...base, name: '두아이', cleared: 15 });
  assert.deepEqual(r4, { rank: 1, best: 1 }, '새 최고 기록');
  assert.deepEqual(lb.top('best').map((e) => [e.rank, e.name, e.cleared]), [[1, '두아이', 15], [2, '불닭', 10]]);
  assert.deepEqual(lb.top('all').map((e) => e.cleared), [15, 12, 10, 8]);
  assert.deepEqual(lb.top(), lb.top('best'), '기본은 사람별');
});

test('2.0.0: 서버가 뜰 때 사람별 최고 기록을 저장소에서 읽는다 (모든 판 상위 50 밖의 사람도)', async () => {
  const store = new MemoryStore();
  const base = { map: 'main' as const, lives: 3, kills: 5, won: false, endedAt: 1, version: '2.0.0', season: 2 };
  for (let i = 0; i < 60; i++) await store.save({ ...base, id: `a${i}`, name: '많이함', cleared: 20 + (i % 5) });
  await store.save({ ...base, id: 'z', name: '한번', cleared: 10 });
  const lb = new Leaderboard(store, 2);
  await lb.init();
  assert.deepEqual(lb.top('best').map((e) => e.name), ['많이함', '한번']);
  assert.equal(lb.top('all').length, 50);
  assert.ok(!lb.top('all').some((e) => e.name === '한번'), '모든 판 상위 50 에는 없다');
  assert.deepEqual((await lb.pastTop(2, 'best')).map((e) => e.name), ['많이함', '한번']);
});

test('2.1.0 맵: 판은 고른 맵으로 시작하고, 첫 상태에만 맵을 보내며, 다시 시작하면 고른 맵(없으면 같은 맵)으로', async () => {
  const out: ServerMsg[] = [];
  const reports: RunReport[] = [];
  const g = new Game('맵', (m) => out.push(m), async (r) => (reports.push(r), { rank: 1, best: 1, prev: null }), 0, 'hotfix', undefined, seededRng(1));
  assert.equal(g.state.map, 'hotfix');
  g.tick(0);
  const snaps = (): Snapshot[] => out.filter((m): m is Snapshot => m.t === 'state');
  assert.equal(snaps()[0]!.map, 'hotfix');
  g.handle({ t: 'install' });
  g.tick(0);
  assert.equal(snaps().length, 2);
  assert.equal(snaps().at(-1)!.map, undefined, '같은 맵이면 다시 보내지 않는다');
  // 새 연결은 맵을 모른다: 다시 붙으면 맵을 보낸다
  g.detach(0);
  g.attach((m) => out.push(m), 0);
  assert.equal(snaps().at(-1)!.map, 'hotfix');
  // 맵 없이 다시 시작하면 같은 맵, 고르면 그 맵
  g.handle({ t: 'restart' });
  assert.equal(g.state.map, 'hotfix');
  g.handle({ t: 'restart', map: 'circular' });
  assert.equal(g.state.map, 'circular');
  g.tick(0);
  assert.equal(snaps().at(-1)!.map, 'circular');
  // 판이 끝나면 그 판의 맵으로 기록하고 결과에도 맵을 담는다
  g.state.wave = 3;
  g.handle({ t: 'retire' });
  g.tick(0);
  await settle();
  assert.equal(reports.at(-1)!.map, 'circular');
  const result = out.find((m) => m.t === 'result');
  assert.ok(result && result.t === 'result' && result.result.map === 'circular');
  assert.equal(new Game('기본', () => {}, async () => null, 0).state.map, 'main', '맵을 고르지 않으면 main');
  assert.deepEqual(new Game('기본', () => {}, async () => null, 0).state.deck, [...DEFAULT_DECK], 'package.json 을 고르지 않으면 DEFAULT_DECK');
});

test('2.1.0 맵: 순위표는 맵마다 따로다 (순위·사람별 최고·지난 시즌)', async () => {
  const store = new MemoryStore();
  const lb = new Leaderboard(store, 2);
  await lb.init();
  const base = { won: false, lives: 5, kills: 10, time: 100, simSeconds: 100, wallSeconds: 100, towers: [] as [number, number][], deck: DECK_IX };
  assert.equal(lb.record({ ...base, map: 'main', name: '메인', cleared: 10 })?.rank, 1);
  assert.equal(lb.record({ ...base, map: 'hotfix', name: '핫픽스', cleared: 5 })?.rank, 1, '다른 맵의 더 좋은 기록과 견주지 않는다');
  assert.deepEqual(lb.record({ ...base, map: 'hotfix', name: '메인', cleared: 7 }), { rank: 1, best: 1 }, '다른 맵의 내 최고 기록과 따로');
  assert.deepEqual(lb.top('all', 'main').map((e) => e.name), ['메인']);
  assert.deepEqual(lb.top('all', 'hotfix').map((e) => e.name), ['메인', '핫픽스']);
  assert.deepEqual(lb.top('best', 'circular'), []);
  assert.deepEqual(lb.top(), lb.top('best', 'main'), '기본은 main 맵');
  assert.equal(lb.record({ ...base, map: 'nope' as never, name: 'x', cleared: 3 }), null, '모르는 맵은 남기지 않는다');
  await lb.flush();
  // 지난 시즌(저장소)도 맵마다
  const next = new Leaderboard(store, 3);
  assert.deepEqual((await next.pastTop(2, 'all', 'hotfix')).map((e) => e.name), ['메인', '핫픽스']);
  assert.deepEqual((await next.pastTop(2, 'all', 'main')).map((e) => e.name), ['메인']);
  // 다시 떠도 맵별로 읽는다
  const again = new Leaderboard(store, 2);
  await again.init();
  assert.deepEqual(again.top('all', 'hotfix').map((e) => e.name), ['메인', '핫픽스']);
  assert.deepEqual(again.top('all', 'main').map((e) => e.name), ['메인']);
});

test('2.2.0: /dev/null 맵의 판과 새 타워(revert·force)가 순위표에 남고, 다시 떠도 그대로 읽힌다', async () => {
  const store = new MemoryStore();
  const lb = new Leaderboard(store, 2);
  await lb.init();
  const towers: [number, number][] = [[TOWER_IDS.indexOf('revert'), 3], [TOWER_IDS.indexOf('force'), 0]];
  assert.deepEqual(towers, [[8, 3], [9, 0]], '2.2.0 의 새 타워 번호는 그대로 (예전 기록의 타워 번호가 바뀌지 않는다)');
  const base = { won: false, lives: 5, kills: 10, time: 100, simSeconds: 100, wallSeconds: 100, deck: DECK_IX };
  assert.equal(lb.record({ ...base, map: 'devnull', name: '널', cleared: 9, towers })?.rank, 1);
  assert.deepEqual(lb.top('all', 'main'), [], '다른 맵 순위표에 섞이지 않는다');
  await lb.flush();
  const again = new Leaderboard(store, 2);
  await again.init();
  const [e] = again.top('all', 'devnull');
  assert.equal(e?.name, '널');
  assert.deepEqual(e?.towers, towers);
});

test('4.0.0 고리 맵: 버그가 한도를 넘어 지면 결과의 까닭은 oom, 기록은 진 판과 같게 남는다', async () => {
  const reports: RunReport[] = [];
  const { g, out, events } = setup(
    async (r) => {
      reports.push(r);
      return null;
    },
    { map: 'loop' },
  );
  const s = g.state;
  s.wave = 12;
  s.status = 'wave';
  s.queue = [{ at: 9999, kind: 'bug' }];
  for (let i = 0; i < 81; i++) s.enemies.push({ id: s.nextId++, kind: 'bug', hp: 1e9, maxHp: 1e9, dist: 1, slow: 1, burnDps: 0, burnLeft: 0, flash: 0, stunLeft: 0, stunImmune: 0, age: 0, knockImmune: 0, laps: 0 });
  g.tick(1e6);
  await settle();
  assert.equal(s.status, 'lost');
  assert.ok(events().some((e) => e.t === 'oom'));
  assert.equal(reports.length, 1);
  assert.equal(reports[0]!.map, 'loop');
  assert.equal(reports[0]!.cleared, 11);
  const res = out.find((m) => m.t === 'result');
  assert.ok(res && res.t === 'result' && res.result.reason === 'oom' && res.result.map === 'loop');
});
