import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boardTowersOf, deckIndexOf, deckOfIndex, isBoardTowers, kitOf, parseClientMsg, snapshotOf, towerRowsOf, type ClientMsg } from './protocol';
import { sanitizeName } from './names';
import { COLS, DECK_SIZE, DEFAULT_DECK, MAP_IDS, MAX_STAR, ROWS, TOWERS, DECK_TOWER_IDS, LEGEND_IDS, TOWER_IDS, isDeckIndex } from './content';
import { MAX_CLIENT_MSG_BYTES, PROTOCOL_VERSION } from './constants';
import { canMerge, install, merge, newGame } from './sim';
import { seededRng } from './rng';

const TOKEN = 'a'.repeat(40);
const parse = (o: unknown): ClientMsg | null => parseClientMsg(JSON.stringify(o));
/** 올바른 package.json (번호): 0 부터 DECK_SIZE 개 */
const DECK = Array.from({ length: DECK_SIZE }, (_, i) => i);
/** 가장 큰 번호 DECK_SIZE 개 (메시지가 가장 길어지는 package.json) */
const TOP_DECK = DECK_TOWER_IDS.map((_, i) => i).slice(-DECK_SIZE);
const hello = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({ t: 'hello', v: PROTOCOL_VERSION, token: TOKEN, name: 'a', ...extra });

test('올바른 의도만 받는다', () => {
  assert.deepEqual(parse({ t: 'install' }), { t: 'install' });
  assert.deepEqual(parse({ t: 'install', col: 0, row: 0 }), { t: 'install', col: 0, row: 0 });
  assert.deepEqual(parse({ t: 'merge', id: 1, other: 2 }), { t: 'merge', id: 1, other: 2 });
  assert.deepEqual(parse({ t: 'move', id: 3, col: 1, row: 2 }), { t: 'move', id: 3, col: 1, row: 2 });
  assert.deepEqual(parse({ t: 'update', kind: 'log' }), { t: 'update', kind: 'log' });
  assert.deepEqual(parse({ t: 'uninstall', id: 4 }), { t: 'uninstall', id: 4 });
  assert.deepEqual(parseClientMsg('{"t":"wave"}'), { t: 'wave' });
  assert.deepEqual(parseClientMsg('{"t":"retire"}'), { t: 'retire' });
  assert.deepEqual(parseClientMsg('{"t":"ping"}'), { t: 'ping' });
  assert.deepEqual(parseClientMsg('{"t":"pause","on":true}'), { t: 'pause', on: true });
  assert.deepEqual(parseClientMsg('{"t":"speed","s":3}'), { t: 'speed', s: 3 });
  assert.deepEqual(parseClientMsg('{"t":"speed","s":5}'), { t: 'speed', s: 5 });
  assert.deepEqual(parse({ t: 'hello', v: 1, token: TOKEN, name: '버그헌터' }), { t: 'hello', v: 1, token: TOKEN, name: '버그헌터' });
});

test('돈·체력·시간 같은 값을 보내는 통로는 없고, 모양이 틀린 것은 버린다', () => {
  const bad = [
    'not json',
    '[]',
    'null',
    '"install"',
    '{}',
    '{"t":"money","amount":9999}',
    '{"t":"lives","n":99}',
    '{"t":"step","n":1000}',
    '{"t":"draw","kind":"force"}',
    '{"t":"reroll"}',
    '{"t":"speed","s":10}',
    '{"t":"speed","s":4}',
    '{"t":"speed","s":6}',
    '{"t":"speed","s":0}',
    '{"t":"speed","s":"5"}',
    '{"t":"pause","on":"yes"}',
    '{"t":"pause"}',
    '{"t":"hello","v":1,"token":"short","name":"x"}',
    '{"t":"hello","v":-1,"token":"aaaaaaaaaaaaaaaaaaaaaaaa","name":"x"}',
    '{"t":"hello","v":1,"token":"a a a a a a a a a a a a","name":"x"}',
    `{"t":"hello","v":1,"token":"${TOKEN}","name":"x","resume":"../../etc"}`,
    `{"t":"hello","v":1,"token":"${TOKEN}","name":"x","resume":"${'A'.repeat(31)}"}`,
  ];
  for (const raw of bad) assert.equal(parseClientMsg(raw), null, raw);
});

test('3.0.0: 시즌 2 의 짓기·올리기·팔기(build·upgrade·sell)는 이제 받지 않는다', () => {
  for (const msg of [
    { t: 'build', kind: 'log', col: 0, row: 0 },
    { t: 'build', kind: 'force', col: 2, row: 3 },
    { t: 'upgrade', id: 1 },
    { t: 'sell', id: 1 },
  ])
    assert.equal(parse(msg), null, JSON.stringify(msg));
});

test('3.0.0 npm install: 칸은 둘 다 주거나 둘 다 빼고, 맵 안의 정수 칸이어야 한다', () => {
  assert.deepEqual(parse({ t: 'install' }), { t: 'install' }, '칸 없음 = 서버가 고르는 다음 자리');
  for (const [col, row] of [
    [0, 0],
    [COLS - 1, ROWS - 1],
    [COLS - 1, 0],
    [0, ROWS - 1],
  ])
    assert.deepEqual(parse({ t: 'install', col, row }), { t: 'install', col, row });
  // 한쪽만 준 것 (null 도 "준 것"이다)
  for (const half of [{ col: 0 }, { row: 0 }, { col: 0, row: null }, { col: null, row: 0 }, { col: null, row: null }])
    assert.equal(parse({ t: 'install', ...half }), null, JSON.stringify(half));
  // 맵 밖·정수가 아닌 칸
  for (const [col, row] of [
    [-1, 0],
    [0, -1],
    [COLS, 0],
    [0, ROWS],
    [1.5, 0],
    [0, 0.5],
    ['1', 0],
    [0, '1'],
    [true, 0],
    [[0], 0],
    [{}, 0],
    [2 ** 31, 0],
  ])
    assert.equal(parse({ t: 'install', col, row }), null, JSON.stringify([col, row]));
});

test('3.0.0 git merge: 서로 다른 두 도구 id (정수) 만 받는다', () => {
  assert.deepEqual(parse({ t: 'merge', id: 7, other: 3 }), { t: 'merge', id: 7, other: 3 });
  for (const m of [
    { id: 1, other: 1 },
    { id: 1.5, other: 2 },
    { id: 1, other: 2.5 },
    { id: '1', other: 2 },
    { id: 1, other: '2' },
    { id: 1 },
    { other: 2 },
    { id: 0, other: 1 },
    { id: -1, other: 1 },
    { id: 1, other: null },
    { id: [1], other: 2 },
    { id: 1, other: 2 ** 32 },
  ])
    assert.equal(parse({ t: 'merge', ...m }), null, JSON.stringify(m));
});

test('3.0.0 git mv: 도구 id 와 맵 안의 칸', () => {
  assert.deepEqual(parse({ t: 'move', id: 1, col: 0, row: 0 }), { t: 'move', id: 1, col: 0, row: 0 });
  assert.deepEqual(parse({ t: 'move', id: 1, col: COLS - 1, row: ROWS - 1 }), { t: 'move', id: 1, col: COLS - 1, row: ROWS - 1 });
  for (const m of [
    { col: 0, row: 0 },
    { id: 1 },
    { id: 1, col: 0 },
    { id: 1, row: 0 },
    { id: 0, col: 0, row: 0 },
    { id: 1.5, col: 0, row: 0 },
    { id: 1, col: COLS, row: 0 },
    { id: 1, col: 0, row: ROWS },
    { id: 1, col: -1, row: 0 },
    { id: 1, col: 0.5, row: 0 },
    { id: '1', col: 0, row: 0 },
  ])
    assert.equal(parse({ t: 'move', ...m }), null, JSON.stringify(m));
});

test('3.0.0 npm update: 아는 도구 이름만 받는다', () => {
  for (const kind of DECK_TOWER_IDS) assert.deepEqual(parse({ t: 'update', kind }), { t: 'update', kind });
  for (const kind of ['nuke', '', 'LOG', 'log ', '__proto__', 'constructor', 'toString', 0, DECK_TOWER_IDS.length - 1, null, true, ['log'], { id: 'log' }, ...LEGEND_IDS])
    assert.equal(parse({ t: 'update', kind }), null, JSON.stringify(kind));
  assert.equal(parse({ t: 'update' }), null);
});

test('3.0.0 npm uninstall: 도구 id (정수) 만 받는다', () => {
  assert.deepEqual(parse({ t: 'uninstall', id: 1 }), { t: 'uninstall', id: 1 });
  for (const id of [0, -1, 1.5, '1', null, [1], {}, 2 ** 32]) assert.equal(parse({ t: 'uninstall', id }), null, JSON.stringify(id));
  assert.equal(parse({ t: 'uninstall' }), null);
});

test('4.0.0 npm audit fix --force: 도구 id (정수) 만 받는다. 결과 · 확률 · 종류를 보내는 통로가 없다', () => {
  assert.deepEqual(parse({ t: 'audit', id: 1 }), { t: 'audit', id: 1 });
  for (const id of [0, -1, 1.5, '1', null, [1], {}, 2 ** 32]) assert.equal(parse({ t: 'audit', id }), null, JSON.stringify(id));
  assert.equal(parse({ t: 'audit' }), null);
  assert.deepEqual(parse({ t: 'audit', id: 3, ok: true, kind: 'force', level: 5, chance: 100, cost: 0, roll: 0 }), { t: 'audit', id: 3 });
});

test('4.0.0 git merge --octopus: 서로 다른 도구 id 셋 (정수) 만 받는다. 만들 전설 · ★ 을 보내는 통로가 없다', () => {
  assert.deepEqual(parse({ t: 'octopus', id: 1, a: 2, b: 3 }), { t: 'octopus', id: 1, a: 2, b: 3 });
  for (const bad of [0, -1, 1.5, '2', null, [2], {}, 2 ** 32]) {
    assert.equal(parse({ t: 'octopus', id: 1, a: bad, b: 3 }), null, JSON.stringify(bad));
    assert.equal(parse({ t: 'octopus', id: bad, a: 2, b: 3 }), null, JSON.stringify(bad));
    assert.equal(parse({ t: 'octopus', id: 1, a: 2, b: bad }), null, JSON.stringify(bad));
  }
  // 같은 도구를 두 번
  assert.equal(parse({ t: 'octopus', id: 1, a: 1, b: 3 }), null);
  assert.equal(parse({ t: 'octopus', id: 1, a: 2, b: 2 }), null);
  assert.equal(parse({ t: 'octopus', id: 1, a: 2 }), null);
  assert.deepEqual(parse({ t: 'octopus', id: 1, a: 2, b: 3, kind: 'cicd', level: 5, legend: 'k8s' }), { t: 'octopus', id: 1, a: 2, b: 3 });
});

test('3.0.0: 모르는 키는 버린다 (무엇이 나올지·★·값·돈을 클라이언트가 정하는 통로가 없다)', () => {
  assert.deepEqual(parse({ t: 'install', kind: 'force', level: MAX_STAR - 1, star: MAX_STAR, cost: 0 }), { t: 'install' });
  assert.deepEqual(parse({ t: 'install', col: 0, row: 0, kind: 'force', level: 5, money: 9999 }), { t: 'install', col: 0, row: 0 });
  assert.deepEqual(parseClientMsg('{"t":"install","__proto__":{"kind":"force"},"constructor":1}'), { t: 'install' });
  assert.deepEqual(parse({ t: 'merge', id: 1, other: 2, kind: 'force', level: 5, result: 'force', seed: 1 }), { t: 'merge', id: 1, other: 2 });
  assert.deepEqual(parse({ t: 'move', id: 1, col: 0, row: 0, cost: -100, wave: true }), { t: 'move', id: 1, col: 0, row: 0 });
  assert.deepEqual(parse({ t: 'update', kind: 'log', level: 5, cost: 0, all: true }), { t: 'update', kind: 'log' });
  assert.deepEqual(parse({ t: 'uninstall', id: 1, value: 9999, refund: 9999 }), { t: 'uninstall', id: 1 });
  assert.deepEqual(parse({ t: 'wave', n: 99, skip: true }), { t: 'wave' });
  assert.deepEqual(parse({ t: 'restart', deck: DECK, bag: [0], ups: DECK.map(() => 5), installs: -1, money: 9999 }), { t: 'restart', deck: DECK });
  assert.deepEqual(parse(hello({ deck: DECK, bag: [], ups: DECK.map(() => 5), installs: -1, seed: 1, rng: 'x', money: 9999 })), hello({ deck: DECK }));
});

test('3.0.0 package.json: 새 판(hello)·다시 시작(restart)에 서로 다른 도구 번호 DECK_SIZE 개만 받는다 (순서는 그대로)', () => {
  const good = [DECK, TOP_DECK, [...TOP_DECK].reverse(), deckIndexOf(DEFAULT_DECK)];
  for (const deck of good) {
    assert.ok(isDeckIndex(deck));
    assert.deepEqual(parse(hello({ deck })), hello({ deck }));
    assert.deepEqual(parse({ t: 'restart', deck }), { t: 'restart', deck });
    assert.deepEqual(parse({ t: 'restart', map: 'hotfix', deck }), { t: 'restart', map: 'hotfix', deck });
    assert.deepEqual(parse(hello({ map: 'devnull', deck })), hello({ map: 'devnull', deck }));
  }
  assert.deepEqual(parse({ t: 'restart' }), { t: 'restart' }, '고르지 않으면 하던 판의 것');
  assert.deepEqual(parse(hello()), hello(), '고르지 않으면 DEFAULT_DECK (서버가 정한다)');
  const rest = DECK.slice(1);
  const bad: unknown[] = [
    [],
    DECK.slice(0, -1), // 하나 모자람
    [...DECK, DECK_SIZE], // 하나 넘침 (서로 다른 번호여도)
    [DECK[0], ...DECK.slice(0, -1)], // 겹침
    DECK.map(() => 0),
    [-1, ...rest],
    [DECK_TOWER_IDS.length, ...rest],
    [999, ...rest],
    [0.5, ...rest],
    [1.5, ...rest],
    DECK.map(String), // '0', '1', ...
    deckOfIndex(DECK), // 이름 ('log', ...)
    [null, ...rest],
    [[0], ...rest],
    [true, ...rest],
    DECK.join(','),
    0,
    null,
    true,
    {},
    Object.fromEntries([...DECK.map((v, i) => [String(i), v]), ['length', DECK_SIZE]]),
  ];
  for (const deck of bad) {
    assert.equal(parse(hello({ deck })), null, `hello ${JSON.stringify(deck)}`);
    assert.equal(parse({ t: 'restart', deck }), null, `restart ${JSON.stringify(deck)}`);
    assert.equal(parse({ t: 'restart', map: 'main', deck }), null, `restart+map ${JSON.stringify(deck)}`);
  }
});

test('이름은 정리해서 쓴다 (보이지 않는 글자·태그·너무 긴 이름)', () => {
  assert.equal(sanitizeName('<script>alert(1)</script>'), 'scriptalert1');
  assert.equal(sanitizeName('ㅤㅤ'), 'anonymous');
  assert.equal(sanitizeName('   '), 'anonymous');
  assert.equal(sanitizeName('가'.repeat(30)), '가'.repeat(12));
  assert.equal(sanitizeName(123), 'anonymous');
  assert.equal(sanitizeName('a​b'), 'ab');
});

test('익명 이름은 닉네임 규칙을 통과하고 12자 안이다', async () => {
  const { anonName, isCleanName } = await import('./names');
  for (const n of [0, 7, 1234, 9999]) {
    assert.ok(isCleanName(anonName(n)), anonName(n));
    assert.ok(Array.from(anonName(n)).length <= 12);
  }
  assert.equal(anonName(7), '익명 개발자 0007');
});

test('2.1.0 맵: 새 판(hello)·다시 시작(restart)에 맵 이름만 받는다 (모르는 맵은 버린다)', () => {
  for (const map of MAP_IDS) {
    assert.deepEqual(parse({ t: 'hello', v: 4, token: TOKEN, name: 'a', map }), { t: 'hello', v: 4, token: TOKEN, name: 'a', map });
    assert.deepEqual(parse({ t: 'restart', map }), { t: 'restart', map });
  }
  assert.deepEqual(parseClientMsg('{"t":"restart"}'), { t: 'restart' });
  for (const map of ['nope', '', 'MAIN', '__proto__', 'constructor', 1, null, ['main'], { id: 'main' }]) {
    assert.equal(parse({ t: 'hello', v: 4, token: TOKEN, name: 'a', map }), null, JSON.stringify(map));
    assert.equal(parse({ t: 'restart', map }), null, JSON.stringify(map));
  }
});

test('3.0.0: 가장 긴 hello (서버 토큰·12자 이름에 이어 하기 키, 또는 가장 긴 맵 이름과 가장 긴 package.json)도 메시지 크기 한도 안이다', () => {
  // 서버 토큰: uuid.만료시각(13자리).서명(base64url 43자) — security.ts issueSession 의 모양 (security.test.ts 가 확인한다)
  const token = `${'0'.repeat(8)}-${'0'.repeat(4)}-${'0'.repeat(4)}-${'0'.repeat(4)}-${'0'.repeat(12)}.${'9'.repeat(13)}.${'A'.repeat(43)}`;
  const longest = [...MAP_IDS].sort((a, b) => b.length - a.length)[0]!;
  // package.json 은 가장 큰 번호 DECK_SIZE 개가 가장 길다 (두 자리 번호)
  // 이름은 한글 12자(3바이트), 4바이트 글자 12자 (화면은 sanitizeName 한 이름을 보낸다)
  for (const name of ['가'.repeat(12), '𠀀'.repeat(12)]) {
    assert.equal(sanitizeName(name), name);
    // 화면은 이어 하기(resume)일 때 맵·package.json 을 보내지 않는다 (이어 하는 판의 것 그대로라 쓰지 않는다).
    // 셋을 함께 보내면 4바이트 글자 이름에서 한도를 넘는다: 화면은 resume 이 있으면 map·deck 을 빼야 한다
    for (const msg of [
      { t: 'hello', v: PROTOCOL_VERSION, token, name, resume: 'A'.repeat(32) },
      { t: 'hello', v: PROTOCOL_VERSION, token, name, map: longest, deck: TOP_DECK },
    ]) {
      const raw = JSON.stringify(msg);
      assert.ok(parseClientMsg(raw), raw);
      assert.ok(Buffer.byteLength(raw) <= MAX_CLIENT_MSG_BYTES - 24, `${Buffer.byteLength(raw)} 바이트: ${raw}`);
    }
  }
});

test('3.0.0 상태: 도구 한 줄은 [id, 종류, x, y, ★-1] 다섯 칸, kit 에 package.json·강화·남은 주머니(작은 번호부터)·설치 횟수', () => {
  const deck = deckOfIndex(TOP_DECK);
  const s = newGame('main', deck);
  s.money = 1e6;
  const rng = seededRng(7);
  let snap = snapshotOf(s, 1, false, []);
  assert.deepEqual(snap.towers, []);
  assert.deepEqual(snap.kit, { deck: TOP_DECK, ups: DECK.map(() => 0), bag: [], installs: 0, audits: 0 });
  const a = install(s, rng)!;
  snap = snapshotOf(s, 1, false, []);
  assert.deepEqual(snap.towers, [[a.id, TOWER_IDS.indexOf(a.kind), a.col, a.row, 0]]);
  assert.ok(snap.towers!.every((r) => r.length === 5));
  const kit = snap.kit!;
  assert.deepEqual(kit.deck, TOP_DECK);
  assert.equal(kit.installs, 1);
  assert.equal(kit.bag.length, DECK_SIZE - 1);
  assert.ok(!kit.bag.includes(TOWER_IDS.indexOf(a.kind)), '깐 도구는 주머니에 없다');
  assert.deepEqual(kit.bag, [...kit.bag].sort((x, y) => x - y), '작은 번호부터');
  assert.deepEqual(kit.bag, deckIndexOf(s.bag).sort((x, y) => x - y));
  // 주머니 순서와 상관없이 늘 작은 번호부터 보내고, 판의 주머니는 건드리지 않는다
  s.bag = [...s.deck].reverse();
  const order = [...s.bag];
  assert.deepEqual(kitOf(s).bag, [...TOP_DECK].sort((x, y) => x - y));
  assert.deepEqual(s.bag, order);
  // 한 바퀴를 다 깔면 주머니가 비고, 다음 설치 때 다시 채운다
  s.bag = s.deck.filter((k) => k !== a.kind);
  for (let i = 1; i < DECK_SIZE; i++) install(s, rng);
  assert.deepEqual(kitOf(s).bag, []);
  assert.equal(new Set(s.towers.map((t) => t.kind)).size, DECK_SIZE, '한 바퀴에 모든 도구가 한 번씩');
  const b = install(s, rng)!;
  assert.equal(kitOf(s).bag.length, DECK_SIZE - 1);
  assert.equal(kitOf(s).installs, DECK_SIZE + 1);
  assert.equal(kitOf(s).audits, 0);
  s.audits = 4;
  assert.equal(kitOf(s).audits, 4, '도박 수 (4.0.0): 화면이 다음 도박 값을 셀 수 있게');
  s.audits = 0;
  // 합친 도구는 ★-1 이 1
  const pair = s.towers.find((t) => t !== b && canMerge(t, b))!;
  const m = merge(s, rng, pair.id, b.id)!;
  const rows = towerRowsOf(s);
  assert.equal(rows.length, DECK_SIZE);
  assert.deepEqual(rows.find((r) => r[0] === m.id), [m.id, TOWER_IDS.indexOf(m.kind), pair.col, pair.row, 1]);
  // 강화 단계
  s.ups[2] = 3;
  assert.deepEqual(kitOf(s).ups, DECK.map((_, i) => (i === 2 ? 3 : 0)));
  // 보낸 값을 고쳐도 판은 바뀌지 않는다 (복사본)
  const k2 = kitOf(s);
  k2.ups[0] = 99;
  k2.deck[0] = 0;
  assert.equal(s.ups[0], 0);
  assert.equal(s.deck[0], deck[0]);
});

test('3.0.0: 도구 번호는 바뀌지 않는다 (순위표의 예전 기록이 이 번호로 남아 있다). 새 도구는 뒤에 붙었다', () => {
  assert.deepEqual(TOWER_IDS.slice(0, 10), ['log', 'duck', 'test', 'ai', 'firewall', 'regex', 'freeze', 'lb', 'revert', 'force']);
  assert.equal(TOWER_IDS.indexOf('coffee'), 10);
  assert.equal(TOWER_IDS.indexOf('bounty'), 11);
  assert.deepEqual(TOWER_IDS.slice(12), [...LEGEND_IDS], '4.0.0 전설 도구는 그 뒤에');
  assert.deepEqual(TOWER_IDS.slice(0, 12), [...DECK_TOWER_IDS]);
  for (const id of DECK_TOWER_IDS) assert.equal(TOWERS[id].levels.length, MAX_STAR, `${id} 는 ★1~★${MAX_STAR}`);
  for (const id of LEGEND_IDS) assert.equal(TOWERS[id].levels.length, 1, `${id} 는 한 단계뿐`);
  assert.deepEqual(deckOfIndex(deckIndexOf(DEFAULT_DECK)), [...DEFAULT_DECK]);
  assert.deepEqual(deckIndexOf(deckOfIndex(TOP_DECK)), TOP_DECK);
});

test('순위표의 타워 목록: 시즌 2 의 기록(종류 0~9, 단계 0~3)도, 시즌 3 의 ★6·새 도구도 통과하고, 모르는 값은 막는다', () => {
  const season2: [number, number][] = [];
  for (let k = 0; k < 10; k++) for (let l = 0; l < 4; l++) season2.push([k, l]);
  assert.ok(isBoardTowers(season2));
  assert.ok(isBoardTowers([]));
  const season3 = DECK_TOWER_IDS.flatMap((_, k) => Array.from({ length: MAX_STAR }, (_, l): [number, number] => [k, l]));
  assert.ok(isBoardTowers(season3));
  const season4 = LEGEND_IDS.map((id): [number, number] => [TOWER_IDS.indexOf(id), 0]);
  assert.ok(isBoardTowers([...season3, ...season4]), '4.0.0 전설 도구 (한 단계)');
  for (const bad of [[[0, MAX_STAR]], [[TOWER_IDS.length, 0]], [[TOWER_IDS.indexOf('cicd'), 1]], [[-1, 0]], [[0, -1]], [[0, 0.5]], [[0]], [[0, 0, 0]], [['log', 0]], 'x', null, {}, Array(COLS * ROWS + 1).fill([0, 0])])
    assert.equal(isBoardTowers(bad), false, JSON.stringify(bad)?.slice(0, 40));
  // 판에서 만든 목록: 종류 순, 단계 높은 것부터
  const s = newGame('main', deckOfIndex(TOP_DECK));
  s.money = 1e6;
  const rng = seededRng(3);
  for (let i = 0; i < DECK_SIZE * 2; i++) install(s, rng);
  s.towers[0]!.level = MAX_STAR - 1;
  const list = boardTowersOf(s);
  assert.ok(isBoardTowers(list));
  assert.deepEqual(list, [...list].sort((a, b) => a[0] - b[0] || b[1] - a[1]));
});

test('parseClientMsg: 아무렇게나 만든 메시지에도 던지지 않고, 받은 것에는 그 종류의 키만 남는다 (다시 읽어도 같다)', () => {
  const ALLOWED: Record<string, readonly string[]> = {
    hello: ['t', 'v', 'token', 'name', 'resume', 'map', 'deck'],
    install: ['t', 'col', 'row'],
    merge: ['t', 'id', 'other'],
    move: ['t', 'id', 'col', 'row'],
    update: ['t', 'kind'],
    uninstall: ['t', 'id'],
    audit: ['t', 'id'],
    octopus: ['t', 'id', 'a', 'b'],
    wave: ['t'],
    speed: ['t', 's'],
    pause: ['t', 'on'],
    restart: ['t', 'map', 'deck'],
    retire: ['t'],
    ping: ['t'],
  };
  const types = [...Object.keys(ALLOWED), 'build', 'upgrade', 'sell', 'x', 1, null];
  const keys = ['v', 'token', 'name', 'resume', 'map', 'deck', 'col', 'row', 'id', 'other', 'a', 'b', 'kind', 's', 'on', 'level', 'cost', 'money', 'bag', '__proto__'];
  const values: unknown[] = [0, 1, 2, 3, -1, 1.5, 2 ** 31, 2 ** 32, COLS - 1, ROWS - 1, '', 'log', 'coffee', 'main', 'devnull', '__proto__', null, true, false, [], [0], DECK, TOP_DECK, [...DECK, 0], {}, TOKEN, 'A'.repeat(32), '가'.repeat(20)];
  const rnd = seededRng(2026);
  let accepted = 0;
  for (let i = 0; i < 5000; i++) {
    const o: Record<string, unknown> = { t: types[rnd(types.length)] };
    const n = rnd(5);
    for (let j = 0; j < n; j++) o[keys[rnd(keys.length)]!] = values[rnd(values.length)];
    const raw = JSON.stringify(o);
    let msg: ClientMsg | null;
    try {
      msg = parseClientMsg(raw);
    } catch (err) {
      assert.fail(`${raw}: ${String(err)}`);
    }
    if (!msg) continue;
    accepted++;
    for (const k of Object.keys(msg)) assert.ok(ALLOWED[msg.t]!.includes(k), `${raw} → ${k}`);
    if (msg.t === 'install') assert.equal('col' in msg, 'row' in msg, raw);
    if ((msg.t === 'hello' || msg.t === 'restart') && msg.deck) assert.ok(isDeckIndex(msg.deck), raw);
    assert.deepEqual(parseClientMsg(JSON.stringify(msg)), msg, raw);
  }
  assert.ok(accepted > 100, `받은 것 ${accepted}`);
});
