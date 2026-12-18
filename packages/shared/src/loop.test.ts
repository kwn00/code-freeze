/** 4.0.0 while(true) 고리 맵: 버그는 고리를 끝없이 돈다. 한 바퀴마다 가용성이 줄고, 버그가 너무 많으면 OOM 으로 진다 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { DEFAULT_DECK, ENEMIES, MAPS, MAP_IDS, START_LIVES, type EnemyId, type MapId } from './content';
import { canInstall, install, lapsAt, mapGeo, merge, mergePartners, newGame, pathPoint, startWave, step, type Enemy, type State } from './sim';
import { seededRng } from './rng';
import { EXPERT, SEEDS, play } from './bots';

function enemy(s: State, kind: EnemyId, dist: number, hp?: number): Enemy {
  const h = hp ?? ENEMIES[kind].hp;
  const e: Enemy = { id: s.nextId++, kind, hp: h, maxHp: h, dist, slow: 1, burnDps: 0, burnLeft: 0, flash: 0, stunLeft: 0, stunImmune: 0, age: 0, knockImmune: 0 };
  s.enemies.push(e);
  return e;
}
/** 고리 맵에서 웨이브 중인 판 (웨이브가 저절로 끝나지 않게 큐에 하나 남긴다) */
function loopWave(): State {
  const s = newGame('loop');
  s.status = 'wave';
  s.wave = 10;
  s.queue = [{ at: 9999, kind: 'bug' }];
  return s;
}
const geo = mapGeo('loop');
const loop = geo.loop!;

test('고리 맵은 순위표에 쓰이는 맵 목록 맨 뒤에 있고, 고리가 있는 맵은 이것뿐이다', () => {
  assert.equal(MAP_IDS[MAP_IDS.length - 1], 'loop');
  for (const id of MAP_IDS) assert.equal(mapGeo(id).loop !== null, id === 'loop', id);
  assert.equal(MAPS.loop.oom, 80);
});

test('고리: 마지막 점은 고리가 시작되는 점이고, 한 바퀴를 돌면 같은 자리로 돌아온다', () => {
  const { path } = MAPS.loop;
  assert.deepEqual(path[path.length - 1], path[MAPS.loop.loop!]);
  assert.ok(loop.start > 0 && loop.len > 0 && loop.start + loop.len === geo.length);
  for (let d = loop.start; d < loop.start + loop.len; d += 0.25) {
    assert.deepEqual(pathPoint('loop', d + loop.len), pathPoint('loop', d), `${d}`);
    assert.deepEqual(pathPoint('loop', d + 3 * loop.len), pathPoint('loop', d), `${d}`);
  }
  assert.equal(lapsAt(geo, loop.start + loop.len - 0.01), 0);
  assert.equal(lapsAt(geo, loop.start + loop.len), 1);
  assert.equal(lapsAt(geo, loop.start + 2.5 * loop.len), 2);
  // 고리가 없는 맵은 바퀴가 없다
  assert.equal(lapsAt(mapGeo('main'), 1e6), 0);
});

test('고리를 처음 한 바퀴 돌기까지의 길이는 다른 맵의 prod 까지 길이와 비슷하다 (첫 가용성이 너무 일찍 깎이지 않게)', () => {
  const others = MAP_IDS.filter((id) => id !== 'loop').map((id) => mapGeo(id).length);
  assert.ok(geo.length >= Math.min(...others), `${geo.length} / ${others.join(', ')}`);
});

test('한 바퀴를 돌면 그 버그의 피해만큼 가용성이 줄고, 버그는 사라지지 않고 계속 돈다', () => {
  const s = loopWave();
  const e = enemy(s, 'null_ptr', geo.length - 0.05, 1e9);
  e.laps = 0;
  const lives = s.lives;
  let leaks = 0;
  for (let k = 0; k < 30; k++) {
    step(s);
    leaks += s.events.filter((ev) => ev.t === 'leak').length;
    s.events.length = 0;
  }
  assert.equal(s.lives, lives - ENEMIES.null_ptr.leak);
  assert.equal(leaks, 1);
  assert.ok(s.enemies.includes(e), '버그는 맵 위에 남는다');
  assert.equal(e.laps, 1);
  assert.equal(s.status, 'wave');
});

test('뒤로 밀려서 같은 바퀴를 다시 지나도 가용성은 한 번만 준다', () => {
  const s = loopWave();
  const e = enemy(s, 'bug', geo.length + 0.5, 1e9);
  e.laps = 1;
  const lives = s.lives;
  e.dist = geo.length - 0.2; // revert 로 밀린 것처럼
  for (let k = 0; k < 30; k++) step(s);
  assert.ok(e.dist > geo.length, '다시 바퀴 끝을 지났다');
  assert.equal(s.lives, lives);
});

test('돌던 버그에게서 갈라져 나온 버그는 자기 자리까지의 바퀴를 다시 깎지 않는다', () => {
  const s = loopWave();
  const at = loop.start + 2 * loop.len + 5; // 두 바퀴를 돈 자리
  const parent = enemy(s, 'merge_conflict', at, 0.0001);
  parent.laps = 2;
  parent.hp = 0;
  const lives = s.lives;
  step(s);
  const kids = s.enemies.filter((e) => e.kind === 'bug');
  assert.equal(kids.length, ENEMIES.merge_conflict.splits!.count);
  for (const k of kids) assert.equal(k.laps, 2);
  assert.equal(s.lives, lives);
});

test('맵 위 버그가 한도(80)를 넘으면 그 자리에서 OOM 으로 진다', () => {
  const s = loopWave();
  for (let i = 0; i < 80; i++) enemy(s, 'bug', 1 + i * 0.01, 1e9).laps = 0;
  step(s);
  assert.equal(s.status, 'wave', '80 마리까지는 괜찮다');
  enemy(s, 'bug', 0.5, 1e9).laps = 0;
  step(s);
  assert.equal(s.status, 'lost');
  assert.equal(s.oom, true);
  assert.deepEqual(
    s.events.filter((ev) => ev.t === 'oom' || ev.t === 'lost'),
    [{ t: 'oom', count: 81 }, { t: 'lost' }],
  );
  assert.equal(s.queue.length, 0);
});

test('고리 맵이 아닌 맵에서는 버그가 많아도 OOM 이 없다', () => {
  const s = newGame('main');
  s.status = 'wave';
  s.queue = [{ at: 9999, kind: 'bug' }];
  for (let i = 0; i < 200; i++) enemy(s, 'bug', 0.5, 1e9);
  step(s);
  assert.equal(s.status, 'wave');
  assert.equal(s.oom, undefined);
});

test('도구 없이 버티기만 하면 고리 맵도 끝난다 (버그가 돌기만 하고 판이 끝나지 않는 일은 없다)', () => {
  const s = newGame('loop');
  let ticks = 0;
  while (s.status !== 'lost' && ticks < 30 * 60 * 30) {
    if (s.status === 'build') startWave(s);
    step(s);
    s.events.length = 0;
    ticks++;
  }
  assert.equal(s.status, 'lost');
  assert.equal(s.lives, 0);
});

test('잘하는 봇: OOM 으로 지는 판이 있되 대부분은 아니다', () => {
  const runs = SEEDS(8).map((seed) => play('loop', DEFAULT_DECK, seed, EXPERT));
  const oom = runs.filter((r) => r.oom).length;
  assert.ok(oom <= 2, `OOM ${oom}/8`);
  // 한꺼번에 맵 위에 있는 버그는 OOM 한도를 겨우 넘는 데까지만 (전송량)
  for (const r of runs) assert.ok(r.peak <= MAPS.loop.oom! + 1, `${r.peak}`);
  assert.equal(START_LIVES, 20);
});

/**
 * 판 지문: 같은 시드로 뽑고 합치며 40 스프린트까지 돌린 판을 틱마다 적었다.
 * 고리 맵(PR 4)을 넣을 때는 다른 네 맵의 지문이 한 틱도 바뀌지 않는 것을 이것으로 확인했다 (기획안 6.3).
 * 지금 값은 4.0.0 밸런스(기본 덱 log · 테스트 · 러버덕 · AI · revert)의 판이다. 규칙이나 수치를 일부러 바꾸면 새로 적는다.
 * 메이저가 아닌 버전에서 이 값이 바뀌면 시즌 안의 기록을 공정하게 견줄 수 없으므로, 바뀐 까닭을 먼저 본다
 */
const SEASON4: Record<MapId, string> = {
  main: '49a14c14cbc3e40d',
  circular: '09bb7a5868f3ad3a',
  hotfix: '610a9ec0eb0d7872',
  devnull: 'aad1e199d929df39',
  loop: 'eb343162349e3f12',
};
for (const map of Object.keys(SEASON4) as MapId[]) {
  test(`${map}: 판이 틱마다 4.0.0 과 같다`, () => {
    const h = createHash('sha256');
    const rng = seededRng(7);
    const s = newGame(map);
    while (s.status === 'build' && s.wave < 40) {
      while (canInstall(s)) install(s, rng);
      for (const t of [...s.towers]) {
        const ps = mergePartners(s, t);
        if (ps.length && s.towers.includes(t)) merge(s, rng, t.id, ps[0]!.id);
      }
      startWave(s);
      while ((s.status as string) === 'wave') {
        step(s);
        h.update(JSON.stringify([s.lives, s.money, s.events, s.enemies.map((e) => [e.id, e.kind, Math.round(e.hp * 1e6), Math.round(e.dist * 1e6)])]));
        s.events.length = 0;
      }
    }
    assert.equal(h.digest('hex').slice(0, 16), SEASON4[map]);
  });
}
