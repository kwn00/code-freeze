/**
 * 맵 누르기 · 도구 패널 버튼 · 단축키가 무엇을 할지 정한다 (3.0.0). 화면(DOM)을 쓰지 않는다.
 * 여기서는 "무엇을 부탁할지"만 고른다: 보낸 뒤 실제로 깔리고 합쳐지는지는 서버가 정하고, 다음 상태에서 보인다.
 * 규칙(놓을 수 있는 칸 · 합칠 수 있는 짝 · 한도)은 shared 의 canBuildAt / canMerge / mergePartners / installInfo 를 쓴다.
 */
import { MAX_STAR, OCTOPUS_MIN_LEVEL, ULIMIT, canBuildAt, canMerge, isLegend, mapGeo, mergePartners, towerAt, type State, type Tower } from '@code-freeze/shared';
import { auditInfo, installInfo, octopusInfo, type AuditBlock, type InstallBlock, type OctopusBlock } from './kit';

/** none: 보통 / merge: 합칠 짝을 고르는 중 / move: 옮길 빈칸을 고르는 중 */
export type Mode = 'none' | 'merge' | 'move';

export interface Ui {
  /** 고른 도구 id (없으면 null) */
  selected: number | null;
  mode: Mode;
}

/** 못 하는 까닭 (안내 글은 reasonText) */
export type Reason = InstallBlock | AuditBlock | OctopusBlock | 'path' | 'pit' | 'spike' | 'wave' | 'nopair' | 'maxstar' | 'maxup' | 'norecipe';

export type Action =
  | { t: 'install'; col: number; row: number }
  | { t: 'merge'; id: number; other: number }
  /** npm audit fix --force (4.0.0) */
  | { t: 'audit'; id: number }
  /** git merge --octopus (4.0.0): 고른 도구의 칸에 전설이 선다 */
  | { t: 'octopus'; id: number; a: number; b: number }
  | { t: 'move'; id: number; col: number; row: number }
  | { t: 'select'; id: number }
  /** 고른 것을 놓는다 (모드도 끝) */
  | { t: 'deselect' }
  /** 고른 것은 그대로 두고 모드만 끝 */
  | { t: 'cancel' }
  /** 합칠 짝 고르기 / 옮길 칸 고르기를 시작한다 */
  | { t: 'mode'; mode: 'merge' | 'move' }
  /** 할 수 없다: 소리와 안내 */
  | { t: 'deny'; reason: Reason }
  /** 알려 주기만 한다 (소리 없이 안내) */
  | { t: 'info'; reason: Reason };

/** 놓을 수 없는 칸의 까닭 (길 · 낭떠러지 · 가시). 놓을 수 있거나 도구가 선 칸이면 null */
export function cellReason(s: Pick<State, 'map'>, col: number, row: number): 'path' | 'pit' | 'spike' | null {
  const g = mapGeo(s.map);
  const key = `${col},${row}`;
  if (g.pits.has(key)) return 'pit';
  if (g.spikes.has(key)) return 'spike';
  if (g.tiles.has(key)) return 'path';
  return null;
}

function selectedTower(s: State, ui: Ui): Tower | undefined {
  return ui.selected === null ? undefined : s.towers.find((t) => t.id === ui.selected);
}

/** 맵의 한 칸을 눌렀다 */
export function tapAction(s: State, ui: Ui, col: number, row: number): Action {
  const sel = selectedTower(s, ui);
  const hit = towerAt(s, col, row);
  if (hit) {
    if (sel && ui.mode === 'merge' && canMerge(sel, hit)) return { t: 'merge', id: sel.id, other: hit.id };
    if (sel && hit.id === sel.id) return ui.mode === 'none' ? { t: 'deselect' } : { t: 'cancel' };
    return { t: 'select', id: hit.id };
  }
  if (sel && ui.mode === 'move') {
    if (s.status !== 'build') return { t: 'deny', reason: 'wave' };
    if (canBuildAt(s, col, row)) return { t: 'move', id: sel.id, col, row };
    return { t: 'deny', reason: cellReason(s, col, row) ?? 'path' };
  }
  // 고른 것이 있으면 먼저 놓기만 한다 (고른 것을 풀려고 누른 빈칸에 SP 를 쓰지 않게)
  if (sel) return { t: 'deselect' };
  if (canBuildAt(s, col, row)) {
    const { block } = installInfo(s);
    return block && block !== 'nospot' ? { t: 'deny', reason: block } : { t: 'install', col, row };
  }
  const why = cellReason(s, col, row);
  return why ? { t: 'info', reason: why } : { t: 'deselect' };
}

/** 고른 도구의 git merge 버튼 (또는 M): 짝이 하나면 바로, 여럿이면 고르기, 없으면 까닭 */
export function mergeAction(s: State, ui: Ui): Action {
  const sel = selectedTower(s, ui);
  if (!sel) return { t: 'deselect' };
  if (ui.mode === 'merge') return { t: 'cancel' };
  if (isLegend(sel.kind)) return { t: 'deny', reason: 'legend' };
  if (sel.level >= MAX_STAR - 1) return { t: 'deny', reason: 'maxstar' };
  const partners = mergePartners(s, sel);
  if (partners.length === 0) return { t: 'deny', reason: 'nopair' };
  if (partners.length === 1) return { t: 'merge', id: sel.id, other: partners[0]!.id };
  return { t: 'mode', mode: 'merge' };
}

/** 고른 도구의 npm audit fix --force 버튼 (또는 A. 4.0.0): 할 수 있으면 바로, 아니면 까닭. 고르는 중이던 짝 · 칸은 그만둔다 */
export function auditAction(s: State, ui: Ui): Action {
  const sel = selectedTower(s, ui);
  if (!sel) return { t: 'deselect' };
  const { block } = auditInfo(s, sel);
  return block ? { t: 'deny', reason: block } : { t: 'audit', id: sel.id };
}

/** 고른 도구의 git merge --octopus 버튼 (또는 O. 4.0.0): 재료 셋이 모였으면 바로, 아니면 까닭 */
export function octopusAction(s: State, ui: Ui): Action {
  const sel = selectedTower(s, ui);
  if (!sel) return { t: 'deselect' };
  const o = octopusInfo(s, sel);
  if (!o.legend) return { t: 'deny', reason: 'norecipe' };
  if (o.block || !o.with) return { t: 'deny', reason: o.block ?? 'materials' };
  return { t: 'octopus', id: sel.id, a: o.with[0], b: o.with[1] };
}

/** 고른 도구의 git mv 버튼 (또는 V): 웨이브 사이에만 */
export function moveAction(s: State, ui: Ui): Action {
  const sel = selectedTower(s, ui);
  if (!sel) return { t: 'deselect' };
  if (ui.mode === 'move') return { t: 'cancel' };
  if (s.status !== 'build') return { t: 'deny', reason: 'wave' };
  return { t: 'mode', mode: 'move' };
}

/** 지금 짝이 있는 도구들의 id (합칠 수 있는 짝이 늘 보이게 은은하게 표시한다) */
export function pairedIds(s: Pick<State, 'towers'>): Set<number> {
  const out = new Set<number>();
  const ts = s.towers;
  for (let i = 0; i < ts.length; i++)
    for (let j = i + 1; j < ts.length; j++)
      if (canMerge(ts[i]!, ts[j]!)) {
        out.add(ts[i]!.id);
        out.add(ts[j]!.id);
      }
  return out;
}

/** 안내 글 (배너. 쉬운 말로) */
export function reasonText(r: Reason): string {
  switch (r) {
    case 'path':
      return '여기는 버그가 지나는 길이에요. 길 옆 빈칸에 까세요';
    case 'pit':
      return '여기는 낭떠러지예요. 깔 수 없어요\n길 건너편에서 버그를 밀면 떨어져요';
    case 'spike':
      return '여기는 가시예요. 깔 수 없어요\n길 건너편에서 버그를 밀면 가시에 찔려요';
    case 'ulimit':
      return `ulimit: 도구는 ${ULIMIT}개까지예요\n같은 도구 · 같은 ★ 둘을 합치거나 지우세요`;
    case 'money':
      return 'SP 가 모자라요';
    case 'nospot':
      return '깔 빈칸이 없어요';
    case 'over':
      return '판이 끝났어요';
    case 'wave':
      return 'git mv 는 웨이브 사이에만 할 수 있어요';
    case 'nopair':
      return '같은 도구 · 같은 ★ 이 하나 더 있어야 합칠 수 있어요';
    case 'maxstar':
      return `★${MAX_STAR} 은 더 합칠 수 없어요`;
    case 'auditmax':
      return `★${MAX_STAR} 은 npm audit fix 를 할 수 없어요`;
    case 'maxup':
      return '이 도구는 npm update 를 끝까지 했어요';
    case 'legend':
      return '전설 도구는 합치거나 도박할 수 없어요';
    case 'legendlimit':
      return '전설 도구는 한 판에 하나만 둘 수 있어요';
    case 'materials':
      return `조합법 재료 셋이 모두 ★${OCTOPUS_MIN_LEVEL + 1} 이상이어야 해요`;
    case 'lowstar':
      return `이 도구는 아직 ★${OCTOPUS_MIN_LEVEL + 1} 가 아니에요\n★${OCTOPUS_MIN_LEVEL + 1} 이상인 재료를 골라 합치세요`;
    case 'norecipe':
      return '이 도구는 이 package.json 의 조합법 재료가 아니에요';
  }
}
