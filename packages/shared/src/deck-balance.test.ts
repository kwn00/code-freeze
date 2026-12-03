/**
 * 덱 밸런스 (3.0.0): package.json 에 어떤 도구를 넣어도 쓸모가 있어야 한다.
 * 다섯 번째 칸 비교: 네 가지를 고정하고 마지막 한 칸만 바꿔서, 잘하는 봇이 네 맵 × 시드 4개로 막은 스프린트의 중앙값을 견준다.
 * - 고정 1: log·테스트·AI·방화벽 + (러버덕·정규식·프리즈·LB·revert·force·커피·바운티)
 * - 고정 2: 러버덕·정규식·LB·revert + (log·테스트·AI·방화벽)
 * 기준: 모든 덱이 30 스프린트 이상, 가장 좋은 것과 가장 나쁜 것의 차이가 12 이하, 어느 것도 48 을 넘지 않는다.
 * (수치를 맞출 때는 무작위 덱 120 개에서 도구마다 넣었을 때와 뺐을 때를 견주어 고르게 했다. 그 시험은 오래 걸려서 여기에는 두지 않는다)
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAP_IDS, WIN_WAVE, type TowerId } from './content';
import { EXPERT, SEEDS, median, play } from './bots';

const SEED_N = 4;
function pooledMedian(deck: TowerId[]): number {
  return median(MAP_IDS.flatMap((map) => SEEDS(SEED_N).map((seed) => play(map, deck, seed, EXPERT).cleared)));
}

const BASE1: TowerId[] = ['log', 'test', 'ai', 'firewall'];
const BASE2: TowerId[] = ['duck', 'regex', 'lb', 'revert'];
const sweeps: [TowerId[], TowerId[]][] = [
  [BASE1, ['duck', 'regex', 'freeze', 'lb', 'revert', 'force', 'coffee', 'bounty']],
  [BASE2, ['log', 'test', 'ai', 'firewall']],
];

test('다섯 번째 칸에 무엇을 넣어도 쓸모가 있다 (도구 12종이 모두 30 스프린트 이상, 차이 12 이하)', (t) => {
  const results: [string, number][] = [];
  for (const [base, last] of sweeps) for (const x of last) results.push([`${base.join('+')}+${x}`, pooledMedian([...base, x])]);
  const values = results.map(([, v]) => v);
  const detail = results.map(([k, v]) => `${k} ${v}`).join(', ');
  t.diagnostic(detail);
  assert.ok(Math.min(...values) >= WIN_WAVE, detail);
  assert.ok(Math.max(...values) - Math.min(...values) <= 12, detail);
  assert.ok(Math.max(...values) <= 48, detail);
});
