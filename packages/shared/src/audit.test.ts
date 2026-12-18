/** npm audit fix --force (4.0.0): 도구 하나의 ★ 을 걸고 뽑는 도박 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AUDIT, DEFAULT_DECK, MAX_STAR, TOWERS, auditChance, auditCost, installCost } from './content';
import { seededRng, type Rng } from './rng';
import { audit, auditCostOf, canAudit, install, newGame, retire, startWave, step, type State, type Tower } from './sim';

/** 정해 둔 값을 차례로 돌려주는 뽑기 (다 쓰면 0) */
const fixed = (...vs: number[]): Rng => () => vs.shift() ?? 0;

function oneTower(level = 0): { s: State; t: Tower } {
  const s = newGame('main', DEFAULT_DECK);
  s.money = 1e6;
  const t = install(s, seededRng(1))!;
  t.level = level;
  s.events.length = 0;
  return { s, t };
}

test('도박 값과 확률: 깔기 값 × 2^(★-1) × costScale, 판에서 할 때마다 +perUse. ★6 은 못 한다', () => {
  assert.deepEqual(
    Array.from({ length: MAX_STAR }, (_, l) => auditChance(l)),
    [40, 40, 40, 30, 20, null],
  );
  assert.equal(auditCost(0, 0, 0), Math.round(installCost(0) * AUDIT.costScale));
  assert.equal(auditCost(10, 2, 3), Math.round(installCost(10) * 4 * AUDIT.costScale * (1 + 3 * AUDIT.perUse)));
  // ★ 이 오를수록, 깔기 값이 오를수록, 도박할수록 비싸진다
  for (let l = 1; l < MAX_STAR - 1; l++) assert.ok(auditCost(5, l, 0) > auditCost(5, l - 1, 0));
  assert.ok(auditCost(6, 1, 0) > auditCost(5, 1, 0));
  assert.ok(auditCost(5, 1, 1) > auditCost(5, 1, 0));
  // 평균으로는 합치기보다 조금 손해: ★k 하나를 ★k+1 로 만드는 데 든 값 / 확률 ≥ 그 ★ 을 하나 더 까는 값
  for (let l = 0; l < MAX_STAR - 1; l++) assert.ok(auditCost(0, l, 0) / (auditChance(l)! / 100) >= installCost(0) * 2 ** l, `★${l + 1}`);
});

test('붙으면 같은 종류 ★+1, 값을 내고 도박 수가 늘고 쿨다운은 처음부터', () => {
  const { s, t } = oneTower(1);
  const kind = t.kind;
  const cost = auditCostOf(s, t);
  const money = s.money;
  assert.ok(canAudit(s, t));
  assert.equal(audit(s, fixed(0), t.id), t);
  assert.deepEqual([t.kind, t.level], [kind, 2]);
  assert.equal(s.money, money - cost);
  assert.equal(s.audits, 1);
  assert.equal(t.cd, TOWERS[kind].levels[2]!.cooldown);
  assert.deepEqual(s.events, [{ t: 'audit', col: t.col, row: t.row, kind, level: 2, ok: true }]);
  // 다음 도박은 10% 비싸다
  assert.equal(auditCostOf(s, t), auditCost(s.installs, 2, 1));
});

test('안 붙으면 ★ 은 그대로, 종류만 package.json 의 다른 종류로 (부서지거나 ★ 이 내려가지 않는다)', () => {
  const { s, t } = oneTower(2);
  const kind = t.kind;
  const others = s.deck.filter((k) => k !== kind);
  for (let i = 0; i < others.length; i++) {
    t.kind = kind;
    // 확률 40% → 40 이상이면 실패. 그다음 뽑기가 다른 종류 가운데 하나
    assert.equal(audit(s, fixed(40, i), t.id), t);
    assert.deepEqual([t.kind, t.level], [others[i], 2]);
    assert.equal(t.cd, TOWERS[t.kind].levels[2]!.cooldown);
    assert.deepEqual(s.events.at(-1), { t: 'audit', col: t.col, row: t.row, kind: others[i], level: 2, ok: false });
  }
  assert.equal(s.towers.length, 1);
  assert.equal(s.audits, others.length);
});

test('★ 마다 확률이 맞고, 안 붙었을 때 다른 네 종이 고르게 나온다 (시드 뽑기로 많이)', () => {
  for (const level of [0, 3, 4]) {
    const { s, t } = oneTower(level);
    const rng = seededRng(77 + level);
    const kind = t.kind;
    let ok = 0;
    const seen = new Map<string, number>();
    const N = 6000;
    for (let i = 0; i < N; i++) {
      t.kind = kind;
      t.level = level;
      s.audits = 0;
      s.money = 1e6;
      assert.ok(audit(s, rng, t.id));
      if (t.level === level + 1) {
        ok++;
        assert.equal(t.kind, kind);
      } else {
        assert.equal(t.level, level);
        assert.notEqual(t.kind, kind);
        seen.set(t.kind, (seen.get(t.kind) ?? 0) + 1);
      }
    }
    const want = auditChance(level)! / 100;
    assert.ok(Math.abs(ok / N - want) < 0.025, `★${level + 1}: ${ok / N}`);
    assert.equal(seen.size, DEFAULT_DECK.length - 1);
    const fail = N - ok;
    for (const n of seen.values()) assert.ok(Math.abs(n / fail - 0.25) < 0.03, `${n}/${fail}`);
  }
});

test('못 하는 때: ★6, SP 가 모자람, 없는 도구, 판이 끝남. 아무것도 바뀌지 않는다', () => {
  const top = oneTower(MAX_STAR - 1);
  assert.equal(canAudit(top.s, top.t), false);
  assert.equal(audit(top.s, fixed(0), top.t.id), null);
  assert.equal(top.t.level, MAX_STAR - 1);

  const poor = oneTower(1);
  poor.s.money = auditCostOf(poor.s, poor.t) - 1;
  assert.equal(audit(poor.s, fixed(0), poor.t.id), null);
  poor.s.money++;
  assert.ok(audit(poor.s, fixed(0), poor.t.id), '딱 맞는 SP 면 된다');
  assert.equal(poor.s.money, 0);

  const gone = oneTower(0);
  assert.equal(audit(gone.s, fixed(0), 9999), null);

  const over = oneTower(0);
  retire(over.s);
  const before = JSON.stringify(over.s);
  assert.equal(audit(over.s, fixed(0), over.t.id), null);
  assert.equal(JSON.stringify(over.s), before);
});

test('웨이브 중에도 된다 (합치기처럼)', () => {
  const { s, t } = oneTower(0);
  assert.ok(startWave(s));
  for (let i = 0; i < 30; i++) step(s);
  assert.equal(s.status, 'wave');
  assert.ok(audit(s, fixed(0), t.id));
  assert.equal(t.level, 1);
});

test('뽑기가 범위 밖의 값을 주면 멈춘다 (서버의 실수를 조용히 넘기지 않는다)', () => {
  const { s, t } = oneTower(0);
  assert.throws(() => audit(s, () => 100, t.id));
});
