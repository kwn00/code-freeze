import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  COLS,
  DECK_SIZE,
  DEFAULT_DECK,
  MAX_STAR,
  ROWS,
  DECK_TOWER_IDS,
  TOWER_IDS,
  UPDATE,
  deckIndexOf,
  kitOf,
  mapGeo,
  newGame,
  snapshotOf,
  spotOrder,
  type Snapshot,
  type State,
  type TowerId,
} from '@code-freeze/shared';
import { View, checkEvent, checkKit, checkSnapshot, towerOfRow } from './view';

const deck5: TowerId[] = DECK_TOWER_IDS.slice(-DECK_SIZE) as TowerId[];

function game(deck: readonly TowerId[] = deck5): State {
  const s = newGame(undefined, deck);
  const cells = spotOrder(s.map);
  s.towers.push({ id: 7, kind: deck[0]!, col: cells[0]![0], row: cells[0]![1], level: 2, cd: 0, aim: 0 });
  s.towers.push({ id: 9, kind: deck[1]!, col: cells[1]![0], row: cells[1]![1], level: 0, cd: 0, aim: 0 });
  s.ups[0] = 2;
  s.bag = [deck[3]!, deck[1]!];
  s.installs = 4;
  return s;
}
const snap = (s: State, over: Partial<Snapshot> = {}): Snapshot => ({ ...snapshotOf(s, 1, false, []), ...over });

test('도구 한 줄 [id, 종류, 칸 x, 칸 y, ★-1]: 모양과 범위를 확인한다', () => {
  assert.deepEqual(towerOfRow([3, TOWER_IDS.indexOf('coffee'), 2, 4, MAX_STAR - 1]), { id: 3, kind: 'coffee', col: 2, row: 4, level: MAX_STAR - 1, cd: 0, aim: 0 });
  assert.equal(towerOfRow([3, 0, 2, 4, MAX_STAR])?.level, undefined, '★ 끝을 넘으면 버린다');
  for (const bad of [
    null,
    'x',
    [3, 0, 2, 4],
    [3, TOWER_IDS.length, 2, 4, 0],
    [3, -1, 2, 4, 0],
    [3, 0, COLS, 4, 0],
    [3, 0, 2, ROWS, 0],
    [3, 0, 2.5, 4, 0],
    [3, 0, 2, 4, -1],
    [3, 0, 2, 4, 1.5],
    [-1, 0, 2, 4, 0],
    ['3', 0, 2, 4, 0],
  ])
    assert.equal(towerOfRow(bad), null, JSON.stringify(bad));
});

test('package.json 상태(kit): 서버가 보낸 모양을 확인하고 도구 id 로 바꾼다', () => {
  const s = game();
  const k = kitOf(s);
  const v = checkKit(k)!;
  assert.deepEqual(v.deck, s.deck);
  assert.deepEqual(v.ups, s.ups);
  assert.deepEqual([...v.bag].sort(), [...s.bag].sort());
  assert.equal(v.installs, 4);
  const bads: unknown[] = [
    null,
    [],
    'kit',
    { ...k, deck: k.deck.slice(1) },
    { ...k, deck: [k.deck[0], ...k.deck.slice(0, -1)] }, // 겹침
    { ...k, deck: [...k.deck.slice(0, -1), DECK_TOWER_IDS.length] },
    { ...k, ups: k.ups.slice(1) },
    { ...k, ups: [UPDATE.costs.length + 1, 0, 0, 0, 0] },
    { ...k, ups: [-1, 0, 0, 0, 0] },
    { ...k, ups: [0.5, 0, 0, 0, 0] },
    { ...k, bag: [TOWER_IDS.indexOf(DEFAULT_DECK.find((d) => !deck5.includes(d))!)] }, // 덱에 없는 도구
    { ...k, bag: [k.deck[0], k.deck[0]] }, // 겹침
    { ...k, bag: [...k.deck, k.deck[0]] },
    { ...k, bag: 'x' },
    { ...k, installs: -1 },
    { ...k, installs: 1.5 },
    { ...k, installs: undefined },
    { ...k, audits: -1 },
    { ...k, audits: 0.5 },
    { ...k, audits: '1' },
  ];
  for (const b of bads) assert.equal(checkKit(b), null, JSON.stringify(b));
  // 도박 수 (4.0.0): 받으면 쓰고, 없으면(4.0.0 전 서버) 0
  assert.equal(checkKit({ ...k, audits: 3 })!.audits, 3);
  const { audits: _a, ...old } = k;
  assert.equal(checkKit(old)!.audits, 0);
  // 끝까지 강화한 것, 빈 주머니는 맞는 값
  assert.ok(checkKit({ ...k, ups: k.ups.map(() => UPDATE.costs.length), bag: [] }));
});

test('상태에 kit 이 빠지면 지난번 것을 그대로, 틀린 kit 은 버리고 지난번 것을', () => {
  const s = game();
  const v = new View();
  assert.equal(v.hasKit, false);
  assert.deepEqual(v.kit.deck, [...DEFAULT_DECK], '받기 전에는 기본 덱');
  v.push(snap(s), 0);
  assert.equal(v.hasKit, true);
  const st = v.state(0)!;
  assert.deepEqual(st.deck, s.deck);
  assert.deepEqual(st.ups, s.ups);
  assert.equal(st.installs, 4);
  assert.deepEqual(st.bag.sort(), [...s.bag].sort());
  v.push(snap(s, { kit: undefined, towers: undefined }), 10);
  assert.deepEqual(v.state(10)!.deck, s.deck, '빠지면 그대로');
  assert.equal(v.state(10)!.towers.length, 2, '도구도 빠지면 그대로');
  v.push(snap(s, { kit: { deck: [0, 0, 0, 0, 0], ups: [], bag: [], installs: 0, audits: 0 } }), 20);
  assert.deepEqual(v.state(20)!.deck, s.deck, '틀리면 지난번 것');
  // 바뀌면 새 값
  s.ups[1] = 1;
  s.installs = 5;
  v.push(snap(s), 30);
  assert.deepEqual(v.state(30)!.ups, s.ups);
  assert.equal(v.state(30)!.installs, 5);
  // 화면 상태를 고쳐도 받은 값은 그대로 (복사본)
  v.state(30)!.ups[0] = 99;
  assert.equal(v.state(30)!.ups[0], s.ups[0]);
});

test('도구: 틀린 줄과 같은 칸에 겹친 줄은 버린다', () => {
  const s = game();
  const rows = snap(s).towers!;
  const v = new View();
  v.push(snap(s, { towers: [...rows, [11, 0, rows[0]![2], rows[0]![3], 0], [12, 99, 0, 0, 0]] }), 0);
  const ts = v.state(0)!.towers;
  assert.equal(ts.length, 2);
  assert.deepEqual(
    ts.map((t) => [t.id, t.kind, t.level]),
    [
      [7, s.deck[0], 2],
      [9, s.deck[1], 0],
    ],
  );
});

test('새 일(install · merge · wave_clear 의 payout)은 칸 · 종류 · ★ 를 확인하고 쓴다', () => {
  const kind = DECK_TOWER_IDS[0]!;
  assert.deepEqual(checkEvent({ t: 'install', col: 1, row: 2, kind }), { t: 'install', col: 1, row: 2, kind });
  assert.equal(checkEvent({ t: 'install', col: COLS, row: 2, kind }), null);
  assert.equal(checkEvent({ t: 'install', col: 1, row: 2, kind: 'rm_rf' }), null);
  assert.equal(checkEvent({ t: 'install', col: '1', row: 2, kind }), null);
  const m = { t: 'merge', col: 1, row: 2, col2: 3, row2: 4, kind, level: 1 };
  assert.deepEqual(checkEvent(m), m);
  assert.deepEqual(checkEvent({ ...m, level: MAX_STAR - 1 }), { ...m, level: MAX_STAR - 1 });
  for (const bad of [{ ...m, level: 0 }, { ...m, level: MAX_STAR }, { ...m, col2: -1 }, { ...m, row2: ROWS }, { ...m, kind: 7 }]) assert.equal(checkEvent(bad), null, JSON.stringify(bad));
  assert.deepEqual(checkEvent({ t: 'wave_clear', wave: 3, bonus: 20, payout: 55 }), { t: 'wave_clear', wave: 3, bonus: 20, payout: 55 });
  assert.deepEqual(checkEvent({ t: 'wave_clear', wave: 3, bonus: 20 }), { t: 'wave_clear', wave: 3, bonus: 20, payout: 0 }, 'payout 이 없으면 0');
  for (const bad of [{ t: 'wave_clear', wave: 3, bonus: 20, payout: -5 }, { t: 'wave_clear', wave: 3, bonus: 20, payout: 'x' }, { t: 'wave_clear', wave: -1, bonus: 20 }])
    assert.equal(checkEvent(bad), null, JSON.stringify(bad));
  for (const bad of [null, 5, 'install', [], { col: 1 }]) assert.equal(checkEvent(bad), null);
  // 예전부터 있던 일은 그대로 지나간다
  assert.deepEqual(checkEvent({ t: 'kill', x: 1, y: 2, kind: 'bug' }), { t: 'kill', x: 1, y: 2, kind: 'bug' });
});

test('git merge --octopus 의 일 (4.0.0): 세 칸과 전설 종류를 확인한다', () => {
  const o = { t: 'octopus', col: 1, row: 2, col2: 3, row2: 4, col3: 5, row3: 6, kind: 'cicd' };
  assert.deepEqual(checkEvent(o), o);
  for (const bad of [{ ...o, kind: 'log' }, { ...o, kind: 'rm_rf' }, { ...o, col3: COLS }, { ...o, row2: -1 }, { ...o, col: '1' }, { t: 'octopus', col: 1, row: 2, kind: 'cicd' }])
    assert.equal(checkEvent(bad), null, JSON.stringify(bad));
});

test('상태의 틀린 일은 버리고 맞는 일만 쌓는다', () => {
  const s = game();
  const v = new View();
  v.push(snap(s, { events: [{ t: 'install', col: 1, row: 1, kind: DECK_TOWER_IDS[0]! }, { t: 'merge', col: 1, row: 1, col2: 2, row2: 2, kind: DECK_TOWER_IDS[0]!, level: 9 }] as Snapshot['events'] }), 0);
  assert.deepEqual(
    v.events.map((e) => e.t),
    ['install'],
  );
});

test('상태 모양 확인: 맞는 상태는 그대로, 틀리면 버린다', () => {
  const s = game();
  const ok = snap(s);
  assert.equal(checkSnapshot(ok), ok);
  assert.equal(checkSnapshot({ ...ok, money: -1 }), null);
  assert.equal(checkSnapshot({ ...ok, map: 'evil' as never }), null);
  assert.equal(checkSnapshot({ ...ok, towers: 'x' as never }), null);
  assert.ok(checkSnapshot({ ...ok, towers: undefined }), '도구가 빠진 상태는 맞다');
  assert.deepEqual(deckIndexOf(deck5).length, DECK_SIZE);
});

test('4.0.0 의 일(다시 일어나기 · 떼어 내기 · 새해 배포 성공)도 모양을 보고 받는다', () => {
  assert.deepEqual(checkEvent({ t: 'revive', x: 2.5, y: 3, id: 7, kind: 'zombie' }), { t: 'revive', x: 2.5, y: 3, id: 7, kind: 'zombie' });
  assert.equal(checkEvent({ t: 'revive', x: 2.5, y: 3, id: 7, kind: 'toString' }), null);
  assert.equal(checkEvent({ t: 'revive', x: 'a', y: 3, id: 7, kind: 'zombie' }), null);
  assert.deepEqual(checkEvent({ t: 'shed', x: 4, y: 5, kind: 'service' }), { t: 'shed', x: 4, y: 5, kind: 'service' });
  assert.equal(checkEvent({ t: 'shed', x: 1e9, y: 5, kind: 'service' }), null);
  assert.deepEqual(checkEvent({ t: 'deploy_done', wave: 40 }), { t: 'deploy_done', wave: 40 });
  assert.equal(checkEvent({ t: 'deploy_done', wave: -1 }), null);
});

test('4.0.0 도박(audit) 일: 칸 · 종류 · ★ · 붙었는지를 확인하고 쓴다', () => {
  const ok = { t: 'audit', col: 2, row: 3, kind: 'log', level: 2, ok: true };
  assert.deepEqual(checkEvent(ok), ok);
  assert.deepEqual(checkEvent({ ...ok, ok: false, level: 0 }), { ...ok, ok: false, level: 0 });
  for (const bad of [
    { ...ok, col: COLS },
    { ...ok, kind: 'toString' },
    { ...ok, level: MAX_STAR },
    { ...ok, level: -1 },
    { ...ok, ok: 1 },
    { ...ok, ok: undefined },
  ])
    assert.equal(checkEvent(bad), null, JSON.stringify(bad));
});

test('고리 맵 (4.0.0): OOM 일은 버그 수를 확인하고, 버그의 간 거리는 길 길이를 넘어도 받는다', () => {
  assert.deepEqual(checkEvent({ t: 'oom', count: 81 }), { t: 'oom', count: 81 });
  for (const bad of [{ t: 'oom' }, { t: 'oom', count: -1 }, { t: 'oom', count: '81' }, { t: 'oom', count: 1.5 }]) assert.equal(checkEvent(bad), null, JSON.stringify(bad));
  const len = mapGeo('loop').length;
  for (const map of ['loop', 'main'] as const) {
    const s = newGame(map);
    s.status = 'wave';
    s.enemies.push({ id: 1, kind: 'bug', hp: 20, maxHp: 20, dist: len * 5, slow: 1, burnDps: 0, burnLeft: 0, flash: 0, stunLeft: 0, stunImmune: 0, age: 0, knockImmune: 0 });
    const v = new View();
    v.push(snap(s), 0);
    const st = v.state(0);
    assert.equal(st?.enemies.length, map === 'loop' ? 1 : 0, `${map}: 길 끝을 한참 넘은 거리`);
  }
});
