import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DECK_SIZE,
  DEFAULT_DECK,
  DECK_TOWER_IDS, TOWER_IDS,
  TOWERS,
  ULIMIT,
  UPDATE,
  auditCost,
  installCost,
  isDeck,
  newGame,
  nextSpot,
  powerOf,
  retire,
  spotOrder,
  updateCost,
  type State,
  type Tower,
  type TowerId,
  LEGEND_IDS,
  MAX_STAR,
  uninstall,
} from '@code-freeze/shared';
import { auditInfo, buffedBy, deckHint, octopusInfo, octopusReady, recipeLine, recipeNote, installInfo, nextKinds, payoutOf, slotInfos, sortDeck, storedDeck, toggleDeck, uninstallInfo } from './kit';

/** 놓을 수 있는 칸에 도구를 세운다 (서버의 install 처럼 돈은 쓰지 않는다: 화면 판단만 본다) */
function place(s: State, kind: TowerId, level = 0, at?: [number, number]): number {
  const cell = at ?? spotOrder(s.map).find(([c, r]) => !s.towers.some((t) => t.col === c && t.row === r))!;
  const id = s.nextId++;
  s.towers.push({ id, kind, col: cell[0], row: cell[1], level, cd: 0, aim: 0 });
  return id;
}

const other = (deck: readonly TowerId[]): TowerId => DECK_TOWER_IDS.find((k) => !deck.includes(k))!;

test('package.json 은 도구 순서(DECK_TOWER_IDS)로 정렬해 둔다', () => {
  const rev = [...DEFAULT_DECK].reverse();
  assert.deepEqual(sortDeck(rev), sortDeck(DEFAULT_DECK));
  const s = sortDeck(rev);
  for (let i = 1; i < s.length; i++) assert.ok(TOWER_IDS.indexOf(s[i - 1]!) < TOWER_IDS.indexOf(s[i]!));
});

test('남겨 둔 package.json: 맞는 모양만 쓰고, 없거나 틀리면 기본 덱', () => {
  const custom = DECK_TOWER_IDS.slice(-DECK_SIZE);
  assert.deepEqual(storedDeck(JSON.stringify(custom)), sortDeck(custom));
  assert.deepEqual(storedDeck(JSON.stringify([...custom].reverse())), sortDeck(custom), '순서는 정렬해서');
  const dflt = sortDeck(DEFAULT_DECK);
  for (const bad of [
    null,
    undefined,
    '',
    'not json',
    '{}',
    '[]',
    JSON.stringify(custom.slice(1)), // 하나 모자람
    JSON.stringify([...custom, other(custom)]), // 하나 많음
    JSON.stringify([custom[0], ...custom.slice(0, -1)]), // 겹침
    JSON.stringify([...custom.slice(1), 'rm_rf']), // 없는 도구 (예전 판의 도구 등)
    JSON.stringify([0, 1, 2, 3, 4]), // 번호는 받지 않는다
    'x'.repeat(10_000),
  ])
    assert.deepEqual(storedDeck(bad), dflt, String(bad).slice(0, 40));
  assert.ok(isDeck(storedDeck(null)));
});

test('고르기: 누르면 넣고 빼고, DECK_SIZE 개가 차면 더 넣지 않고 알린다', () => {
  let deck: TowerId[] = [];
  for (const k of DECK_TOWER_IDS.slice(0, DECK_SIZE)) {
    const r = toggleDeck(deck, k);
    assert.equal(r.full, false);
    deck = r.deck;
  }
  assert.equal(deck.length, DECK_SIZE);
  assert.ok(isDeck(deck));
  const extra = DECK_TOWER_IDS[DECK_SIZE]!;
  const r = toggleDeck(deck, extra);
  assert.equal(r.full, true);
  assert.deepEqual(r.deck, deck, '가득 차면 그대로');
  assert.notEqual(r.deck, deck, '새 배열 (고르는 칸이 원래 배열을 바꾸지 않게)');
  const out = toggleDeck(deck, deck[0]!);
  assert.equal(out.full, false);
  assert.equal(out.deck.length, DECK_SIZE - 1);
  assert.ok(!out.deck.includes(deck[0]!));
  const back = toggleDeck(out.deck, extra).deck;
  assert.deepEqual(back, sortDeck(back), '넣으면 정렬된 자리에');
});

test('시작 버튼 안내: 몇 개를 더 골라야 하는지 (다 골랐으면 빈 글)', () => {
  assert.equal(deckHint(DEFAULT_DECK), '');
  assert.equal(deckHint([]), `도구를 ${DECK_SIZE}개 더 골라 주세요`);
  assert.equal(deckHint(DEFAULT_DECK.slice(1)), '도구를 1개 더 골라 주세요');
  assert.equal(deckHint([...DEFAULT_DECK, other(DEFAULT_DECK)]), `도구는 ${DECK_SIZE}개만 고를 수 있어요`);
});

test('npm install 버튼: 값 · 개수 · 못 하는 까닭 (판 끝 → 한도 → SP → 빈칸)', () => {
  const s = newGame();
  let i = installInfo(s);
  assert.deepEqual(i, { cost: installCost(0), count: 0, block: null });
  s.installs = 7;
  assert.equal(installInfo(s).cost, installCost(7));
  s.money = installCost(7) - 1;
  assert.equal(installInfo(s).block, 'money');
  s.money = installCost(7);
  assert.equal(installInfo(s).block, null, '딱 맞으면 된다');
  // 한도 (ULIMIT) 는 SP 보다 먼저 알린다
  while (s.towers.length < ULIMIT) place(s, s.deck[0]!);
  s.money = 0;
  i = installInfo(s);
  assert.equal(i.block, 'ulimit');
  assert.equal(i.count, ULIMIT);
  s.status = 'lost';
  assert.equal(installInfo(s).block, 'over');
  // 빈칸이 하나도 없을 때
  const full = newGame();
  full.money = 1e9;
  for (const c of spotOrder(full.map)) full.towers.push({ id: full.nextId++, kind: full.deck[0]!, col: c[0], row: c[1], level: 0, cd: 0, aim: 0 });
  // 빈칸 수가 한도보다 많으면 한도가 먼저 찬다
  assert.equal(installInfo(full).block, full.towers.length >= ULIMIT ? 'ulimit' : 'nospot');
  full.towers.splice(ULIMIT - 1);
  assert.equal(installInfo(full).block, null, '한도 아래이고 빈칸이 있으면 깔 수 있다');
});

test('다음 뽑기에 나올 수 있는 도구: 주머니에 남은 것, 비었으면 덱 전체', () => {
  const s = newGame();
  assert.deepEqual([...nextKinds(s)].sort(), [...s.deck].sort());
  s.bag = [s.deck[1]!, s.deck[3]!];
  assert.deepEqual([...nextKinds(s)].sort(), [s.deck[1]!, s.deck[3]!].sort());
});

test('package.json 칸: 덱 순서, 강화 단계 · 다음 값 · 누를 수 있는지 · 주머니 · 맵에 선 수', () => {
  const s = newGame();
  s.money = updateCost(0)!;
  s.bag = [s.deck[2]!];
  s.ups[1] = UPDATE.costs.length; // 끝까지
  place(s, s.deck[0]!);
  place(s, s.deck[0]!);
  const slots = slotInfos(s);
  assert.equal(slots.length, DECK_SIZE);
  assert.deepEqual(
    slots.map((x) => x.kind),
    s.deck,
  );
  assert.deepEqual(slots[0], { kind: s.deck[0], level: 0, cost: updateCost(0), ok: true, inBag: false, owned: 2 });
  assert.equal(slots[1]!.cost, null);
  assert.equal(slots[1]!.ok, false, '끝까지 했으면 못 누른다');
  assert.equal(slots[2]!.inBag, true);
  s.money = updateCost(0)! - 1;
  assert.equal(slotInfos(s)[0]!.ok, false, 'SP 가 모자라면 못 누른다');
  s.money = 1e9;
  s.status = 'won';
  assert.ok(slotInfos(s).every((x) => !x.ok), '판이 끝나면 못 누른다');
});

test('버그 바운티가 웨이브마다 주는 SP: ★ 의 payout × npm update 배수 (서버와 같은 계산)', () => {
  const bank = DECK_TOWER_IDS.find((k) => TOWERS[k].attack === 'bank')!;
  const deck = sortDeck([bank, ...DEFAULT_DECK.filter((k) => k !== bank)].slice(0, DECK_SIZE));
  const s = newGame(undefined, deck);
  for (const [lv, def] of TOWERS[bank].levels.entries()) assert.equal(payoutOf(s, { kind: bank, level: lv }), def.payout);
  s.ups[s.deck.indexOf(bank)] = 2;
  const lv = TOWERS[bank].levels[1]!;
  assert.equal(payoutOf(s, { kind: bank, level: 1 }), Math.round(lv.payout! * powerOf(s, bank)));
  assert.equal(payoutOf(s, { kind: s.deck.find((k) => k !== bank)!, level: 0 }), 0, '바운티가 아니면 0');
});

test('고른 커피 머신이 빠르게 해 주는 도구: 사거리 안의 공격하는 도구 (자기 · 커피 · 바운티 빼고)', () => {
  const buff = DECK_TOWER_IDS.find((k) => TOWERS[k].attack === 'buff')!;
  const bank = DECK_TOWER_IDS.find((k) => TOWERS[k].attack === 'bank')!;
  const attackers = DECK_TOWER_IDS.filter((k) => k !== buff && k !== bank);
  const deck = sortDeck([buff, bank, ...attackers.slice(0, DECK_SIZE - 2)]);
  const s = newGame(undefined, deck);
  const range = TOWERS[buff].levels[0]!.range;
  const c = { id: 999, kind: buff, level: 0, col: 4, row: 6 };
  s.towers.push({ ...c, cd: 0, aim: 0 });
  const atk = attackers[0]!;
  // 칸을 맵 규칙 없이 놓는다 (거리만 본다)
  const near = { id: 1, kind: atk, col: 4 + Math.floor(range), row: 6, level: 3, cd: 0, aim: 0 };
  const diag = { id: 2, kind: atk, col: 5, row: 7, level: 0, cd: 0, aim: 0 };
  const far = { id: 3, kind: atk, col: 4 + Math.ceil(range) + 1, row: 6, level: 0, cd: 0, aim: 0 };
  const coffee2 = { id: 4, kind: buff, col: 4, row: 7, level: 0, cd: 0, aim: 0 };
  const bounty = { id: 5, kind: bank, col: 3, row: 6, level: 0, cd: 0, aim: 0 };
  s.towers.push(near, diag, far, coffee2, bounty);
  assert.deepEqual([...buffedBy(s, c)].sort(), [1, 2], '★ 와 상관없이 닿는 공격 도구만');
  // 커피가 아니면 아무것도
  assert.equal(buffedBy(s, { id: 1, kind: atk, level: 0, col: 4, row: 6 }).size, 0);
});

test('npm audit fix --force 버튼 (4.0.0): 값 · 확률 · 못 하는 까닭 (판 끝 → ★6 → SP)', () => {
  const s = newGame('main');
  s.installs = 7;
  s.audits = 2;
  s.money = 1e6;
  assert.deepEqual(auditInfo(s, { level: 0 }), { cost: auditCost(7, 0, 2), chance: 40, block: null, confirm: false });
  assert.deepEqual(auditInfo(s, { level: 4 }), { cost: auditCost(7, 4, 2), chance: 20, block: null, confirm: true });
  assert.deepEqual(auditInfo(s, { level: 5 }), { cost: null, chance: null, block: 'auditmax', confirm: false });
  // 한 번 더 묻기 (4.1.0): ★4 · ★5 만. 할 수 없을 때는 묻지 않고 바로 까닭을 말한다
  assert.deepEqual([0, 1, 2, 3, 4].map((level) => auditInfo(s, { level }).confirm), [false, false, false, true, true]);
  s.money = auditCost(7, 3, 2) - 1;
  assert.equal(auditInfo(s, { level: 3 }).block, 'money');
  assert.equal(auditInfo(s, { level: 3 }).confirm, false);
  s.money++;
  assert.equal(auditInfo(s, { level: 3 }).block, null);
  retire(s);
  assert.equal(auditInfo(s, { level: 0 }).block, 'over');
});

test('조합법 안내 (4.0.0): 덱 고르기의 한 줄, 도구 하나의 재료 표시, 판 위의 모자란 재료', () => {
  const deck: TowerId[] = ['test', 'ai', 'revert', 'log', 'duck'];
  assert.match(recipeLine(deck), /git merge --octopus/);
  assert.match(recipeLine(deck), /CI\/CD/);
  assert.equal(recipeLine(['test', 'ai', 'log', 'duck', 'firewall']), '', '조합법이 없는 덱');
  assert.match(recipeNote('lb'), /쿠버네티스/);
  assert.equal(recipeNote('cicd'), '');
  const s = newGame('main', deck);
  const put = (kind: TowerId, level: number): Tower => {
    const [col, row] = nextSpot(s)!;
    const t: Tower = { id: s.nextId++, kind, col, row, level, cd: 0, aim: 0 };
    s.towers.push(t);
    return t;
  };
  const a = put('test', 3);
  put('ai', 1);
  assert.deepEqual(octopusInfo(s, a), { legend: 'cicd', with: null, missing: ['ai', 'revert'], block: 'materials' });
  assert.equal(octopusReady(s), null);
  assert.deepEqual(octopusInfo(s, put('log', 5)), { legend: null, with: null, missing: [], block: null });
  const b = put('ai', 4);
  const c = put('revert', 3);
  assert.deepEqual(octopusInfo(s, a), { legend: 'cicd', with: [b.id, c.id], missing: [], block: null });
  // 재료가 다 모였다는 안내 줄 (4.1.0): 전설이 이미 서 있거나 판이 끝났으면 말하지 않는다
  assert.equal(octopusReady(s), 'cicd');
  const legend = put('cicd', 0);
  assert.equal(octopusReady(s), null);
  s.towers.splice(s.towers.indexOf(legend), 1);
  retire(s);
  assert.equal(octopusReady(s), null);
});

test('npm uninstall 버튼 (4.0.1): 보이는 SP 는 서버가 실제로 돌려주는 값과 같고, ★3 부터와 전설은 한 번 더 묻는다', () => {
  const cases: [TowerId, number][] = [...Array.from({ length: MAX_STAR }, (_, lv): [TowerId, number] => ['log', lv]), ...LEGEND_IDS.map((k): [TowerId, number] => [k, 0])];
  for (const [kind, level] of cases) {
    const s = newGame();
    const id = place(s, kind, level);
    const info = uninstallInfo(s.towers[0]!);
    const before = s.money;
    assert.ok(uninstall(s, id));
    assert.equal(info.refund, s.money - before, `${kind} ★${level + 1}`);
    const legend = (LEGEND_IDS as readonly TowerId[]).includes(kind);
    assert.equal(info.confirm, legend || level >= 2, `${kind} ★${level + 1}`);
    if (legend) assert.equal(info.refund, 0, kind);
  }
});
