import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COLS, MAP_IDS, ROWS, DECK_TOWER_IDS, TOWERS, canBuildAt, mapGeo, newGame } from '@code-freeze/shared';
import { shoveSpotRows, shoveSpots, shoveTargets } from './shove';

const SHOVE = DECK_TOWER_IDS.find((id) => TOWERS[id].attack === 'shove');

test('밀치는 타워 미리보기: 위험한 칸만 가리키고, 모든 위험한 칸은 어딘가의 지을 자리에서 쓸 수 있다', () => {
  assert.ok(SHOVE, '밀치는 타워가 있다');
  let hazards = 0;
  for (const map of MAP_IDS) {
    const g = mapGeo(map);
    const s = newGame(map);
    const reached = new Set<string>();
    for (let row = 0; row < ROWS; row++)
      for (let col = 0; col < COLS; col++) {
        if (!canBuildAt(s, col, row)) {
          assert.equal(shoveTargets(map, SHOVE!, 0, col, row).size, 0, `${map}: 지을 수 없는 칸 ${col},${row}`);
          continue;
        }
        for (const [key, kind] of shoveTargets(map, SHOVE!, 0, col, row)) {
          assert.ok(kind === 'pit' ? g.pits.has(key) : g.spikes.has(key), `${map} ${col},${row} → ${key} ${kind}`);
          reached.add(key);
        }
      }
    for (const key of [...g.pits, ...g.spikes]) assert.ok(reached.has(key), `${map}: ${key} 로 밀어 넣을 자리가 없다`);
    // 좋은 자리 = 위험한 칸을 하나라도 쓰는 지을 자리
    const spots = shoveSpots(map, SHOVE!);
    for (const key of spots) {
      const [col, row] = key.split(',').map(Number) as [number, number];
      assert.ok(canBuildAt(s, col, row) && shoveTargets(map, SHOVE!, 0, col, row).size > 0, `${map}: ${key}`);
    }
    assert.equal(spots.size > 0, g.pits.size + g.spikes.size > 0, `${map}: 좋은 자리`);
    hazards += g.pits.size + g.spikes.size;
  }
  assert.ok(hazards > 0, '위험한 칸이 있는 맵이 있다');
});

test('밀치는 타워가 아니면 미리보기가 없다', () => {
  for (const map of MAP_IDS)
    for (const id of DECK_TOWER_IDS) if (TOWERS[id].attack !== 'shove') for (let c = 0; c < COLS; c++) assert.equal(shoveTargets(map, id, 0, c, 0).size, 0);
});

test('좋은 자리를 한 줄씩 나눠 세도 한 번에 센 것과 같다 (화면은 쉬는 틈에 나눠 센다)', () => {
  for (const map of MAP_IDS) {
    const job = shoveSpotRows(map, SHOVE!);
    let pauses = 0;
    let r = job.next();
    while (!r.done) {
      pauses++;
      r = job.next();
    }
    assert.deepEqual([...r.value].sort(), [...shoveSpots(map, SHOVE!)].sort(), map);
    const g = mapGeo(map);
    // 위험한 칸이 있는 맵은 줄마다 쉬고, 없는 맵은 바로 끝난다
    assert.equal(pauses, g.pits.size + g.spikes.size ? ROWS - 1 : 0, map);
  }
});
