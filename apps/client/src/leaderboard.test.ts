import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_MAP, MAP_IDS, MAPS } from '@code-freeze/shared';
import { boardKey, checkBoard, checkEntry, clock, emptyText, findMine, listLabel, mineRankOn, type MyPlace } from './leaderboard';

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
