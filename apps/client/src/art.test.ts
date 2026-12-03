import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ENEMY_IDS, MAX_STAR, TOWER_IDS } from '@code-freeze/shared';
import { ENEMY_ART, PAL, TOWER_ART, PROD_SERVER, DEV, SHOT_ART, SPIKE_TILE, PACKAGE_BOX, TIER_CHARS, outlined, starBadge, tierArt, tierColor } from './art';

/** 그림이 네모이고 팔레트에 있는 글자만 쓰는지 */
function wellFormed(name: string, rows: readonly string[]): void {
  assert.ok(rows.length > 0, `${name} 비어 있음`);
  const w = rows[0]!.length;
  for (const r of rows) {
    assert.equal(r.length, w, `${name} 줄 길이`);
    for (const ch of r) assert.ok(ch === '.' || PAL[ch], `${name}: 팔레트에 없는 글자 ${ch}`);
  }
}

test('그림은 모두 네모이고 팔레트에 있는 글자만 쓴다', () => {
  const all: [string, readonly string[]][] = [
    ...ENEMY_IDS.map((id) => [id, ENEMY_ART[id]] as [string, string[]]),
    ...TOWER_IDS.map((id) => [id, TOWER_ART[id]] as [string, string[]]),
    ...Object.entries(SHOT_ART).map(([k, v]) => [k, v!] as [string, string[]]),
    ['prod', PROD_SERVER],
    ['dev', DEV],
    ['spikes', SPIKE_TILE],
    ['package box', PACKAGE_BOX],
  ];
  for (const [name, rows] of all) wellFormed(name, rows);
  for (const id of TOWER_IDS) {
    assert.equal(TOWER_ART[id].length, 14, `${id} 높이`);
    assert.equal(TOWER_ART[id][0]!.length, 14, `${id} 폭`);
  }
  // 맵 칸 그림은 칸 하나 크기 (16×16)
  assert.equal(SPIKE_TILE.length, 16);
  assert.equal(SPIKE_TILE[0]!.length, 16);
  // 떨어지는 상자는 칸 안에 들어간다
  assert.ok(PACKAGE_BOX.length <= 16 && PACKAGE_BOX[0]!.length <= 16);
});

test('도구 그림은 도구마다 다르다 (새 도구가 다른 도구의 그림을 빌려 쓰지 않는다: 커피 · 바운티 포함)', () => {
  const seen = new Set(TOWER_IDS.map((id) => TOWER_ART[id].join('\n')));
  assert.equal(seen.size, TOWER_IDS.length);
  assert.ok(TOWER_ART.coffee && TOWER_ART.bounty);
});

test('★ 등급 색: ★ 마다 하나씩, 팔레트의 색이고 서로 다르다', () => {
  assert.ok(TIER_CHARS.length >= MAX_STAR, '★ 마다 색이 있다');
  for (const ch of TIER_CHARS) assert.ok(PAL[ch], `팔레트에 없는 등급 글자 ${ch}`);
  const colors = Array.from({ length: MAX_STAR }, (_, lv) => tierColor(lv));
  assert.equal(new Set(colors).size, MAX_STAR, '★ 마다 다른 색');
  // 범위 밖은 끝 색으로
  assert.equal(tierColor(-1), tierColor(0));
  assert.equal(tierColor(99), tierColor(TIER_CHARS.length - 1));
  assert.equal(tierColor(NaN), tierColor(0));
});

test('★ 별로 도구 책상 색만 바뀐다 (크기와 나머지는 그대로)', () => {
  for (const id of TOWER_IDS) {
    const art = TOWER_ART[id];
    const tops = new Set<string>();
    for (let lv = 0; lv < MAX_STAR; lv++) {
      const t = tierArt(art, lv);
      wellFormed(`${id} ★${lv + 1}`, t);
      assert.equal(t.length, art.length);
      assert.deepEqual(t.slice(0, -2), art.slice(0, -2), `${id}: 책상 위는 그대로`);
      tops.add(t.join('\n'));
    }
    assert.equal(tops.size, MAX_STAR, `${id}: ★ 마다 다른 그림`);
  }
  // 책상이 없는 그림은 그대로 돌려준다
  assert.deepEqual(tierArt(['..', '..'], 3), ['..', '..']);
});

test('★ 표시(별 + 숫자): 네모, 팔레트 글자, 외곽선, 단계마다 다르다', () => {
  const seen = new Set<string>();
  for (let lv = 0; lv < MAX_STAR; lv++) {
    const b = starBadge(lv);
    wellFormed(`badge ★${lv + 1}`, b);
    // 칸(16) 귀퉁이에 들어가는 크기
    assert.ok(b.length <= 8 && b[0]!.length <= 12, `★${lv + 1}: ${b[0]!.length}×${b.length}`);
    // 가장자리는 외곽선 또는 빈칸뿐
    for (const r of [b[0]!, b[b.length - 1]!]) for (const ch of r) assert.ok(ch === 'k' || ch === '.');
    // 등급 색을 쓴다
    assert.ok(b.join('').includes(TIER_CHARS[lv]!), `★${lv + 1} 색`);
    seen.add(b.join('\n'));
  }
  assert.equal(seen.size, MAX_STAR);
});

test('외곽선: 사방 한 칸씩 커지고, 칠한 칸 둘레만 k', () => {
  assert.deepEqual(outlined(['#']), ['kkk', 'k#k', 'kkk']);
  assert.deepEqual(outlined(['#..', '...', '...']), ['kkk..', 'k#k..', 'kkk..', '.....', '.....']);
  assert.deepEqual(outlined(['..']), ['....', '....', '....']);
});
