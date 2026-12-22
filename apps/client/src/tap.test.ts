import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COLS, MAP_IDS, MAX_STAR, ROWS, ULIMIT, auditCost, installCost, mapGeo, newGame, retire, spotOrder, type MapId, type State, type TowerId } from '@code-freeze/shared';
import { auditAction, cellReason, mergeAction, moveAction, octopusAction, pairedIds, reasonText, tapAction, type Reason, type Ui } from './tap';

const NONE: Ui = { selected: null, mode: 'none' };

function free(s: State, skip = 0): [number, number] {
  const cells = spotOrder(s.map).filter(([c, r]) => !s.towers.some((t) => t.col === c && t.row === r));
  return [cells[skip]![0], cells[skip]![1]];
}
function place(s: State, kind: TowerId, level = 0): number {
  const [col, row] = free(s);
  const id = s.nextId++;
  s.towers.push({ id, kind, col, row, level, cd: 0, aim: 0 });
  return id;
}
const at = (s: State, id: number): [number, number] => {
  const t = s.towers.find((x) => x.id === id)!;
  return [t.col, t.row];
};
const pathCell = (map: MapId): [number, number] => {
  for (const k of mapGeo(map).tiles) {
    const [c, r] = k.split(',').map(Number) as [number, number];
    if (c >= 0 && r >= 0 && c < COLS && r < ROWS) return [c, r];
  }
  throw new Error('no path');
};

test('빈칸 누르기 → 그 칸에 npm install (SP · 한도가 모자라면 까닭)', () => {
  const s = newGame();
  const [c, r] = free(s);
  assert.deepEqual(tapAction(s, NONE, c, r), { t: 'install', col: c, row: r });
  s.money = installCost(s.installs) - 1;
  assert.deepEqual(tapAction(s, NONE, c, r), { t: 'deny', reason: 'money' });
  s.money = 1e6;
  while (s.towers.length < ULIMIT) place(s, s.deck[0]!);
  const [c2, r2] = free(s);
  assert.deepEqual(tapAction(s, NONE, c2, r2), { t: 'deny', reason: 'ulimit' });
  s.status = 'lost';
  assert.deepEqual(tapAction(s, NONE, c2, r2), { t: 'deny', reason: 'over' });
});

test('길 · 낭떠러지 · 가시 칸은 까닭을 알려 주기만 한다 (SP 를 쓰지 않는다)', () => {
  const s = newGame();
  const [pc, pr] = pathCell(s.map);
  assert.deepEqual(tapAction(s, NONE, pc, pr), { t: 'info', reason: 'path' });
  assert.equal(cellReason(s, pc, pr), 'path');
  const hazard = MAP_IDS.find((m) => mapGeo(m).pits.size && mapGeo(m).spikes.size);
  if (hazard) {
    const h = newGame(hazard);
    const pit = [...mapGeo(hazard).pits][0]!.split(',').map(Number) as [number, number];
    const spike = [...mapGeo(hazard).spikes][0]!.split(',').map(Number) as [number, number];
    assert.deepEqual(tapAction(h, NONE, ...pit), { t: 'info', reason: 'pit' });
    assert.deepEqual(tapAction(h, NONE, ...spike), { t: 'info', reason: 'spike' });
  }
  const [fc, fr] = free(s);
  assert.equal(cellReason(s, fc, fr), null);
});

test('도구 누르기 → 고르기. 고른 것을 다시 누르면 놓기. 고른 채 빈칸을 누르면 놓기만 (깔지 않는다)', () => {
  const s = newGame();
  const a = place(s, s.deck[0]!);
  const b = place(s, s.deck[1]!);
  assert.deepEqual(tapAction(s, NONE, ...at(s, a)), { t: 'select', id: a });
  const sel: Ui = { selected: a, mode: 'none' };
  assert.deepEqual(tapAction(s, sel, ...at(s, a)), { t: 'deselect' });
  assert.deepEqual(tapAction(s, sel, ...at(s, b)), { t: 'select', id: b });
  assert.deepEqual(tapAction(s, sel, ...free(s)), { t: 'deselect' });
  // 사라진 도구를 고르고 있었으면 (합쳐짐 등) 보통처럼
  const [c, r] = free(s);
  assert.deepEqual(tapAction(s, { selected: 12345, mode: 'none' }, c, r), { t: 'install', col: c, row: r });
});

test('git merge: 짝이 하나면 바로, 여럿이면 짝 고르기, 없거나 ★ 끝이면 까닭', () => {
  const s = newGame();
  const k = s.deck[0]!;
  const a = place(s, k);
  const sel: Ui = { selected: a, mode: 'none' };
  assert.deepEqual(mergeAction(s, sel), { t: 'deny', reason: 'nopair' });
  place(s, s.deck[1]!); // 다른 종류
  place(s, k, 1); // 다른 ★
  assert.deepEqual(mergeAction(s, sel), { t: 'deny', reason: 'nopair' });
  const b = place(s, k);
  assert.deepEqual(mergeAction(s, sel), { t: 'merge', id: a, other: b });
  const c = place(s, k);
  assert.deepEqual(mergeAction(s, sel), { t: 'mode', mode: 'merge' });
  // 짝 고르는 중: 짝을 누르면 합치기, 짝이 아닌 도구는 고르기, 버튼을 다시 누르면 취소
  const merging: Ui = { selected: a, mode: 'merge' };
  assert.deepEqual(tapAction(s, merging, ...at(s, c)), { t: 'merge', id: a, other: c });
  const notPair = s.towers.find((t) => t.kind !== k)!.id;
  assert.deepEqual(tapAction(s, merging, ...at(s, notPair)), { t: 'select', id: notPair });
  assert.deepEqual(tapAction(s, merging, ...at(s, a)), { t: 'cancel' });
  assert.deepEqual(mergeAction(s, merging), { t: 'cancel' });
  // ★ 끝
  const top = place(s, k, MAX_STAR - 1);
  place(s, k, MAX_STAR - 1);
  assert.deepEqual(mergeAction(s, { selected: top, mode: 'none' }), { t: 'deny', reason: 'maxstar' });
  // 고른 것이 없으면
  assert.deepEqual(mergeAction(s, NONE), { t: 'deselect' });
  // 웨이브 중에도 된다
  s.status = 'wave';
  assert.deepEqual(mergeAction(s, sel), { t: 'mode', mode: 'merge' });
});

test('git mv: 웨이브 사이에만. 옮길 칸을 누르면 옮기기, 못 놓는 칸이면 까닭', () => {
  const s = newGame();
  const a = place(s, s.deck[0]!);
  const b = place(s, s.deck[1]!);
  const sel: Ui = { selected: a, mode: 'none' };
  assert.deepEqual(moveAction(s, sel), { t: 'mode', mode: 'move' });
  const moving: Ui = { selected: a, mode: 'move' };
  assert.deepEqual(moveAction(s, moving), { t: 'cancel' });
  const [c, r] = free(s);
  assert.deepEqual(tapAction(s, moving, c, r), { t: 'move', id: a, col: c, row: r });
  assert.deepEqual(tapAction(s, moving, ...pathCell(s.map)), { t: 'deny', reason: 'path' });
  assert.deepEqual(tapAction(s, moving, ...at(s, b)), { t: 'select', id: b }, '다른 도구를 누르면 그 도구를 고른다');
  s.status = 'wave';
  assert.deepEqual(moveAction(s, sel), { t: 'deny', reason: 'wave' });
  assert.deepEqual(tapAction(s, moving, c, r), { t: 'deny', reason: 'wave' });
  assert.deepEqual(moveAction(s, NONE), { t: 'deselect' });
});

test('짝이 있는 도구 표시: 같은 종류 · 같은 ★ 이 둘 이상인 것만 (★ 끝은 빼고)', () => {
  const s = newGame();
  const [k, k2] = [s.deck[0]!, s.deck[1]!];
  const a = place(s, k);
  place(s, k2);
  place(s, k, 1);
  assert.equal(pairedIds(s).size, 0);
  const b = place(s, k);
  assert.deepEqual([...pairedIds(s)].sort(), [a, b].sort());
  place(s, k2, MAX_STAR - 1);
  place(s, k2, MAX_STAR - 1);
  assert.deepEqual([...pairedIds(s)].sort(), [a, b].sort(), '★ 끝은 더 합칠 수 없다');
});

test('안내 글: 까닭마다 있고, 한도 · ★ 끝 숫자는 데이터에서', () => {
  const all: Reason[] = ['over', 'ulimit', 'money', 'nospot', 'path', 'pit', 'spike', 'wave', 'nopair', 'maxstar', 'maxup', 'auditmax', 'legend', 'legendlimit', 'materials', 'lowstar', 'norecipe'];
  for (const r of all) assert.ok(reasonText(r).length > 0, r);
  assert.equal(new Set(all.map(reasonText)).size, all.length, '까닭마다 다른 글');
  assert.ok(reasonText('ulimit').includes(String(ULIMIT)));
  assert.ok(reasonText('maxstar').includes(`★${MAX_STAR}`));
  assert.ok(reasonText('auditmax').includes(`★${MAX_STAR}`));
});

test('npm audit fix --force (4.0.0): 할 수 있으면 바로 부탁, 아니면 까닭 (★6 → SP → 판 끝). 고르는 중이던 짝 고르기도 그만둔다', () => {
  const s = newGame('main');
  const id = place(s, s.deck[0]!, 1);
  const cost = auditCost(s.installs, 1, s.audits);
  s.money = cost;
  assert.deepEqual(auditAction(s, { selected: id, mode: 'none' }), { t: 'audit', id });
  assert.deepEqual(auditAction(s, { selected: id, mode: 'merge' }), { t: 'audit', id });
  assert.deepEqual(auditAction(s, NONE), { t: 'deselect' });
  s.money = cost - 1;
  assert.deepEqual(auditAction(s, { selected: id, mode: 'none' }), { t: 'deny', reason: 'money' });
  const top = place(s, s.deck[1]!, MAX_STAR - 1);
  s.money = 1e9;
  assert.deepEqual(auditAction(s, { selected: top, mode: 'none' }), { t: 'deny', reason: 'auditmax' });
  retire(s);
  assert.deepEqual(auditAction(s, { selected: id, mode: 'none' }), { t: 'deny', reason: 'over' });
});

test('git merge --octopus (4.0.0): 재료가 모이면 셋을 부탁, 아니면 까닭. 전설은 합치기 · 도박을 거절한다', () => {
  const s = newGame('main', ['test', 'ai', 'revert', 'log', 'duck']);
  const a = place(s, 'test', 3);
  const b = place(s, 'ai', 3);
  const c = place(s, 'revert', 2);
  const other = place(s, 'log', 5);
  const ui = (id: number): Ui => ({ selected: id, mode: 'none' });
  assert.deepEqual(octopusAction(s, ui(a)), { t: 'deny', reason: 'materials' });
  assert.deepEqual(octopusAction(s, ui(other)), { t: 'deny', reason: 'norecipe' });
  assert.deepEqual(octopusAction(s, NONE), { t: 'deselect' });
  s.towers.find((t) => t.id === c)!.level = 3;
  assert.deepEqual(octopusAction(s, ui(b)), { t: 'octopus', id: b, a, b: c });
  // 셋은 모였는데 같은 종류의 낮은 ★ 을 골랐다 (4.1.0): '재료가 모자라다' 가 아니라 ★4 를 고르라고
  const low = place(s, 'test', 0);
  assert.deepEqual(octopusAction(s, ui(low)), { t: 'deny', reason: 'lowstar' });
  s.towers.splice(s.towers.findIndex((t) => t.id === low), 1);
  // 전설이 서면: 둘째는 한도, 전설 자신은 합치기 · 도박 거절
  const l = place(s, 'cicd', 0);
  assert.deepEqual(octopusAction(s, ui(a)), { t: 'deny', reason: 'legendlimit' });
  assert.deepEqual(mergeAction(s, ui(l)), { t: 'deny', reason: 'legend' });
  s.money = 1e9;
  assert.deepEqual(auditAction(s, ui(l)), { t: 'deny', reason: 'legend' });
  retire(s);
  assert.deepEqual(octopusAction(s, ui(a)), { t: 'deny', reason: 'over' });
});
