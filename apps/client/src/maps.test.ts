import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COLS, DEFAULT_MAP, MAP_IDS, MAPS, ROWS, mapGeo } from '@code-freeze/shared';
import { PAL } from './art';
import { mapName, mapThumb, stepMap, storedMap } from './maps';

test('남겨 둔 맵은 있는 맵일 때만 쓴다 (아니면 기본 맵)', () => {
  for (const id of MAP_IDS) assert.equal(storedMap(id), id);
  for (const bad of [null, undefined, '', 'MAIN', '<img src=x>', 'constructor', '__proto__', 1, {}]) assert.equal(storedMap(bad), DEFAULT_MAP);
  assert.equal(mapName('없는 맵'), MAPS[DEFAULT_MAP].name);
  for (const id of MAP_IDS) assert.equal(mapName(id), MAPS[id].name);
});

test('방향키로 옆 맵으로 옮기고 끝에서는 반대쪽 끝으로 돈다', () => {
  const n = MAP_IDS.length;
  for (const [i, id] of MAP_IDS.entries()) {
    assert.equal(stepMap(id, 'ArrowRight'), MAP_IDS[(i + 1) % n]);
    assert.equal(stepMap(id, 'ArrowDown'), MAP_IDS[(i + 1) % n]);
    assert.equal(stepMap(id, 'ArrowLeft'), MAP_IDS[(i - 1 + n) % n]);
    assert.equal(stepMap(id, 'ArrowUp'), MAP_IDS[(i - 1 + n) % n]);
    assert.equal(stepMap(id, 'Home'), MAP_IDS[0]);
    assert.equal(stepMap(id, 'End'), MAP_IDS[n - 1]);
    assert.equal(stepMap(id, 'a'), null);
    assert.equal(stepMap(id, 'Enter'), null);
  }
});

test('맵 그림: 크기, 팔레트, 길 · prod · 입구 · 막힌 칸 · 낭떠러지 · 가시가 그 맵의 모양대로', () => {
  for (const t of [2, 3, 4, 5]) {
    for (const id of MAP_IDS) {
      const rows = mapThumb(id, t);
      const g = mapGeo(id);
      assert.equal(rows.length, ROWS * t, `${id} t=${t} 높이`);
      for (const r of rows) {
        assert.equal(r.length, COLS * t, `${id} t=${t} 너비`);
        for (const ch of r) assert.ok(ch === '.' || PAL[ch], `${id}: 팔레트에 없는 글자 ${ch}`);
      }
      const at = (col: number, row: number): string => rows[row * t + Math.floor(t / 2)]![col * t + Math.floor(t / 2)]!;
      for (const k of g.tiles) {
        const [col, row] = k.split(',').map(Number) as [number, number];
        if (col < 0 || row < 0 || col >= COLS || row >= ROWS) continue;
        assert.ok('nru'.includes(at(col, row)), `${id} t=${t}: 길 칸 ${k} 가운데가 길 색이 아니다 (${at(col, row)})`);
      }
      for (let row = 0; row < ROWS; row++)
        for (let col = 0; col < COLS; col++)
          if (!g.tiles.has(`${col},${row}`)) assert.ok(!'nru'.includes(at(col, row)), `${id} t=${t}: 길이 아닌 칸 ${col},${row} 에 길 색`);
      // 고리 맵 (4.0.0) 은 prod 가 없다: 고리가 시작되는 칸도 그냥 길
      if (g.loop) assert.equal(at(g.prod[0], g.prod[1]), 'n', `${id} t=${t}: 고리 맵에 prod 가 그려졌다`);
      else assert.equal(at(g.prod[0], g.prod[1]), 'u', `${id} t=${t}: prod`);
      // 낭떠러지는 검은 구멍, 가시는 빨강 (길 색과 헷갈리지 않게)
      for (const k of g.pits) {
        const [col, row] = k.split(',').map(Number) as [number, number];
        assert.equal(at(col, row), 'k', `${id} t=${t}: 낭떠러지 ${k}`);
      }
      for (const k of g.spikes) {
        const [col, row] = k.split(',').map(Number) as [number, number];
        assert.equal(at(col, row), 'e', `${id} t=${t}: 가시 ${k}`);
      }
      // 낭떠러지 · 가시가 아닌 빈칸에는 그 색이 가운데에 오지 않는다
      for (let row = 0; row < ROWS; row++)
        for (let col = 0; col < COLS; col++) {
          const key = `${col},${row}`;
          if (g.tiles.has(key) || g.pits.has(key) || g.spikes.has(key)) continue;
          assert.ok(!'ke'.includes(at(col, row)), `${id} t=${t}: 빈칸 ${key} 가 낭떠러지나 가시처럼 보인다 (${at(col, row)})`);
        }
      // 입구: 바깥의 첫 점 바로 안쪽 칸
      const [sx, sy] = g.path[0]!;
      assert.equal(at(Math.min(COLS - 1, Math.max(0, sx)), Math.min(ROWS - 1, Math.max(0, sy))), 'r', `${id} t=${t}: 입구`);
    }
  }
});

test('맵마다 그림이 다르다', () => {
  const seen = new Set(MAP_IDS.map((id) => mapThumb(id, 3).join('\n')));
  assert.equal(seen.size, MAP_IDS.length);
});
