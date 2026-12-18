/**
 * 밸런스 테스트용 봇 (3.0.0). 게임 규칙이 아니고 테스트에서만 쓴다 (index.ts 로 내보내지 않는다).
 * 시드를 고정한 뽑기(seededRng)로 돌리므로 같은 시드면 늘 같은 판이 나온다. 실제 게임 서버는 crypto 뽑기를 쓴다.
 *
 * 실력은 세 단계:
 * - EXPERT: 합치기, 웨이브 사이에 좋은 자리로 옮기기(바운티는 구석, 커피는 센 도구 옆), 강화는 뽑기와 견주어 이득일 때,
 *   웨이브 중에도 2초마다 손을 쓰고, 판이 꽉 차면 짝 없는 낮은 ★ 을 지우고 다시 뽑는다
 * - NORMAL: 합치기, 판이 꽉 차면 강화를 고르게. 옮기지 않고 웨이브 사이에만 손을 쓴다
 * - CASUAL: 뽑기만 한다 (합치지도 강화하지도 않는다)
 *
 * 4.0.0 의 도박(npm audit fix --force): 잘하는 봇은 판이 꽉 찼고 더 할 것이 없을 때 짝 없는 도구에 건다 ('smart').
 * 도박이 너무 세지 않은지 보려고 합치기보다 도박을 먼저 하는 도박꾼(GAMBLER, 'first')을 둔다. 견줄 때 쓰는 도박 안 하는 잘하는 봇(EXPERT_NO_AUDIT)
 *
 * 4.0.0 의 조합법(git merge --octopus): 잘하는 봇과 보통 봇은 재료가 다 모이면 합치기보다 먼저 전설 도구를 만든다.
 * 전설 도구는 ★6 처럼 센 도구로 친다 (자리 고르기 · 강화 셈). 견줄 때 쓰는 조합법 안 하는 잘하는 봇(EXPERT_NO_OCTOPUS)
 */
import { COLS, MAPS, MAX_STAR, ROWS, TOWERS, ULIMIT, UPDATE, installCost, isLegend, updateCost, type MapId, type TowerId } from './content';
import { seededRng, type Rng } from './rng';
import {
  ENTER_DIST,
  audit,
  canAudit,
  canBuildAt,
  canInstall,
  clearedOf,
  install,
  mapGeo,
  merge,
  move,
  newGame,
  octopus,
  octopusSet,
  pathPoint,
  powerOf,
  spotOrder,
  startWave,
  step,
  uninstall,
  update,
  type State,
  type Tower,
} from './sim';

export interface Policy {
  name: string;
  merge: boolean;
  /** 웨이브 사이에 좋은 자리로 옮긴다 */
  move: boolean;
  update: 'none' | 'even' | 'smart';
  /** 웨이브 중에 이만큼(초)마다 손을 쓴다 (0 = 웨이브 사이에만) */
  midWave: number;
  /** 판이 꽉 찼고 짝이 없으면 낮은 ★ 하나를 지우고 다시 뽑는다 */
  recycle: boolean;
  /** npm audit fix --force (4.0.0): none 안 함 / smart 판이 꽉 차서 할 것이 없을 때 짝 없는 도구에 / first 합치기보다 먼저, SP 가 되는 대로 */
  audit?: 'none' | 'smart' | 'first';
  /** git merge --octopus (4.0.0): 재료가 다 모이면 합치기보다 먼저 전설 도구를 만든다 */
  octopus?: boolean;
}

export const EXPERT: Policy = { name: '잘하는 봇', merge: true, move: true, update: 'smart', midWave: 2, recycle: true, audit: 'smart', octopus: true };
/** 조합법을 쓰지 않는 잘하는 봇 (전설 도구가 얼마나 도움이 되는지 견주려고. 4.0.0) */
export const EXPERT_NO_OCTOPUS: Policy = { ...EXPERT, name: '조합법 안 쓰는 잘하는 봇', octopus: false };
/** 도박하지 않는 잘하는 봇 (도박이 얼마나 도움이 되는지 견주려고. 4.0.0) */
export const EXPERT_NO_AUDIT: Policy = { ...EXPERT, name: '도박 안 하는 잘하는 봇', audit: 'none' };
/** 도박꾼: 합치기보다 도박을 먼저 한다 (도박이 너무 세지 않은지 보려고. 4.0.0) */
export const GAMBLER: Policy = { ...EXPERT, name: '도박꾼', audit: 'first' };
export const NORMAL: Policy = { name: '보통 봇', merge: true, move: false, update: 'even', midWave: 0, recycle: false, octopus: true };
export const CASUAL: Policy = { name: '대충 하는 봇', merge: false, move: false, update: 'none', midWave: 0, recycle: false };

type Cell = readonly [number, number];
const key = (c: number, r: number): string => `${c},${r}`;

const rankCache = new Map<MapId, Map<string, number>>();
function rankOf(map: MapId): Map<string, number> {
  let r = rankCache.get(map);
  if (!r) rankCache.set(map, (r = new Map(spotOrder(map).map((c, i) => [key(c[0], c[1]), i]))));
  return r;
}
const rank = (s: State, t: { col: number; row: number }): number => rankOf(s.map).get(key(t.col, t.row)) ?? 999;

/** ★ 처럼 센 정도 (level: ★-1). 전설 도구는 ★6 으로 친다 */
const tier = (t: Tower): number => (isLegend(t.kind) ? MAX_STAR - 1 : t.level);
/** 힘의 대략 (★ 하나에 약 2.35 배) */
const mass = (t: Tower): number => 2.35 ** tier(t);
const isFighter = (t: Tower): boolean => TOWERS[t.kind].attack !== 'buff' && TOWERS[t.kind].attack !== 'bank';

function tryMerge(s: State, rng: Rng, smart: boolean): boolean {
  for (let lv = 0; lv < MAX_STAR - 1; lv++) {
    const by = new Map<TowerId, Tower[]>();
    for (const t of s.towers) if (t.level === lv) by.set(t.kind, [...(by.get(t.kind) ?? []), t]);
    for (const list of by.values()) {
      if (list.length < 2) continue;
      // 잘하는 봇: 좋은 자리에 남기고 나쁜 자리를 비운다
      if (smart) list.sort((a, b) => rank(s, a) - rank(s, b));
      const keep = list[0]!;
      const other = smart ? list[list.length - 1]! : list[1]!;
      if (merge(s, rng, keep.id, other.id)) return true;
    }
  }
  return false;
}

/**
 * 도박 하나 (4.0.0). lone: 짝 없는 도구만. 도박할 수 있는 도구 가운데 ★ 이 가장 높고(같으면 좋은 자리) SP 가 되는 것.
 * 공격하는 도구를 먼저 (커피 · 바운티는 바뀌어도 판의 힘이 덜 오른다)
 */
function tryAudit(s: State, rng: Rng, lone: boolean): boolean {
  const pick = s.towers
    .filter((t) => canAudit(s, t))
    .filter((t) => !lone || !s.towers.some((x) => x.id !== t.id && x.kind === t.kind && x.level === t.level))
    .sort((a, b) => Number(isFighter(b)) - Number(isFighter(a)) || b.level - a.level || rank(s, a) - rank(s, b))[0];
  return pick ? audit(s, rng, pick.id) !== null : false;
}

/**
 * 전설 도구 하나 (4.0.0): 재료가 다 모였으면, ★ 합이 가장 작은 재료 셋으로 (높은 ★ 은 남긴다).
 * 전설은 셋 가운데 가장 좋은 자리에 선다
 */
function tryOctopus(s: State): boolean {
  let best: Tower[] | null = null;
  let bestSum = Infinity;
  for (const t of s.towers) {
    const set = octopusSet(s, t);
    if (!set) continue;
    const sum = set.reduce((a, x) => a + x.level, 0);
    if (sum < bestSum) {
      bestSum = sum;
      best = set;
    }
  }
  if (!best) return false;
  const [at, a, b] = [...best].sort((x, y) => rank(s, x) - rank(s, y)) as [Tower, Tower, Tower];
  return octopus(s, at.id, a.id, b.id) !== null;
}

function tryUpdate(s: State, mode: Policy['update']): boolean {
  if (mode === 'none') return false;
  const total = s.towers.reduce((a, t) => a + (TOWERS[t.kind].attack === 'bank' ? 0 : mass(t)), 0) || 1;
  let best: TowerId | null = null;
  let bestScore = -1;
  for (let i = 0; i < s.deck.length; i++) {
    const kind = s.deck[i]!;
    const cost = updateCost(s.ups[i]!);
    if (cost === null || s.money < cost) continue;
    let score: number;
    if (mode === 'even') score = 100 - s.ups[i]!;
    else {
      const m = s.towers.filter((t) => t.kind === kind).reduce((a, t) => a + mass(t), 0);
      score = ((UPDATE.bonus / powerOf(s, kind)) * (m / total)) / cost;
    }
    if (score > bestScore) {
      bestScore = score;
      best = kind;
    }
  }
  if (!best) return false;
  if (mode === 'smart') {
    // 뽑기와 견준다: 한 번 깔기 ≈ 판 힘의 1/installs 만큼
    const installGain = s.towers.length < ULIMIT ? 1 / Math.max(5, s.installs) / installCost(s.installs) : 0;
    if (bestScore < installGain) return false;
  }
  return update(s, best);
}

function act(s: State, rng: Rng, p: Policy): void {
  for (let guard = 0; guard < 300; guard++) {
    if (p.audit === 'first' && tryAudit(s, rng, false)) continue;
    if (p.octopus && tryOctopus(s)) continue;
    if (p.merge && tryMerge(s, rng, p.move)) continue;
    if (p.update === 'smart' && tryUpdate(s, 'smart')) continue;
    if (p.audit === 'smart' && tryAudit(s, rng, true)) continue;
    if (canInstall(s) && install(s, rng)) continue;
    if (p.update === 'even' && s.towers.length >= ULIMIT && tryUpdate(s, 'even')) continue;
    if (p.recycle && s.towers.length >= ULIMIT && s.money >= installCost(s.installs) * 1.5) {
      // 짝이 없는 가장 낮은 ★ 하나를 지운다
      const lone = [...s.towers].filter((t) => t.level <= 1 && !isLegend(t.kind)).sort((a, b) => a.level - b.level || rank(s, b) - rank(s, a))[0];
      if (lone && uninstall(s, lone.id) && install(s, rng)) continue;
    }
    break;
  }
}

/** 웨이브 사이 자리 바꾸기 (잘하는 봇). pits: git push --force 를 둘 칸 (낭떠러지 맞은편) */
function reposition(s: State, pits: readonly Cell[]): void {
  const order = spotOrder(s.map);
  // 바운티는 길에서 먼 자리로 (힘이 자리와 상관없다)
  for (const t of s.towers) {
    if (TOWERS[t.kind].attack !== 'bank') continue;
    for (let i = order.length - 1; i > rank(s, t); i--) if (move(s, t.id, order[i]![0], order[i]![1])) break;
  }
  // 낭떠러지 맞은편: 높은 ★ 의 force 부터
  const onPit = (t: Tower): boolean => pits.some((c) => c[0] === t.col && c[1] === t.row);
  for (const t of [...s.towers].filter((t) => t.kind === 'force' && !onPit(t)).sort((a, b) => b.level - a.level)) {
    for (const c of pits) if (move(s, t.id, c[0], c[1])) break;
  }
  // 높은 ★ 부터 더 좋은(spotOrder 앞) 빈칸으로. 낭떠러지 맞은편은 force 몫으로 비워 둔다
  const reserved = new Set(pits.map((c) => key(c[0], c[1])));
  for (let guard = 0; guard < 60; guard++) {
    let moved = false;
    for (const t of [...s.towers].filter((t) => TOWERS[t.kind].attack !== 'bank' && !(t.kind === 'force' && onPit(t))).sort((a, b) => tier(b) - tier(a))) {
      const r = rank(s, t);
      for (const c of order) {
        if (rankOf(s.map).get(key(c[0], c[1]))! >= r) break;
        if (reserved.has(key(c[0], c[1]))) continue;
        if (move(s, t.id, c[0], c[1])) {
          moved = true;
          break;
        }
      }
      if (moved) break;
    }
    if (!moved) break;
  }
  // 커피는 둘레 도구의 힘이 가장 큰 빈칸으로
  for (const c of s.towers) {
    const cl = TOWERS[c.kind].levels[c.level]!;
    if (!cl.haste) continue;
    const cover = (col: number, row: number): number =>
      s.towers.reduce((a, t) => (t !== c && isFighter(t) && (t.col - col) ** 2 + (t.row - row) ** 2 <= cl.range * cl.range ? a + mass(t) : a), 0);
    let best = cover(c.col, c.row);
    let at: Cell | null = null;
    for (let col = 0; col < COLS; col++)
      for (let row = 0; row < ROWS; row++) {
        if (!canBuildAt(s, col, row) || reserved.has(key(col, row))) continue;
        const v = cover(col, row);
        if (v > best * 1.05) {
          best = v;
          at = [col, row];
        }
      }
    if (at) move(s, c.id, at[0], at[1]);
  }
}

/** 낭떠러지마다 바로 맞은편의 지을 수 있는 칸 (사이에 곧은 길 한 칸). 길에서 먼저 지나는 낭떠러지부터 */
export function pitPlan(map: MapId): Cell[] {
  const g = mapGeo(map);
  const s = newGame(map);
  const out: [number, Cell][] = [];
  for (const [pc, pr] of MAPS[map].pits ?? []) {
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      const lane: Cell = [pc - dx, pr - dy];
      const tower: Cell = [lane[0] - dx, lane[1] - dy];
      if (!g.tiles.has(key(lane[0], lane[1])) || !canBuildAt(s, tower[0], tower[1])) continue;
      let at = -1;
      for (let d = ENTER_DIST; d <= g.length && at < 0; d += 0.5) {
        const [x, y] = pathPoint(map, d);
        const [x2, y2] = pathPoint(map, Math.min(g.length, d + 0.5));
        // 그 길 칸을 낭떠러지와 나란히 곧게 지나간다
        if (Math.abs(x - (lane[0] + 0.5)) < 1e-9 && Math.abs(y - (lane[1] + 0.5)) < 1e-9 && (dx === 0 ? y2 === y : x2 === x)) at = d;
      }
      if (at >= 0) out.push([at, tower]);
    }
  }
  return out.sort((a, b) => a[0] - b[0]).map(([, c]) => c);
}

export interface RunOut {
  /** 막은 스프린트 */
  cleared: number;
  /** 30 스프린트를 시작할 때 강화 단계 합계 (-1: 30 까지 못 갔다) */
  upsAt30: number;
  /** 30 스프린트를 시작할 때 도구 수 */
  towersAt30: number;
  /** 전설 도구를 처음 만든 스프린트 (막은 스프린트 수. -1: 만들지 못했다. 4.0.0) */
  legendAt: number;
  /** 고리 맵에서 버그가 한도를 넘어(OOM) 졌다. 4.0.0 */
  oom: boolean;
  /** 판 내내 맵 위에 한꺼번에 있던 버그 수의 최댓값 (전송량을 재려고). 4.0.0 */
  peak: number;
}

export interface PlayOptions {
  /** 이 스프린트까지만 (기본 60) */
  maxWave?: number;
  /** git push --force 를 둘 칸 (잘하는 봇만 옮긴다) */
  pits?: readonly Cell[];
}

/** 봇 한 판. 같은 (map, deck, seed, policy) 면 결과가 늘 같다 */
export function play(map: MapId, deck: readonly TowerId[], seed: number, p: Policy, opts: PlayOptions = {}): RunOut {
  const rng = seededRng(seed);
  const s = newGame(map, deck);
  const every = Math.round(p.midWave * 30);
  const maxWave = opts.maxWave ?? 60;
  let upsAt30 = -1;
  let towersAt30 = 0;
  let legendAt = -1;
  let peak = 0;
  const seeLegend = (): void => {
    if (legendAt < 0 && s.towers.some((t) => isLegend(t.kind))) legendAt = s.wave;
  };
  while (s.status === 'build' && s.wave < maxWave) {
    act(s, rng, p);
    seeLegend();
    if (p.move) reposition(s, opts.pits ?? []);
    if (s.wave + 1 === 30) {
      upsAt30 = s.ups.reduce((a, b) => a + b, 0);
      towersAt30 = s.towers.length;
    }
    startWave(s);
    for (let k = 0; k < 30 * 3000 && (s.status as string) === 'wave'; k++) {
      step(s);
      s.events.length = 0;
      if (s.enemies.length > peak) peak = s.enemies.length;
      if (every > 0 && k % every === every - 1) {
        act(s, rng, p);
        seeLegend();
      }
    }
  }
  return { cleared: clearedOf(s), upsAt30, towersAt30, legendAt, oom: s.oom === true, peak };
}

/** 시드 여러 개 (테스트마다 같은 시드) */
export const SEEDS = (n: number): number[] => Array.from({ length: n }, (_, i) => 1000 + i * 7919);

/** 분위수 (xs 를 바꾸지 않는다) */
export function quantile(xs: readonly number[], f: number): number {
  const a = [...xs].sort((x, y) => x - y);
  return a[Math.min(a.length - 1, Math.floor(f * a.length))]!;
}
export const median = (xs: readonly number[]): number => quantile(xs, 0.5);
