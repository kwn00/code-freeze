import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ENEMIES, ENEMY_IDS, START_LIVES, enemyHpAt, waveAt } from '@code-freeze/shared';
import { bugTraits, bugsAt, hasArmor, hasBoss, leakText, nextLine, nextRows } from './nextwave';

test('다음 스프린트: 마릿수가 웨이브와 같고, 같은 종류는 한 줄, 보스가 먼저 (1~80)', () => {
  for (let n = 1; n <= 80; n++) {
    const bugs = bugsAt(n);
    const groups = waveAt(n).groups;
    assert.equal(bugs.reduce((a, b) => a + b.count, 0), groups.reduce((a, g) => a + g.count, 0), `${n}`);
    assert.equal(new Set(bugs.map((b) => b.kind)).size, bugs.length);
    const boss = bugs.map((b) => !!ENEMIES[b.kind].boss);
    assert.equal(boss.lastIndexOf(true) < boss.filter(Boolean).length, true, `${n}: 보스가 앞에`);
    assert.equal(hasBoss(n), boss[0]);
    assert.equal(nextRows(n, 'main').length, bugs.length);
    // enemyHpAt 이 판에 나온 버그의 체력과 같은지는 shared 의 loss.test.ts 가 본다
    for (const b of bugs) assert.equal(b.hp, enemyHpAt(b.kind, n), `${n} ${b.kind}`);
  }
});

test('안내 줄: 보스 스프린트는 보스와 갑옷, 아니면 많이 오는 둘. 짧은 글은 더 짧다', () => {
  assert.equal(nextLine(20).full, '▸ 다음 스프린트: 👑 레거시 코드 · 갑옷 10');
  assert.equal(nextLine(20).short, '▸ 다음 스프린트: 👑 레거시 코드');
  assert.match(nextLine(25).full, /👑 God Class ×2/);
  assert.match(nextLine(3).full, /NullPointerException ×5 · 버그 ×10/);
  for (let n = 1; n <= 80; n++) {
    const { full, short } = nextLine(n);
    assert.ok(short.length < full.length || bugsAt(n).length === 1, `${n}`);
    assert.ok(short.length <= 40, `${n}: ${short}`);
  }
});

test('카드의 줄: 체력 · 갑옷 · 놓치면. 고리 맵은 prod 가 없으므로 한 바퀴마다', () => {
  const [boss] = nextRows(20, 'main');
  assert.equal(boss!.title, '👑 레거시 코드');
  assert.match(boss!.stats, /^체력 [\d,]+ · 갑옷 10 · 닿으면 −10$/);
  assert.match(boss!.trait, /회복/);
  assert.match(boss!.trait, /3초마다 오타/);
  assert.match(nextRows(20, 'loop')[0]!.stats, /한 바퀴마다 −10$/);
  assert.equal(ENEMIES.god_class.leak >= START_LIVES, true);
  assert.equal(leakText(ENEMIES.god_class, 'main'), '닿으면 바로 끝');
  assert.equal(leakText(ENEMIES.god_class, 'loop'), '한 바퀴면 끝');
  assert.doesNotMatch(nextRows(1, 'main')[0]!.stats, /갑옷/, '갑옷이 없으면 적지 않는다');
  assert.equal(hasArmor(1), false);
  assert.equal(hasArmor(20), true);
});

test('버그의 성질: 특별한 성질이 있는 버그는 빠짐없이 한 가지는 적는다', () => {
  for (const id of ENEMY_IDS) {
    const d = ENEMIES[id];
    const traits = bugTraits(d);
    const special = [d.splits, d.regen, d.spawns, d.phase, d.enrage, d.revive, d.sheds, d.heavy && !d.boss].filter(Boolean).length;
    if (special) assert.equal(traits.length, special, id);
    for (const t of traits) assert.ok(!/undefined|NaN/.test(t) && t.length <= 40, `${id}: ${t}`);
  }
});
