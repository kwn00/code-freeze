import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NORMAL, play } from './bots';
import { DEFAULT_DECK, LEGEND_IDS, MAP_IDS, RECIPES, isDeck, recipeOf } from './content';
import { DAILY_GOAL, dailyOf, kstDay } from './daily';

const key = (d: ReturnType<typeof dailyOf>): string => `${d.map}/${[...d.deck].sort().join()}`;

test('오늘의 빌드: 늘 제대로 된 덱이고 그 전설의 재료를 다 가졌다. 20일에 맵 × 전설을 한 번씩, 60일 동안 겹치지 않는다', () => {
  for (const from of [0, 20_810, 20_813]) {
    const days = Array.from({ length: 60 }, (_, i) => dailyOf(from + i));
    for (const d of days) {
      assert.ok(isDeck(d.deck), JSON.stringify(d));
      assert.equal(recipeOf(d.deck), d.legend);
      assert.notEqual([...d.deck].sort().join(), [...DEFAULT_DECK].sort().join(), '기본 구성을 권하지는 않는다');
      for (const k of ['coffee', 'bounty'] as const) assert.equal(d.deck.includes(k), (RECIPES[d.legend] as readonly string[]).includes(k), '벌이 도구는 재료일 때만');
    }
    assert.equal(new Set(days.slice(0, 20).map((d) => `${d.map}/${d.legend}`)).size, MAP_IDS.length * LEGEND_IDS.length);
    assert.equal(new Set(days.map(key)).size, 60);
    for (let i = 1; i < 60; i++) assert.notEqual(days[i]!.map, days[i - 1]!.map, '이틀 이어 같은 맵이 아니다');
  }
  assert.deepEqual(dailyOf(7), dailyOf(7));
});

test('오늘의 빌드: 한국 시간 자정에 바뀐다', () => {
  const at = (s: string): number => kstDay(Date.parse(s));
  assert.equal(at('2026-12-23T14:59:59Z') + 1, at('2026-12-23T15:00:00Z'));
  assert.equal(at('2026-12-23T15:00:00Z'), at('2026-12-24T14:59:59Z'));
});

test(`오늘의 빌드: 보통 봇이 ${DAILY_GOAL} 스프린트를 넘길 만하다 (맵 × 전설마다 더하는 도구 셋 가운데 가장 나쁜 것도)`, () => {
  for (let day = 0; day < 60; day++) {
    const d = dailyOf(day);
    // 시드 셋 가운데 둘 이상 (앞의 둘이 넘겼으면 셋째는 돌리지 않는다)
    const xs: number[] = [];
    for (const seed of [7919, 15838, 23757]) if (xs.filter((x) => x >= DAILY_GOAL).length < 2) xs.push(play(d.map, d.deck, seed, NORMAL, { maxWave: DAILY_GOAL }).cleared);
    assert.ok(xs.filter((x) => x >= DAILY_GOAL).length >= 2, `${key(d)}: ${xs.join()}`);
  }
});
