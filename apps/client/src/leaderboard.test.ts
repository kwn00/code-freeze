import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DECK_SIZE, DEFAULT_DECK, DEFAULT_MAP, MAP_IDS, MAPS, MAX_STAR, DECK_TOWER_IDS, TOWERS, deckIndexOf } from '@code-freeze/shared';
import { SHORT_RUN, boardKey, clearedLabel, checkBoard, checkEntry, clock, emptyText, findMine, isShortRun, legendText, listLabel, mineRankOn, shortToggleText, towerGroups, usesStars, visibleEntries, type MyPlace } from './leaderboard';

const ok = { rank: 1, name: '버그헌터', cleared: 10, lives: 5, kills: 300, won: true, endedAt: 1, towers: [[0, 2]], version: '0.1.1' };

test('서버에서 온 줄은 모양을 확인하고 쓴다', () => {
  assert.deepEqual(checkEntry(ok), ok);
  assert.equal(checkEntry({ ...ok, name: '<img src=x onerror=alert(1)>' }), null);
  assert.equal(checkEntry({ ...ok, cleared: 100000 }), null);
  assert.equal(checkEntry({ ...ok, rank: 0 }), null);
  assert.equal(checkEntry(null), null);
  // 타워·버전만 틀리면 그것만 빼고 쓴다
  const bad = checkEntry({ ...ok, towers: [[42, 0]], version: '<b>' })!;
  assert.equal(bad.towers, undefined);
  assert.equal(bad.version, undefined);
});

test('내 기록은 순위가 아니라 내용으로 찾는다 (그 사이 밀렸어도)', () => {
  const a = { ...ok, towers: undefined, version: undefined };
  const rows = [
    { ...a, rank: 1, name: '남', kills: 1 },
    { ...a, rank: 2 },
    { ...a, rank: 3, kills: 9 },
  ];
  assert.equal(findMine(rows, { map: DEFAULT_MAP, rank: 1, name: '버그헌터', cleared: 10, lives: 5, kills: 300 }), 2);
  assert.equal(findMine(rows, { map: DEFAULT_MAP, rank: 1, name: '없음', cleared: 10, lives: 5, kills: 300 }), -1);
});

test('야근 기록(30 스프린트 넘김)도 순위표에 나온다', () => {
  assert.ok(checkEntry({ ...ok, cleared: 47 }));
  assert.equal(checkEntry({ ...ok, cleared: 100000 }), null);
});

test('클리어 시간 표시와 확인', () => {
  assert.equal(clock(0), '0:00');
  assert.equal(clock(605), '10:05');
  assert.equal(clock(3725), '1:02:05');
  assert.equal(checkEntry({ ...ok, time: 600 })!.time, 600);
  assert.equal(checkEntry({ ...ok, time: -5 })!.time, undefined, '이상한 시간은 빼고 쓴다');
});

test('순위표는 시즌 · 맵 · 보기마다 따로 보관한다', () => {
  const keys = new Set<string>();
  for (const season of [1, 2]) for (const map of MAP_IDS) for (const view of ['best', 'all'] as const) keys.add(boardKey(season, map, view));
  assert.equal(keys.size, 2 * MAP_IDS.length * 2);
});

test('내 기록 강조는 지금 시즌의, 그 판을 한 맵의 순위표에서만', () => {
  const [a, b] = [MAP_IDS[0]!, MAP_IDS[1] ?? MAP_IDS[0]!];
  const mine: MyPlace = { map: a, rank: 1, name: '버그헌터', cleared: 10, lives: 5, kills: 300 };
  const entries = [{ ...ok, towers: undefined, version: undefined }];
  assert.equal(mineRankOn(mine, { season: 2, current: 2, map: a, entries }), 1);
  if (b !== a) assert.equal(mineRankOn(mine, { season: 2, current: 2, map: b, entries }), -1, '다른 맵의 순위표에서는 강조하지 않는다');
  assert.equal(mineRankOn(mine, { season: 1, current: 2, map: a, entries }), -1, '지난 시즌에서는 강조하지 않는다');
  assert.equal(mineRankOn(null, { season: 2, current: 2, map: a, entries }), -1);
});

test('빈 순위표 글과 목록 이름에 시즌과 맵이 들어간다', () => {
  for (const map of MAP_IDS) {
    const name = MAPS[map].name;
    assert.ok(emptyText({ season: 2, current: 2, map, loading: false }).startsWith(`시즌 2 · ${name}에는 아직 기록이 없어요.`));
    assert.equal(emptyText({ season: 1, current: 2, map, loading: false }), `시즌 1 · ${name}에는 기록이 없어요.`);
    assert.ok(emptyText({ season: 2, current: 2, map, loading: true }).includes('불러오는 중'));
    assert.ok(emptyText({ season: 2, current: 2, map, loading: true }, true).includes('다시 열어'), '기다리다 그만두었으면 할 일을');
    assert.equal(listLabel({ season: 2, current: 2, map }), `시즌 2 · ${name} 순위표`);
    assert.equal(listLabel({ season: 1, current: 2, map }), `시즌 1 · ${name} 순위표 (지난 시즌)`);
  }
});

test('순위표 응답의 맵이 빠졌거나 이상하면 요청한 맵으로 (기본 맵 자리에 섞여 보관되지 않게)', () => {
  const other = MAP_IDS.find((m) => m !== DEFAULT_MAP) ?? DEFAULT_MAP;
  const body = { season: 2, current: 2, seasons: [1, 2], view: 'best', persistent: true, entries: [ok, { ...ok, name: '<b>x</b>' }, null] };
  assert.equal(checkBoard({ ...body, map: 'evil' }, other).map, other);
  assert.equal(checkBoard({ ...body, map: '__proto__' }, other).map, other);
  assert.equal(checkBoard(body, other).map, other);
  assert.equal(checkBoard({ ...body, map: DEFAULT_MAP }, other).map, DEFAULT_MAP, '맞는 맵이면 서버가 알려 준 맵');
  assert.equal(checkBoard({ ...body, map: other }, other).entries.length, 1, '틀린 줄은 버린다');
  for (const bad of [null, 'x', 5, []]) {
    const d = checkBoard(bad, other);
    assert.equal(d.map, other);
    assert.deepEqual(d.entries, []);
  }
});

// ── 3.0.0: ★ 와 package.json. 시즌 2 기록은 예전처럼 ──
/** 시즌 2 기록 모양: 타워 [종류 0~9, 단계 0~3], package.json 없음 */
const season2 = { ...ok, towers: [[0, 3], [9, 0], [4, 1], [4, 1]], version: '2.3.0' };
const deck = deckIndexOf(DECK_TOWER_IDS.slice(-DECK_SIZE));
const season3 = { ...ok, towers: [[DECK_TOWER_IDS.length - 1, MAX_STAR - 1], [0, 0]], version: '3.0.0', deck };

test('시즌 2 기록(package.json 없음, 단계 0~3)은 그대로 읽고 Lv 로 보인다', () => {
  const e = checkEntry(season2)!;
  assert.deepEqual(e.towers, season2.towers);
  assert.equal(e.deck, undefined);
  assert.equal(usesStars(e.version, e.deck), false);
  const g = towerGroups(e.towers!, false);
  assert.deepEqual(
    g.map((x) => [x.kind, x.level, x.n, x.mark]),
    [
      [DECK_TOWER_IDS[0], 3, 1, '4'],
      [DECK_TOWER_IDS[9], 0, 1, '1'],
      [DECK_TOWER_IDS[4], 1, 2, '2'],
    ],
  );
  assert.equal(g[0]!.title, `${TOWERS[DECK_TOWER_IDS[0]!].name} Lv.4`);
  assert.equal(g[2]!.title, `${TOWERS[DECK_TOWER_IDS[4]!].name} Lv.2 ×2`);
  // 버전이 없는 아주 예전 기록도 Lv
  assert.equal(usesStars(undefined), false);
  assert.equal(usesStars('1.4.0'), false);
});

test('시즌 3 기록: ★ 로 보이고 package.json 을 읽는다 (새 도구 · ★ 끝까지)', () => {
  const e = checkEntry(season3)!;
  assert.deepEqual(e.deck, deck);
  assert.deepEqual(e.towers, season3.towers);
  assert.equal(usesStars(e.version, e.deck), true);
  assert.equal(usesStars('3.0.0'), true);
  assert.equal(usesStars('12.1.0'), true);
  assert.equal(usesStars('2.9.9', deck), true, 'package.json 은 시즌 3 기록에만 있다');
  const g = towerGroups(e.towers!, true);
  assert.equal(g[0]!.mark, `★${MAX_STAR}`);
  assert.equal(g[0]!.title, `${TOWERS[DECK_TOWER_IDS[DECK_TOWER_IDS.length - 1]!].name} ★${MAX_STAR}`);
  assert.equal(g[1]!.mark, '★1');
  // 받은 배열을 그대로 쓰지 않는다 (복사본)
  assert.notEqual(e.deck, season3.deck);
});

test('package.json 이 틀리면 그것만 빼고 쓴다', () => {
  for (const bad of [
    deck.slice(1),
    [...deck, 0].slice(0, DECK_SIZE + 1),
    [deck[0], ...deck.slice(0, -1)],
    [...deck.slice(0, -1), DECK_TOWER_IDS.length],
    [...deck.slice(0, -1), -1],
    [...deck.slice(0, -1), 1.5],
    DEFAULT_DECK,
    'deck',
    null,
  ]) {
    const e = checkEntry({ ...season3, deck: bad });
    assert.ok(e, JSON.stringify(bad));
    assert.equal(e.deck, undefined, JSON.stringify(bad));
  }
});

test('순위표 풀이는 목록에 보이는 것만 (★ · 지난 시즌 단계 · package.json)', () => {
  const none = legendText({ towers: false, stars: false, levels: false, deck: false });
  assert.ok(!none.includes('★') && !none.includes('📦'));
  assert.ok(legendText({ towers: true, stars: false, levels: true, deck: false }).includes('숫자는 단계'));
  const s3 = legendText({ towers: true, stars: true, levels: false, deck: true });
  assert.ok(s3.includes('★') && s3.includes('📦') && s3.includes('package.json'));
  assert.ok(legendText({ towers: true, stars: true, levels: true, deck: false }).includes('지난 시즌'));
});

test('모든 판: 스프린트 2 이하에서 끝난 짧은 판은 화면에서만 접는다 (사람별 최고 · 순위 번호 · 내 기록은 그대로)', () => {
  const a = { ...ok, won: false, towers: undefined, version: undefined };
  const rows = [
    { ...a, rank: 1, cleared: 30, won: true },
    { ...a, rank: 2, cleared: 19 },
    { ...a, rank: 3, cleared: SHORT_RUN + 1 },
    { ...a, rank: 4, cleared: SHORT_RUN },
    { ...a, rank: 5, cleared: 1 },
  ];
  assert.equal(isShortRun(rows[2]!), false);
  assert.equal(isShortRun(rows[3]!), true);
  assert.equal(isShortRun({ won: true, cleared: 1 }), false); // 프리즈 성공은 짧지 않다 (지난 시즌의 짧은 프리즈 포함)
  const all = visibleEntries(rows, 'all', false);
  assert.deepEqual(all.shown.map((e) => e.rank), [1, 2, 3]);
  assert.equal(all.hidden, 2);
  // 받은 목록은 건드리지 않는다
  assert.equal(rows.length, 5);
  // 펼치면 모두, 사람별 최고는 늘 모두
  assert.equal(visibleEntries(rows, 'all', true).shown.length, 5);
  assert.deepEqual(visibleEntries(rows, 'best', false), { shown: rows, hidden: 0 });
  // 방금 세운 내 기록은 짧아도 보인다
  assert.deepEqual(visibleEntries(rows, 'all', false, 5).shown.map((e) => e.rank), [1, 2, 3, 5]);
  assert.ok(shortToggleText(2, false).includes('2개'));
  assert.ok(shortToggleText(0, true).includes('접기'));
});

test('순위표의 막은 스프린트 글은 시즌을 따른다 (시즌 3: 30 뒤가 야근, 시즌 4: 31~40 이 4막)', () => {
  assert.equal(clearedLabel({ won: false, cleared: 12 }, 4), 'Sprint 12');
  assert.equal(clearedLabel({ won: true, cleared: 30 }, 3), '🎉 프리즈 성공');
  assert.equal(clearedLabel({ won: true, cleared: 37 }, 3), '🎉 프리즈 · 야근 7일');
  assert.equal(clearedLabel({ won: true, cleared: 37 }, 4), '🎉 프리즈 · 4막 7일');
  assert.equal(clearedLabel({ won: true, cleared: 40 }, 4), '🚀 새해 배포 성공');
  assert.equal(clearedLabel({ won: true, cleared: 47 }, 4), '🚀 새해 배포 · 야근 7일');
  assert.equal(clearedLabel({ won: true, cleared: 47 }, 3), '🎉 프리즈 · 야근 17일');
});
