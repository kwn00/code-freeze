import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_MAP, MAP_IDS, MAPS, type MapId } from '@code-freeze/shared';
import { rankText } from './result';

test('순위 줄은 어느 맵의 순위표인지 적는다', () => {
  for (const map of MAP_IDS) {
    const name = MAPS[map].name;
    assert.equal(rankText({ map, best: 3, rank: 5, cleared: 4 }), `🏆 내 최고 기록! ${name} 순위표 3등이에요.`);
    assert.equal(rankText({ map, best: null, rank: 5, cleared: 4 }), `${name} 모든 판 순위 5등 · 내 최고 기록은 그대로예요.`);
    assert.equal(rankText({ map, best: null, rank: null, cleared: 0 }), '스프린트를 하나 이상 막으면 순위표에 올라요.');
    assert.equal(rankText({ map, best: null, rank: null, cleared: 4 }), '');
  }
});

test('서버에서 온 값이 이상하면: 맵은 기본 맵, 숫자가 아닌 순위는 없는 것으로', () => {
  assert.ok(rankText({ map: '<b>' as MapId, best: 1, rank: null, cleared: 1 }).includes(MAPS[DEFAULT_MAP].name));
  assert.equal(rankText({ map: DEFAULT_MAP, best: '1' as unknown as number, rank: null, cleared: 3 }), '');
});
