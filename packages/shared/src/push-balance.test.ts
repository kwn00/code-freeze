/**
 * 끝이 있는 판 (3.0.0): 아무리 잘 갖춰도 판은 끝나야 한다 (서버 CPU 와 순위표를 지킨다).
 * - 천장: 30 스프린트에 돈을 무한으로 주고 ulimit 칸을 모두 ★6 으로, npm update 도 끝까지 올린 판도 야근 60일, 게임 안 90분 안에 끝난다
 * - 멈춤 없음: 밀고(revert·force)·느리게(러버덕)·얼리고(프리즈)·빠르게(커피) 하는 덱을 ★6 으로 채워도 웨이브 하나는 5분 안에 끝난다
 *   (버그를 영원히 붙잡아 두는 판이 없다. 2.3.0 의 revert 한도, 얼림 뒤 잠깐 얼지 않는 규칙, 둔화 한도가 이것을 지킨다)
 * - /dev/null: git push --force 를 넣은 덱도 쓸모가 있다. 낭떠러지 맞은편에 옮겨 두면 실제로 버그가 떨어진다
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAP_IDS, MAX_STAR, ULIMIT, WIN_WAVE, type MapId, type TowerId } from './content';
import { seededRng } from './rng';
import { install, newGame, startWave, step, update } from './sim';
import { EXPERT, SEEDS, median, pitPlan, play } from './bots';

/** 30 스프린트에 돈을 무한으로 주고 ulimit 칸을 모두 ★6 (종류는 덱에서 고르게), 강화도 끝까지 */
function ceiling(map: MapId, deck: TowerId[]): { day: number; minutes: number; longest: number } {
  const s = newGame(map, deck);
  s.wave = WIN_WAVE;
  s.money = 1e12;
  const rng = seededRng(1);
  for (let i = 0; i < ULIMIT; i++) assert.ok(install(s, rng), '깔 칸이 모자란다');
  s.towers.forEach((t, i) => {
    t.kind = deck[i % deck.length]!;
    t.level = MAX_STAR - 1;
    t.cd = 0;
  });
  for (const k of deck) while (update(s, k));
  const t0 = s.time;
  let longest = 0;
  while (s.status === 'build' && s.wave < WIN_WAVE + 80) {
    startWave(s);
    const w0 = s.time;
    for (let k = 0; k < 30 * 600 && (s.status as string) === 'wave'; k++) step(s);
    longest = Math.max(longest, s.time - w0);
    s.events.length = 0;
    if ((s.status as string) === 'wave') break; // 10분이 지나도 웨이브가 끝나지 않았다
  }
  return { day: s.wave - WIN_WAVE, minutes: (s.time - t0) / 60, longest };
}

const CEILING_DECKS: Record<string, TowerId[]> = {
  '기본 package.json': ['log', 'test', 'duck', 'ai', 'firewall'],
  '밀고 느리게 얼리고 빠르게': ['revert', 'duck', 'freeze', 'coffee', 'force'],
  '커피+바운티': ['ai', 'regex', 'lb', 'coffee', 'bounty'],
};

for (const map of MAP_IDS) {
  test(`${map}: 천장: 모두 ★6 이어도 야근은 60일, 게임 안 90분 안에 끝나고 웨이브 하나는 5분 안에 끝난다`, (t) => {
    const out = Object.entries(CEILING_DECKS).map(([name, deck]) => [name, ceiling(map, deck)] as const);
    const detail = out.map(([k, v]) => `${k} ${v.day}일 ${Math.round(v.minutes)}분 (가장 긴 웨이브 ${Math.round(v.longest)}초)`).join(', ');
    t.diagnostic(detail);
    for (const [, v] of out) {
      assert.ok(v.longest <= 300, detail);
      assert.ok(v.day >= 5 && v.day <= 60 && v.minutes <= 90, detail);
    }
  });
}

test('/dev/null: git push --force 를 넣은 덱도 쓸모가 있고, 낭떠러지 맞은편에 두면 버그가 떨어진다', (t) => {
  const map: MapId = 'devnull';
  const deck: TowerId[] = ['log', 'test', 'ai', 'firewall', 'force'];
  const plan = pitPlan(map);
  assert.ok(plan.length > 0, '낭떠러지 맞은편 칸이 없다');
  const seeds = SEEDS(8);
  const free = seeds.map((seed) => play(map, deck, seed, EXPERT).cleared);
  const pits = seeds.map((seed) => play(map, deck, seed, EXPERT, { pits: plan }).cleared);
  const detail = `아무 데나 ${free.join(',')} (중앙값 ${median(free)}), 낭떠러지 맞은편 ${pits.join(',')} (중앙값 ${median(pits)})`;
  t.diagnostic(detail);
  assert.ok(median(free) >= WIN_WAVE && median(pits) >= WIN_WAVE, detail);

  // 낭떠러지 맞은편의 ★1 force 하나만으로 떨어지는 버그가 생긴다
  const s = newGame(map, deck);
  const rng = seededRng(3);
  const tower = install(s, rng, plan[0]![0], plan[0]![1]);
  assert.ok(tower);
  tower.kind = 'force';
  let falls = 0;
  for (let w = 0; w < 3 && s.status === 'build'; w++) {
    startWave(s);
    for (let k = 0; k < 30 * 600 && (s.status as string) === 'wave'; k++) {
      step(s);
      falls += s.events.filter((e) => e.t === 'fall').length;
      s.events.length = 0;
    }
  }
  assert.ok(falls > 0, '떨어진 버그가 없다');
});
