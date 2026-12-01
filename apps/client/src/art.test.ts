import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ENEMY_IDS, TOWER_IDS } from '@code-freeze/shared';
import { ENEMY_ART, PAL, TOWER_ART, PROD_SERVER, DEV, SHOT_ART, SPIKE_TILE } from './art';

test('그림은 모두 네모이고 팔레트에 있는 글자만 쓴다', () => {
  const all: [string, readonly string[]][] = [
    ...ENEMY_IDS.map((id) => [id, ENEMY_ART[id]] as [string, string[]]),
    ...TOWER_IDS.map((id) => [id, TOWER_ART[id]] as [string, string[]]),
    ...Object.entries(SHOT_ART).map(([k, v]) => [k, v!] as [string, string[]]),
    ['prod', PROD_SERVER],
    ['dev', DEV],
    ['spikes', SPIKE_TILE],
  ];
  for (const [name, rows] of all) {
    const w = rows[0]!.length;
    for (const r of rows) {
      assert.equal(r.length, w, `${name} 줄 길이`);
      for (const ch of r) assert.ok(ch === '.' || PAL[ch], `${name}: 팔레트에 없는 글자 ${ch}`);
    }
  }
  for (const id of TOWER_IDS) assert.equal(TOWER_ART[id].length, 14, `${id} 높이`);
  // 맵 칸 그림은 칸 하나 크기 (16×16)
  assert.equal(SPIKE_TILE.length, 16);
  assert.equal(SPIKE_TILE[0]!.length, 16);
});

test('타워 그림은 타워마다 다르다 (새 타워가 다른 타워의 그림을 빌려 쓰지 않는다)', () => {
  const seen = new Set(TOWER_IDS.map((id) => TOWER_ART[id].join('\n')));
  assert.equal(seen.size, TOWER_IDS.length);
});
