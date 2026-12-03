/**
 * 밸런스 (3.0.0 시즌 3, 랜덤 타워 디펜스): 실력이 다른 봇으로 난이도 곡선을 확인한다.
 * 뽑기와 합치기가 무작위라서 시드 여러 개로 돌리고 분포(중앙값·하위 10%)를 본다. 시드가 고정이라 결과는 늘 같다.
 * - 잘하는 봇(bots.ts EXPERT): 대체로 30 스프린트를 막고 야근에 들어간다. 일찍(20 전) 지는 판은 드물다
 * - 보통 봇(NORMAL, 합치기만 하고 자리는 그대로): 잘하는 봇보다 확실히 못 가지만 대체로 20 스프린트는 넘긴다
 * - 대충 하는 봇(CASUAL, 뽑기만): 합치지 않으면 15 스프린트 전에 진다 (합치기가 이 시즌의 핵심)
 * - 돈: 잘하는 봇도 30 스프린트까지 npm update 를 모두 올리지는 못한다 (고르는 재미가 남게)
 * 맵마다 따로 확인한다. 기본 package.json 으로 돌린다 (덱마다의 차이는 deck-balance.test.ts)
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_DECK, MAP_IDS, UPDATE, WIN_WAVE, type MapId } from './content';
import { CASUAL, EXPERT, NORMAL, SEEDS, median, play, quantile, type Policy, type RunOut } from './bots';

const N = 8;
const cache = new Map<string, RunOut[]>();
function runs(map: MapId, p: Policy): RunOut[] {
  const k = `${map}/${p.name}`;
  let r = cache.get(k);
  if (!r) cache.set(k, (r = SEEDS(N).map((seed) => play(map, DEFAULT_DECK, seed, p))));
  return r;
}
const cleared = (rs: RunOut[]): number[] => rs.map((r) => r.cleared);
const show = (xs: number[]): string => `[${xs.join(', ')}] 중앙값 ${median(xs)}`;

for (const map of MAP_IDS) {
  test(`${map}: 잘하는 봇은 대체로 30 스프린트를 막고, 일찍 지는 판은 드물다`, () => {
    const xs = cleared(runs(map, EXPERT));
    assert.ok(median(xs) >= WIN_WAVE, `잘하는 봇 ${show(xs)}`);
    assert.ok(median(xs) <= WIN_WAVE + 18, `야근이 너무 길다: ${show(xs)}`);
    assert.ok(xs.filter((x) => x < 20).length <= 2, `20 전에 진 판이 많다: ${show(xs)}`);
  });

  test(`${map}: 보통 봇은 잘하는 봇보다 못 가지만 대체로 20 스프린트는 넘긴다`, () => {
    const expert = cleared(runs(map, EXPERT));
    const normal = cleared(runs(map, NORMAL));
    const detail = `잘하는 봇 ${show(expert)}, 보통 봇 ${show(normal)}`;
    assert.ok(median(normal) >= 20, detail);
    assert.ok(median(normal) <= median(expert), detail);
  });

  test(`${map}: 합치지 않고 뽑기만 하면 15 스프린트 전에 진다`, () => {
    const xs = cleared(runs(map, CASUAL));
    assert.ok(Math.max(...xs) < 15 && Math.min(...xs) >= 3, `대충 하는 봇 ${show(xs)}`);
  });

  test(`${map}: 돈: 잘하는 봇도 30 스프린트까지 npm update 를 모두 올리지는 못한다`, () => {
    const ups = runs(map, EXPERT)
      .filter((r) => r.upsAt30 >= 0)
      .map((r) => r.upsAt30);
    const all = DEFAULT_DECK.length * UPDATE.costs.length;
    assert.ok(ups.length > 0, '30 스프린트까지 간 판이 없다');
    assert.ok(Math.max(...ups) <= all * 0.75, `30 스프린트의 강화 단계 합계 [${ups.join(', ')}] / ${all}`);
  });
}

test('네 맵을 합쳐: 잘하는 봇과 보통 봇의 차이가 분명하다', (t) => {
  const expert = MAP_IDS.flatMap((m) => cleared(runs(m, EXPERT)));
  const normal = MAP_IDS.flatMap((m) => cleared(runs(m, NORMAL)));
  const detail = `잘하는 봇 하위 10% ${quantile(expert, 0.1)} 중앙값 ${median(expert)}, 보통 봇 하위 10% ${quantile(normal, 0.1)} 중앙값 ${median(normal)}`;
  t.diagnostic(detail);
  assert.ok(median(expert) >= WIN_WAVE + 3, detail);
  assert.ok(median(expert) - median(normal) >= 3, detail);
  assert.ok(quantile(expert, 0.1) >= 20, detail);
});
