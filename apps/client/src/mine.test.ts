import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LEADERBOARD_SEASON } from '@code-freeze/shared';
import { bestNote, checkMine, mergeBests, nextGoal, packMine, storedDaily, storedMine } from './mine';

const season = LEADERBOARD_SEASON;

test('내 최고: 서버의 답과 남겨 둔 값을 확인한다. 다른 시즌 · 다른 이름이면 쓰지 않고, 이상한 값은 그것만 뺀다', () => {
  assert.deepEqual(checkMine({ season, name: '가', best: { main: 39, loop: 40 }, loading: false }, '가'), { name: '가', best: { main: 39, loop: 40 } });
  assert.deepEqual(checkMine({ season, name: '가', best: { main: '39', loop: 0, hotfix: 1.5, devnull: 1e9, evil: 3, circular: 7 } }, '가'), { name: '가', best: { circular: 7 } });
  for (const bad of [null, 'x', [], {}, { season: season - 1, name: '가', best: { main: 3 } }, { season, name: '나', best: { main: 3 } }, { season, name: '가', best: null }]) assert.equal(checkMine(bad, '가'), null);
  assert.deepEqual(storedMine(packMine({ name: '가', best: { main: 5 } }), '가'), { name: '가', best: { main: 5 } });
  for (const raw of [null, '', '{', '[]', packMine({ name: '나', best: { main: 5 } })]) assert.deepEqual(storedMine(raw, '가'), { name: '가', best: {} });
  assert.deepEqual(mergeBests({ main: 5, loop: 9 }, { main: 7, hotfix: 1 }), { main: 7, loop: 9, hotfix: 1 });
});

test('다음 목표: 10 · 20 · 30 · 40, 그 뒤는 하나 더', () => {
  assert.deepEqual([0, 9, 10, 19, 20, 29, 30, 39, 40, 44].map(nextGoal), [10, 10, 20, 20, 30, 30, 40, 40, 41, 45]);
  assert.equal(bestNote({}, 'main'), '', '처음 온 사람');
  assert.equal(bestNote({ main: 39 }, 'main'), '최고 39 · 다음 목표 🚀 40');
  assert.equal(bestNote({ main: 20 }, 'main'), '최고 20 · 다음 목표 🎉 30');
  assert.equal(bestNote({ main: 39 }, 'loop'), '기록 없음 · 첫 목표 10');
});

test('오늘의 빌드 기록: 그날 것만, 모양이 틀리면 없는 것으로', () => {
  assert.equal(storedDaily('{"day":5,"best":12}', 5), 12);
  for (const raw of [null, '', '{', '{"day":4,"best":12}', '{"day":5,"best":"12"}', '{"day":5,"best":0}', '3']) assert.equal(storedDaily(raw, 5), 0, String(raw));
});
