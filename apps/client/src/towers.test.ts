import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SHOVE_RULES, TOWER_IDS, TOWERS } from '@code-freeze/shared';
import { indexOfKey, keyHint, keyOf, towerStats } from './towers';

test('숫자 키: 1~9 다음 열 번째는 0, 그 뒤는 키가 없다. 누른 키는 같은 순번으로 돌아온다', () => {
  assert.deepEqual([...Array(12).keys()].map(keyOf), ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', null, null]);
  for (let i = 0; i < 10; i++) assert.equal(indexOfKey(keyOf(i)!), i);
  for (const k of ['a', ' ', '', '10', 'F', '-1']) assert.equal(indexOfKey(k), null);
  assert.equal(keyOf(-1), null);
  assert.equal(keyOf(1.5), null);
});

test('타이틀의 키 안내는 타워 수를 따른다', () => {
  assert.equal(keyHint(8), '1~8');
  assert.equal(keyHint(9), '1~9');
  assert.equal(keyHint(10), '1~9·0');
  assert.equal(keyHint(12), '1~9·0');
  // 지금 타워마다 키가 하나씩 있다 (10개를 넘으면 키 없는 타워가 생긴다: 그때는 이 테스트가 알려 준다)
  assert.ok(TOWER_IDS.length <= 10, '숫자 키가 모자란다');
  assert.ok(TOWER_IDS.every((_, i) => keyOf(i) !== null));
});

test('타워 패널 능력치: 데이터대로, 밀기 거리(칸)와 가시 배수는 피해 바로 뒤에', () => {
  for (const id of TOWER_IDS) {
    const def = TOWERS[id];
    for (const [i, lv] of def.levels.entries()) {
      const parts = towerStats(id, i);
      assert.equal(parts[0], `피해 ${lv.damage}`);
      assert.ok(parts.includes(`사거리 ${lv.range}`) && parts.includes(`간격 ${lv.cooldown}초`), `${id} ${i}: ${parts.join(' · ')}`);
      if (lv.knock) assert.match(parts[1]!, /^뒤로 [\d.]+칸$/, `${id} ${i}`);
      if (lv.knock) assert.ok(Math.abs(Number(parts[1]!.slice(3, -1)) - lv.knock) < 0.051, `${id} ${i}: ${parts[1]}`);
      if (def.attack === 'shove') assert.equal(parts[1], `가시 ×${SHOVE_RULES.spike}`);
    }
  }
  // 범위 밖 단계는 가까운 끝 단계로
  const id = TOWER_IDS[0]!;
  assert.deepEqual(towerStats(id, 99), towerStats(id, TOWERS[id].levels.length - 1));
  assert.ok(TOWER_IDS.some((t) => TOWERS[t].levels.some((l) => l.knock)), '뒤로 미는 타워가 있다');
});
