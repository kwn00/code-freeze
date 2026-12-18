import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DECK_TOWER_IDS, ENEMY_IDS, LEGEND_IDS, MAX_STAR, TOWER_IDS } from '@code-freeze/shared';
import {
  ENEMY_ART,
  PAL,
  TOWER_ART,
  PROD_SERVER,
  DEV,
  SHOT_ART,
  SPARK_ART,
  SPIKE_TILE,
  PACKAGE_BOX,
  TIER_CHARS,
  FX_ART,
  FIRE_TOP,
  TOWER_FIRE,
  fliph,
  outlined,
  rot90,
  starBadge,
  tierArt,
  tierColor,
  towerColor,
  legendBadge,
  LEGEND_DESK_CHAR,
} from './art';
import { tellFrame } from './attackfx';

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
  for (const id of DECK_TOWER_IDS) {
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

test('공격 효과 그림 (3.1.0): 네모, 팔레트 글자, 칸 하나 (16×16) 안', () => {
  const all: [string, readonly string[]][] = [...Object.entries(FX_ART), ...Object.entries(SPARK_ART).map(([k, v]) => [`spark ${k}`, v!] as [string, string[]])];
  for (const [name, rows] of all) {
    wellFormed(name, rows);
    assert.ok(rows.length <= 16 && rows[0]!.length <= 16, `${name}: ${rows[0]!.length}×${rows.length}`);
    assert.ok(rows.join('').replace(/[.k]/g, '').length > 0, `${name}: 칠한 칸이 있다`);
  }
  // 정해 둔 크기 (fxdraw.ts 가 이 크기로 자리를 잡는다)
  const size = (id: keyof typeof FX_ART): string => `${FX_ART[id][0]!.length}×${FX_ART[id].length}`;
  assert.equal(size('logLineA'), '13×5');
  assert.equal(size('logLineB'), '13×5');
  assert.equal(size('flameA'), '5×6');
  assert.equal(size('packet'), '5×5');
  assert.equal(size('pow'), '9×9');
  assert.equal(size('paid'), '15×7');
  // 버그에 붙는 불꽃은 바깥 줄이 외곽선 (버그 머리 위에 겹쳐 놓는다)
  for (const id of ['flameA', 'flameB'] as const) assert.ok(/^[k.]+$/.test(FX_ART[id][FX_ART[id].length - 1]!), `${id} 아래 줄`);
});

test('돌리기 · 뒤집기: 네 번 돌리면 그대로, 두 번 뒤집으면 그대로, 돌린 장갑 · 되감기는 가로세로가 바뀐다', () => {
  assert.deepEqual(rot90(['ab', 'cd']), ['ca', 'db']);
  assert.deepEqual(fliph(['abc', 'de.']), ['cba', '.ed']);
  for (const art of [FX_ART.fistR, FX_ART.rewindL, FX_ART.paid, TOWER_ART.force]) {
    assert.deepEqual(rot90(rot90(rot90(rot90(art)))), [...art]);
    assert.deepEqual(fliph(fliph(art)), [...art]);
  }
  const w = (r: readonly string[]): number => r[0]!.length;
  for (const [a, b] of [
    ['fistR', 'fistU'],
    ['fistR', 'fistD'],
    ['rewindL', 'rewindU'],
    ['rewindL', 'rewindD'],
  ] as const) {
    assert.equal(w(FX_ART[a]), FX_ART[b].length, `${a} → ${b}`);
    assert.equal(FX_ART[a].length, w(FX_ART[b]), `${a} → ${b}`);
  }
  assert.deepEqual(FX_ART.fistL, fliph(FX_ART.fistR));
  assert.deepEqual(FX_ART.rewindR, fliph(FX_ART.rewindL));
});

test('공격 장면 (도구 위에 덧그림): 도구마다 있고, 14×16, 책상은 건드리지 않고, 도구 그림 밖으로는 정해 둔 곳만', () => {
  for (const id of TOWER_IDS) {
    const frames = TOWER_FIRE[id];
    assert.ok(frames.length >= 1, `${id} 장면`);
    // 움찔하는 동안 쓰는 장면 번호가 모두 있다 (방화벽 흔들림 · 바운티 반짝임은 0 번)
    for (let t = 0; t < 400; t += 5) assert.ok(tellFrame(id, t) < frames.length, `${id} ${t}ms`);
    frames.forEach((f, n) => {
      wellFormed(`${id} 장면 ${n}`, f);
      assert.equal(f.length, 14 + FIRE_TOP, `${id} 장면 ${n} 높이`);
      assert.equal(f[0]!.length, 14, `${id} 장면 ${n} 폭`);
      let painted = 0;
      f.forEach((row, y) => {
        const sy = y - FIRE_TOP;
        for (let x = 0; x < row.length; x++) {
          if (row[x] === '.') continue;
          painted++;
          // 책상 (아래 두 줄) 은 ★ 색이라 건드리지 않는다: 장면 한 벌로 모든 ★ 에 쓴다
          assert.ok(sy < 12, `${id} 장면 ${n}: 책상 (${x}, ${sy})`);
          if (sy < 0) continue;
          const base = TOWER_ART[id][sy]![x]!;
          const beak = id === 'duck' && x >= 10 && x <= 13 && sy >= 3 && sy <= 7;
          const flare = id === 'firewall' && x >= 2 && x <= 11 && sy <= 4;
          assert.ok(base !== '.' || beak || flare, `${id} 장면 ${n}: 그림 밖 (${x}, ${sy})`);
        }
      });
      assert.ok(painted > 0, `${id} 장면 ${n} 이 비었다`);
    });
  }
});

test('전설 도구 (4.0.0): 책상은 주황 하나뿐 (★ 색과 겹치지 않는다), 표시는 ★ 대신 왕관', () => {
  assert.ok(!TIER_CHARS.includes(LEGEND_DESK_CHAR), '★ 색이 아닌 색');
  for (const id of LEGEND_IDS) {
    const art = TOWER_ART[id];
    assert.ok(art.at(-2)!.includes(LEGEND_DESK_CHAR), `${id}: 주황 책상`);
    assert.deepEqual(tierArt(art, 3), art, `${id}: ★ 색으로 다시 칠하지 않는다`);
    assert.equal(towerColor(id, 5), PAL[LEGEND_DESK_CHAR]);
  }
  assert.equal(towerColor('log', 2), tierColor(2));
  const badge = legendBadge();
  wellFormed('legend badge', badge);
  assert.equal(badge.length, starBadge(0).length, '★ 표시와 같은 높이');
});
