/**
 * PostgreSQL 저장소 테스트. TEST_DATABASE_URL 이 있을 때만 돈다 (없으면 건너뛴다).
 * 테스트마다 새 스키마를 만들어 그 안에서만 쓴다 (search_path). 운영 DB 주소를 넣지 말 것.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createPostgresStore } from './store-postgres';
import { Leaderboard, type RunRecord } from './leaderboard';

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
