/**
 * PostgreSQL 저장소 테스트. TEST_DATABASE_URL 이 있을 때만 돈다 (없으면 건너뛴다).
 * 테스트마다 새 스키마를 만들어 그 안에서만 쓴다 (search_path). 운영 DB 주소를 넣지 말 것.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { DECK_SIZE, DEFAULT_DECK, MAX_STAR, DECK_TOWER_IDS, TOWER_IDS, deckIndexOf } from '@code-freeze/shared';
import { createPostgresStore } from './store-postgres';
import { Leaderboard, isValidEntry, type RunRecord } from './leaderboard';

const BASE = process.env.TEST_DATABASE_URL;
const opts = { skip: BASE ? false : 'TEST_DATABASE_URL 이 없어 건너뜀' };

async function freshSchema(): Promise<string> {
  const name = `t_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
  const c = new pg.Client({ connectionString: BASE });
  await c.connect();
  await c.query(`CREATE SCHEMA ${name}`);
  await c.end();
  const u = new URL(BASE!);
  u.searchParams.set('options', `-c search_path=${name}`);
  return u.toString();
}

const rec = (over: Partial<RunRecord>): RunRecord => ({
  id: `id-${Math.random()}`,
  map: 'main',
  season: 0,
  version: '0.1.1',
  name: 'a',
  cleared: 3,
  lives: 5,
  kills: 10,
  won: false,
  endedAt: 1000,
  ...over,
});

test('저장하고 순위대로 읽는다 (타워 포함)', opts, async () => {
  const store = createPostgresStore(await freshSchema());
  await store.save(rec({ name: 'low', cleared: 2 }));
  await store.save(rec({ name: 'top', cleared: 10, won: true, lives: 7, towers: [[0, 2], [4, 1]] }));
  await store.save(rec({ name: 'mid', cleared: 5 }));
  const rows = await store.top(0, 50);
  assert.deepEqual(rows.map((r) => r.name), ['top', 'mid', 'low']);
  assert.deepEqual(rows[0]!.towers, [[0, 2], [4, 1]]);
  assert.equal(rows[1]!.towers, undefined);
  await store.close();
});

test('0.1.0 의 표(towers 열 없음)와 그 기록을 그대로 두고 열을 더한다', opts, async () => {
  const url = await freshSchema();
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  await c.query(`CREATE TABLE runs (id text PRIMARY KEY, season integer NOT NULL, app_version text NOT NULL, name text NOT NULL,
    cleared integer NOT NULL, lives integer NOT NULL, kills integer NOT NULL, won boolean NOT NULL, ended_at bigint NOT NULL)`);
  await c.query(`INSERT INTO runs VALUES ('old', 0, '0.1.0', '옛기록', 4, 3, 50, false, 500)`);
  await c.end();
  const store = createPostgresStore(url);
  await store.save(rec({ name: 'new', cleared: 6, towers: [[1, 0]] }));
  const rows = await store.top(0, 50);
  assert.deepEqual(rows.map((r) => [r.name, r.version]), [['new', '0.1.1'], ['옛기록', '0.1.0']]);
  await store.close();
});

test('저장소에 이상한 값이 들어 있어도 화면에 내보내지 않는다', opts, async () => {
  const url = await freshSchema();
  const store = createPostgresStore(url);
  await store.save(rec({ name: 'ok', cleared: 4 }));
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  await c.query(`INSERT INTO runs (id, season, app_version, name, cleared, lives, kills, won, ended_at, towers) VALUES
    ('x1', 0, '0.1.1', '<script>', 9, 9, 9, false, 1, null),
    ('x2', 0, '0.1.1', 'bad', 99, 9, 9, false, 1, null),
    ('x3', 0, '0.1.1', 'tw', 8, 9, 9, false, 1, '[[99, 0]]')`);
  await c.end();
  const lb = new Leaderboard(store, 0);
  await lb.init();
  const names = lb.top().map((e) => e.name);
  assert.ok(!names.includes('<script>') && !names.includes('bad'), names.join(','));
  // 타워 값만 틀린 기록은 타워 없이 남는다
  assert.equal(lb.top().find((e) => e.name === 'tw')?.towers, undefined);
  await lb.close();
});

test('시즌 목록을 읽는다', opts, async () => {
  const store = createPostgresStore(await freshSchema());
  await store.save(rec({ season: 0 }));
  await store.save(rec({ season: 1 }));
  await store.save(rec({ season: 1 }));
  assert.deepEqual(await store.seasons(), [0, 1]);
  await store.close();
});

test('1.2.1: 클리어 시간 열을 더하고(예전 기록은 그대로), 같은 점수면 짧은 시간이 위·시간 없는 기록은 뒤', opts, async () => {
  const url = await freshSchema();
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  await c.query(`CREATE TABLE runs (id text PRIMARY KEY, season integer NOT NULL, app_version text NOT NULL, name text NOT NULL,
    cleared integer NOT NULL, lives integer NOT NULL, kills integer NOT NULL, won boolean NOT NULL, ended_at bigint NOT NULL, towers jsonb)`);
  await c.query(`INSERT INTO runs VALUES ('old', 1, '1.2.0', '옛기록', 12, 5, 999, false, 1, null)`);
  await c.end();
  const store = createPostgresStore(url);
  await store.save(rec({ season: 1, name: '느림', cleared: 12, lives: 5, time: 900 }));
  await store.save(rec({ season: 1, name: '빠름', cleared: 12, lives: 5, time: 600 }));
  const rows = await store.top(1, 50);
  assert.deepEqual(rows.map((r) => [r.name, r.time]), [['빠름', 600], ['느림', 900], ['옛기록', undefined]]);
  await store.close();
});

test('2.0.0: 사람별 최고 기록 (DISTINCT ON) 이 compareRuns 와 같은 순서', opts, async () => {
  const store = createPostgresStore(await freshSchema());
  await store.save(rec({ season: 2, name: 'a', cleared: 10, lives: 5, time: 900 }));
  await store.save(rec({ season: 2, name: 'a', cleared: 10, lives: 5, time: 700 }));
  await store.save(rec({ season: 2, name: 'a', cleared: 9 }));
  await store.save(rec({ season: 2, name: 'b', cleared: 12 }));
  await store.save(rec({ season: 2, name: 'c', cleared: 10, lives: 5 }));
  const best = await store.top(2, 50, 'best');
  assert.deepEqual(best.map((r) => [r.name, r.cleared, r.time]), [['b', 12, undefined], ['a', 10, 700], ['c', 10, undefined]]);
  assert.equal((await store.top(2, 50)).length, 5);
  await store.close();
});

test('2.1.0: 맵 열을 더하고(예전 기록은 그대로 두고 main 맵으로 읽는다), 맵마다 따로 읽는다', opts, async () => {
  const url = await freshSchema();
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  // 2.0.0 의 표 (map 열 없음) 와 그 기록
  await c.query(`CREATE TABLE runs (id text PRIMARY KEY, season integer NOT NULL, app_version text NOT NULL, name text NOT NULL,
    cleared integer NOT NULL, lives integer NOT NULL, kills integer NOT NULL, won boolean NOT NULL, ended_at bigint NOT NULL, towers jsonb, play_seconds integer)`);
  await c.query(`INSERT INTO runs VALUES ('old', 2, '2.0.0', '옛기록', 20, 5, 999, false, 1, null, 900)`);
  await c.end();
  const store = createPostgresStore(url);
  await store.save(rec({ season: 2, name: '메인', cleared: 10, map: 'main' }));
  await store.save(rec({ season: 2, name: '핫픽스', cleared: 30, won: true, map: 'hotfix' }));
  await store.save(rec({ season: 2, name: '핫픽스', cleared: 12, map: 'hotfix' }));
  assert.deepEqual((await store.top(2, 50)).map((r) => [r.name, r.map]), [['옛기록', 'main'], ['메인', 'main']], '기본은 main, 맵 없는 예전 기록 포함');
  assert.deepEqual((await store.top(2, 50, 'all', 'main')).map((r) => r.name), ['옛기록', '메인']);
  assert.deepEqual((await store.top(2, 50, 'all', 'hotfix')).map((r) => [r.name, r.cleared, r.map]), [['핫픽스', 30, 'hotfix'], ['핫픽스', 12, 'hotfix']]);
  assert.deepEqual((await store.top(2, 50, 'best', 'hotfix')).map((r) => r.cleared), [30]);
  assert.deepEqual(await store.top(2, 50, 'all', 'circular'), []);
  // 예전 행은 고치지 않았다 (map 은 NULL 그대로)
  const c2 = new pg.Client({ connectionString: url });
  await c2.connect();
  const { rows } = await c2.query(`SELECT id, map FROM runs ORDER BY id`);
  await c2.end();
  assert.equal(rows.find((r) => r.id === 'old').map, null);
  assert.equal(rows.length, 4, '지운 기록이 없다');
  // 2.2.0: /dev/null 맵과 새 타워 번호(8 revert, 9 force)도 그대로 남고 읽힌다
  await store.save(rec({ season: 2, name: '널', cleared: 9, map: 'devnull', towers: [[8, 3], [9, 0]] }));
  assert.deepEqual((await store.top(2, 50, 'all', 'devnull')).map((r) => [r.name, r.map, r.towers]), [['널', 'devnull', [[8, 3], [9, 0]]]]);
  assert.deepEqual((await store.top(2, 50, 'all', 'main')).map((r) => r.name), ['옛기록', '메인'], '다른 맵 순위표에 섞이지 않는다');
  await store.close();
});

/** 가장 큰 번호 DECK_SIZE 개 (새 도구 coffee·bounty 가 들어 있다), 고른 순서는 거꾸로 */
const TOP_DECK = DECK_TOWER_IDS.map((_, i) => i).slice(-DECK_SIZE).reverse();

test('3.0.0: package.json(deck) 열을 저장하고 고른 순서 그대로 읽는다 (없는 기록은 없이)', opts, async () => {
  const store = createPostgresStore(await freshSchema());
  const towers: [number, number][] = [[TOWER_IDS.indexOf('coffee'), MAX_STAR - 1], [TOWER_IDS.indexOf('bounty'), 0]];
  await store.save(rec({ season: 3, version: '3.0.0', name: '덱', cleared: 7, deck: TOP_DECK, towers }));
  await store.save(rec({ season: 3, version: '3.0.0', name: '기본', cleared: 6, deck: deckIndexOf(DEFAULT_DECK) }));
  await store.save(rec({ season: 3, version: '3.0.0', name: '덱없음', cleared: 5 }));
  const rows = await store.top(3, 50);
  assert.deepEqual(rows.map((r) => [r.name, r.deck, r.towers]), [['덱', TOP_DECK, towers], ['기본', deckIndexOf(DEFAULT_DECK), undefined], ['덱없음', undefined, undefined]]);
  assert.deepEqual((await store.top(3, 50, 'best')).map((r) => r.deck), [TOP_DECK, deckIndexOf(DEFAULT_DECK), undefined]);
  // 순위표 응답에도 실린다
  const lb = new Leaderboard(store, 3);
  await lb.init();
  assert.deepEqual(lb.top('all').map((e) => [e.name, e.deck]), [['덱', TOP_DECK], ['기본', deckIndexOf(DEFAULT_DECK)], ['덱없음', undefined]]);
  await lb.close();
});

test('3.0.0: 2.3.0 의 표(deck 열 없음)와 시즌 2 기록을 그대로 두고 열을 더한다 (예전 기록은 그대로 읽히고 검사를 통과한다)', opts, async () => {
  const url = await freshSchema();
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  // 2.3.0 서버가 만든 표 그대로 (deck 열만 없다)
  await c.query(`CREATE TABLE runs (id text PRIMARY KEY, season integer NOT NULL, app_version text NOT NULL, name text NOT NULL,
    cleared integer NOT NULL, lives integer NOT NULL, kills integer NOT NULL, won boolean NOT NULL, ended_at bigint NOT NULL,
    towers jsonb, play_seconds integer, map text)`);
  await c.query(`CREATE INDEX runs_top ON runs (season, cleared DESC, lives DESC, kills DESC, ended_at ASC)`);
  // 시즌 2 의 타워: 종류 0~9, 단계 0~3
  const s2towers: [number, number][] = [];
  for (let k = 0; k < 10; k++) for (let l = 3; l >= 0; l--) s2towers.push([k, l]);
  const insert = `INSERT INTO runs VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`;
  await c.query(insert, ['s2a', 2, '2.3.0', '시즌이', 31, 4, 1200, true, 1700000000000, JSON.stringify(s2towers), 1500, 'main']);
  await c.query(insert, ['s2b', 2, '2.2.0', '널', 9, 2, 300, false, 1700000000001, JSON.stringify([[8, 3], [9, 0]]), 400, 'devnull']);
  await c.query(insert, ['s2c', 2, '2.0.0', '맵없음', 12, 5, 999, false, 1700000000002, null, 900, null]);
  await c.query(insert, ['s1', 1, '1.2.0', '옛기록', 12, 5, 999, false, 1, null, null, null]);
  const before = (await c.query('SELECT * FROM runs ORDER BY id')).rows;
  await c.end();

  const store = createPostgresStore(url);
  await store.save(rec({ season: 3, version: '3.0.0', name: '새', cleared: 4, deck: TOP_DECK, towers: [[TOWER_IDS.indexOf('coffee'), MAX_STAR - 1]] }));
  // 예전 기록은 그대로 읽힌다 (package.json 없이)
  const s2 = await store.top(2, 50);
  assert.deepEqual(s2.map((r) => [r.name, r.cleared, r.map, r.towers, r.time, r.deck, r.version]), [
    ['시즌이', 31, 'main', s2towers, 1500, undefined, '2.3.0'],
    ['맵없음', 12, 'main', undefined, 900, undefined, '2.0.0'],
  ]);
  assert.ok(s2.every(isValidEntry));
  const devnull = await store.top(2, 50, 'all', 'devnull');
  assert.deepEqual(devnull.map((r) => [r.name, r.towers, r.deck]), [['널', [[8, 3], [9, 0]], undefined]]);
  assert.ok(devnull.every(isValidEntry));
  assert.deepEqual((await store.top(1, 50)).map((r) => [r.name, r.map, r.deck]), [['옛기록', 'main', undefined]]);
  // 시즌 3 서버의 순위표로 읽어도: 지난 시즌 순위표에 그대로 나온다
  const lb = new Leaderboard(store, 3);
  await lb.init();
  assert.deepEqual((await lb.pastTop(2, 'all')).map((e) => [e.rank, e.name, e.towers, 'deck' in e]), [
    [1, '시즌이', s2towers, false],
    [2, '맵없음', undefined, false],
  ]);
  assert.deepEqual((await lb.pastTop(2, 'best', 'devnull')).map((e) => e.name), ['널']);
  assert.deepEqual(await lb.seasons(), [1, 2, 3]);
  assert.deepEqual(lb.top('all').map((e) => [e.name, e.deck]), [['새', TOP_DECK]]);

  // ALTER 는 열을 더하기만 한다: 예전 행의 값은 그대로, deck 은 NULL, 지운 행이 없다
  const c2 = new pg.Client({ connectionString: url });
  await c2.connect();
  const after = (await c2.query('SELECT * FROM runs ORDER BY id')).rows;
  const col = (await c2.query(`SELECT data_type FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'runs' AND column_name = 'deck'`)).rows;
  await c2.end();
  assert.deepEqual(col, [{ data_type: 'jsonb' }]);
  assert.equal(after.length, before.length + 1, '지운 기록이 없다');
  const old = after.filter((r) => r.season !== 3);
  assert.deepEqual(old.map(({ deck: _deck, ...rest }) => rest), before);
  assert.ok(old.every((r) => r.deck === null));
  // 서버가 다시 떠도 (표 만들기를 다시 돌려도) 그대로
  const store2 = createPostgresStore(url);
  assert.deepEqual((await store2.top(2, 50)).map((r) => r.name), ['시즌이', '맵없음']);
  assert.deepEqual((await store2.top(3, 50)).map((r) => r.deck), [TOP_DECK]);
  await store2.close();
  await lb.close();
});

test('3.0.0: 저장소의 deck 값이 틀리면 package.json 없이 내보낸다 (기록은 남는다)', opts, async () => {
  const url = await freshSchema();
  const store = createPostgresStore(url);
  await store.save(rec({ season: 3, name: 'ok', cleared: 9, deck: TOP_DECK }));
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  const bad = [[0, 0, 1, 2, 3], [1, 2, 3], [0, 1, 2, 3, 99], [-1, 1, 2, 3, 4], ['log', 'duck', 'test', 'ai', 'firewall'], 'main', { a: 1 }, 7];
  for (const [i, deck] of bad.entries())
    await c.query(`INSERT INTO runs (id, season, app_version, name, cleared, lives, kills, won, ended_at, deck) VALUES ($1, 3, '3.0.0', $2, $3, 1, 1, false, 1, $4)`, [
      `bad${i}`,
      `bad${i}`,
      8 - i,
      JSON.stringify(deck),
    ]);
  await c.end();
  const rows = await store.top(3, 50);
  assert.equal(rows.length, bad.length + 1);
  assert.deepEqual(rows[0]!.deck, TOP_DECK);
  assert.ok(rows.slice(1).every((r) => r.deck === undefined), JSON.stringify(rows.map((r) => r.deck)));
  const lb = new Leaderboard(store, 3);
  await lb.init();
  assert.equal(lb.top('all').length, bad.length + 1, '틀린 deck 값만 빼고 기록은 그대로');
  await lb.close();
});
