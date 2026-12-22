import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LEGEND_IDS, MAX_STAR, SHOVE_RULES, DECK_TOWER_IDS, TOWERS, UPDATE } from '@code-freeze/shared';
import { starText, towerStats } from './towers';

test('★ 글: 단계(★-1) → ★N, 범위 밖은 끝으로', () => {
  assert.equal(starText(0), '★1');
  for (let lv = 0; lv < MAX_STAR; lv++) assert.equal(starText(lv), `★${lv + 1}`);
  assert.equal(starText(-3), '★1');
  assert.equal(starText(99), `★${MAX_STAR}`);
});

test('도구마다 ★ 수만큼 수치가 있다 (패널 · ★ 그림이 MAX_STAR 까지 그린다)', () => {
  for (const id of DECK_TOWER_IDS) assert.equal(TOWERS[id].levels.length, MAX_STAR, id);
});

test('도구 패널 능력치: 공격하는 도구는 데이터대로, 밀기 거리(칸)와 가시 배수는 피해 바로 뒤에', () => {
  for (const id of DECK_TOWER_IDS) {
    const def = TOWERS[id];
    if (def.attack === 'buff' || def.attack === 'bank') continue;
    for (const [i, lv] of def.levels.entries()) {
      const parts = towerStats(id, i);
      assert.match(parts[0]!, /^피해 [\d.]+$/, `${id} ${i}`);
      assert.ok(Math.abs(Number(parts[0]!.slice(3)) - lv.damage) <= Math.max(0.051, lv.damage * 0.005), `${id} ${i}: ${parts[0]}`);
      assert.ok(parts.includes(`사거리 ${lv.range}`) && parts.includes(`간격 ${lv.cooldown}초`), `${id} ${i}: ${parts.join(' · ')}`);
      if (lv.knock) assert.match(parts[1]!, /^뒤로 [\d.]+칸$/, `${id} ${i}`);
      if (lv.knock) assert.ok(Math.abs(Number(parts[1]!.slice(3, -1)) - lv.knock) < 0.051, `${id} ${i}: ${parts[1]}`);
      if (def.attack === 'shove') assert.equal(parts[1], `가시 ×${SHOVE_RULES.spike}`);
    }
  }
  // 범위 밖 단계는 가까운 끝 단계로
  const id = DECK_TOWER_IDS[0]!;
  assert.deepEqual(towerStats(id, 99), towerStats(id, TOWERS[id].levels.length - 1));
  assert.deepEqual(towerStats(id, -1), towerStats(id, 0));
  assert.ok(DECK_TOWER_IDS.some((t) => TOWERS[t].levels.some((l) => l.knock)), '뒤로 미는 도구가 있다');
});

test('npm update 배수는 피해 · 화상 · 커피 · 바운티에 곱해서 보인다 (사거리 · 간격은 그대로)', () => {
  const power = 1 + UPDATE.bonus * 2;
  for (const id of DECK_TOWER_IDS) {
    const def = TOWERS[id];
    const lv = def.levels[0]!;
    const base = towerStats(id, 0);
    const up = towerStats(id, 0, power);
    if (def.attack === 'buff') {
      assert.equal(up[0], `빠르게 +${Math.round(lv.haste! * power * 100)}%`);
      assert.equal(up[1], base[1], '사거리는 그대로');
    } else if (def.attack === 'bank') {
      assert.equal(up[0], `웨이브마다 +${Math.round(lv.payout! * power)} SP`);
    } else {
      assert.ok(Number(up[0]!.slice(3)) > Number(base[0]!.slice(3)), `${id}: ${up[0]} > ${base[0]}`);
      assert.ok(up.includes(`사거리 ${lv.range}`) && up.includes(`간격 ${lv.cooldown}초`));
      if (lv.burn) assert.notDeepEqual(up.find((p) => p.startsWith('화상')), base.find((p) => p.startsWith('화상')));
    }
  }
  // 이상한 배수는 1 로
  for (const bad of [0, -1, NaN, Infinity]) assert.deepEqual(towerStats(DECK_TOWER_IDS[0]!, 0, bad), towerStats(DECK_TOWER_IDS[0]!, 0));
});

test('커피 머신과 버그 바운티: 공격 수치 대신 그 도구가 하는 일', () => {
  const buff = DECK_TOWER_IDS.filter((id) => TOWERS[id].attack === 'buff');
  const bank = DECK_TOWER_IDS.filter((id) => TOWERS[id].attack === 'bank');
  assert.ok(buff.length > 0 && bank.length > 0, '커피 · 바운티가 있다');
  for (const id of buff)
    for (const [i, lv] of TOWERS[id].levels.entries()) {
      const parts = towerStats(id, i);
      assert.equal(parts[0], `빠르게 +${Math.round(lv.haste! * 100)}%`);
      assert.equal(parts[1], `사거리 ${lv.range}`);
      assert.ok(!parts.some((p) => p.startsWith('피해')));
    }
  for (const id of bank)
    for (const [i, lv] of TOWERS[id].levels.entries()) assert.deepEqual(towerStats(id, i), [`웨이브마다 +${lv.payout} SP`]);
});

test('짧은 능력치 (4.0.1): 사거리만 빼고 (원으로 보인다) 나머지는 같은 순서로 남는다', () => {
  for (const id of [...DECK_TOWER_IDS, ...LEGEND_IDS])
    for (const i of TOWERS[id].levels.keys()) {
      const full = towerStats(id, i);
      const short = towerStats(id, i, 1, true);
      assert.ok(short.length >= 1 && !short.some((p) => p.startsWith('사거리')), `${id} ${i}: ${short.join(' · ')}`);
      const rest = full.filter((p) => !p.startsWith('사거리'));
      assert.equal(short.length, rest.length);
      for (const [n, p] of short.entries()) assert.ok(rest[n]!.includes(p), `${id} ${i}: ${p} ⊂ ${rest[n]}`);
    }
});

test('맵 어디든 닿는 도구는 사거리를 숫자로 적지 않는다 (4.0.1)', () => {
  assert.ok(towerStats('cicd', 0).includes('사거리 맵 전체'));
  for (const id of [...DECK_TOWER_IDS, ...LEGEND_IDS]) for (const i of TOWERS[id].levels.keys()) assert.ok(!towerStats(id, i).includes('사거리 99'), id);
});
