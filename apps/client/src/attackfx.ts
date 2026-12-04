/**
 * 공격 효과 (3.1.0 비주얼 패치) 가운데 화면(DOM)을 쓰지 않는 것: 누가 쐈는지 짐작하기, 효과를 띄울 때 나누기, 점 · 선 계산.
 * 서버는 일(이벤트)에 "어느 도구가" 를 따로 적어 보내지 않는다 (보내는 양을 늘리지 않으려고). 여기서는 이미 받은 일의 모양으로 짐작한다:
 * 빔 · 얼림 · 밀치기는 도구 칸의 한가운데서 시작하고, 튕기는 빔은 앞 빔이 끝난 곳에서 이어지고, 밀친 자리(slam)는 밀치기 바로 앞에 온다 (sim.ts).
 * 짐작은 그리기에만 쓴다. 게임 판단 · 화면의 버튼 · 서버로 보내는 것에는 쓰지 않는다.
 */
import { ENTER_DIST, TOWERS, isTowerId, type EnemyId, type GameEvent, type Tower, type TowerId } from '@code-freeze/shared';

/** 정해진 모양의 흩뿌림 (Math.random 을 쓰지 않는다: 같은 자리는 늘 같은 모양) */
export function hash(a: number, b: number): number {
  let h = (a * 374761393 + b * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

export const easeOut = (k: number): number => 1 - (1 - k) * (1 - k);
export const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
/** a 까지 1, b 에서 0 이 되게 줄어든다 */
export const fade = (t: number, a: number, b: number): number => (t < a ? 1 : t >= b ? 0 : 1 - (t - a) / (b - a));

// ── 효과 ──

export type FxKind =
  // 3.0.0 까지 있던 것
  | 'pop'
  | 'beam'
  | 'text'
  | 'ring'
  | 'knock'
  | 'debris'
  | 'crumble'
  | 'fall'
  | 'drop'
  | 'streak'
  // 3.1.0: 도구마다의 공격 모양
  | 'chip'
  | 'splash'
  | 'check'
  | 'laser'
  | 'lockon'
  | 'bits'
  | 'scan'
  | 'burst'
  | 'locks'
  | 'chain'
  | 'undo'
  | 'rewind'
  | 'fist'
  | 'pow'
  | 'ember'
  | 'quack'
  | 'cup'
  | 'coin'
  | 'stamp';

/** 그리는 층 (비트): 바닥 (도구 · 버그 아래) / 도구 위 · 버그 아래 / 버그 위 / 글자 (맨 위) */
export const GROUND = 1;
export const MID = 2;
export const AIR = 4;
export const TEXT = 8;

/**
 * 효과 하나. 3.0.0 까지의 것(pop … streak)은 칸 좌표, 3.1.0 의 것은 논리 픽셀 (칸 하나 = 16) 이다.
 * q: 빠르기에 따라 줄인 몫 (그릴 때 t = 지난 시간 / q 로 ×1 의 시간표를 그대로 쓴다)
 */
export interface Fx {
  kind: FxKind;
  layers: number;
  q: number;
  x: number;
  y: number;
  x2?: number;
  y2?: number;
  r?: number;
  dx?: number;
  dy?: number;
  text?: string;
  enemy?: EnemyId;
  color: string;
  /** 이때부터 그린다 (앞으로의 시각이면 그때까지 기다린다) */
  born: number;
  life: number;
  /** 튕기는 길의 점들 · 장갑 묶음 (논리 픽셀) */
  pts?: number[];
  /** 처음 그릴 때 정한 버그 id 들 (조준 · 정규표현식이 잡은 것 · 자물쇠) */
  ids?: number[];
  /** 정규표현식이 잡은 버그가 줄의 어디쯤인지 (0 ~ 1) */
  fr?: number[];
  /** 모양 고르기 (로그 줄 A/B, 되감기 방향, 떨어지기 전에 버티는 시간 ms …) */
  v?: number;
  /** 버그를 정했다 (처음 그릴 때 한 번) */
  ok?: boolean;
  /** 따라가던 버그가 사라졌을 때 마지막 자리 (캔버스 픽셀 x, y, 그림 폭, 높이) */
  mem?: number[];
}

/** 효과 종류마다 한꺼번에 살아 있을 수 있는 수 (넘치면 같은 종류의 가장 오래된 것부터 지운다) */
export const FX_CAPS: Partial<Record<FxKind, number>> = {
  chip: 16,
  splash: 10,
  check: 8,
  laser: 6,
  lockon: 6,
  bits: 6,
  scan: 8,
  burst: 3,
  locks: 3,
  chain: 10,
  undo: 6,
  rewind: 6,
  fist: 4,
  pow: 8,
  ember: 12,
  quack: 3,
  cup: 8,
  coin: 40,
  stamp: 12,
  debris: 24,
};

/**
 * 가벼운 모양: 덜 중요한 꾸밈을 뺀다 (도구마다의 첫 신호는 늘 남는다).
 * 움직임 줄이기를 켰거나, ×3 이상이거나, 효과가 많을 때
 */
export function isLite(calm: boolean, speed: number, fxCount: number): boolean {
  return calm || speed >= 3 || fxCount > 150;
}

// ── 시간 ──

/** 빠르기마다 효과 길이를 줄이는 몫 (빠를수록 효과가 겹치지 않게 짧게) */
const LIFE_SCALE: Record<number, number> = { 1: 1, 2: 0.85, 3: 0.75, 5: 0.65 };
export function lifeScale(speed: number): number {
  return LIFE_SCALE[speed] ?? 0.65;
}
/** 빠르기에 맞춘 효과 길이 (ms). 아무리 빨라도 90ms 보다 짧게는 하지 않는다 */
export function lifeMs(ms: number, speed: number): number {
  return Math.max(90, Math.round(ms * lifeScale(speed)));
}

/**
 * 한 번에 온 일들을 0 ~ 90ms 에 걸쳐 나눠 띄운다. 상태는 0.1초마다 한 번 오고 (×5 면 게임 시간 0.5초 몫),
 * 버그는 한 상태 늦게 이어 그리므로, 일의 순서대로 조금씩 늦추면 효과가 버그를 그리는 자리에 맞고 "다 같이 번쩍" 이 리듬이 된다
 */
export const STAGGER_MS = 90;
export function staggerMs(i: number, n: number): number {
  if (n <= 0) return 0;
  return Math.round((STAGGER_MS * (clamp(i, 0, n - 1) + 0.5)) / n);
}
/** 창을 오래 내려 뒀다 돌아와 일이 많이 밀렸으면 (BACKLOG_N 개 넘게) 앞의 것은 그리지 않고 끝의 BACKLOG_KEEP 개만 */
export const BACKLOG_N = 400;
export const BACKLOG_KEEP = 300;
/** 쓰러뜨린 공격은 늦추지 않는다 (버그는 지금 사라지니까): 쓰러진 자리에서 이만큼 (칸) 안 */
export const KILL_SYNC = 0.35;

/** 도구가 움찔하는 길이와, 다음 움찔까지 적어도 기다리는 시간 (ms). ×5 에서도 1초에 4~5 번까지만 깜빡인다 */
export const TELLS: Partial<Record<TowerId, { len: number; guard: number }>> = {
  log: { len: 140, guard: 200 },
  test: { len: 180, guard: 260 },
  ai: { len: 120, guard: 200 },
  regex: { len: 120, guard: 200 },
  freeze: { len: 100, guard: 200 },
  lb: { len: 120, guard: 200 },
  revert: { len: 160, guard: 240 },
  force: { len: 160, guard: 200 },
  // 아래 셋은 서버가 알려 주는 일이 없어 화면이 스스로 박자를 탄다 (박자가 이미 띄엄띄엄하다)
  duck: { len: 160, guard: 0 },
  firewall: { len: 150, guard: 0 },
  coffee: { len: 200, guard: 0 },
};

/** 움찔하는 동안 덧그릴 장면 번호 (art.ts TOWER_FIRE). 없으면 -1 */
export function tellFrame(kind: TowerId, t: number): number {
  if (t < 0) return -1;
  switch (kind) {
    case 'log':
      return t < 50 ? 0 : t < 140 ? 1 : -1;
    case 'test':
      return t < 80 ? 0 : t < 180 ? 1 : -1;
    case 'ai':
    case 'regex':
      return t < 120 ? 0 : -1;
    case 'freeze':
      return t < 100 ? 0 : -1;
    case 'lb':
      return t < 40 ? 0 : t < 80 ? 1 : t < 120 ? 2 : -1;
    case 'revert':
      return t < 100 ? 0 : -1;
    case 'force':
      return t < 150 ? 0 : -1;
    case 'duck':
      return t < 160 ? 0 : -1;
    case 'firewall':
      return t < 150 ? 1 : -1;
    case 'coffee':
      return t < 100 ? 0 : t < 200 ? 1 : -1;
    default:
      return -1;
  }
}

const SHIFT: [number, number] = [0, 0];
/**
 * 움찔할 때 도구 그림이 움직이는 만큼 (논리 픽셀). dx, dy: 장갑이 나간 쪽.
 * 프레임마다 부르므로 같은 배열을 돌려준다 (바로 읽고 버린다)
 */
export function tellShift(kind: TowerId, t: number, dx: number, dy: number): readonly [number, number] {
  SHIFT[0] = 0;
  SHIFT[1] = 0;
  if (t < 0) return SHIFT;
  if (kind === 'revert') SHIFT[0] = t < 50 ? 1 : t < 100 ? -2 : t < 130 ? -1 : 0;
  else if (kind === 'force' && t < 160) {
    SHIFT[0] = -dx || 0;
    SHIFT[1] = -dy || 0;
  } else if (kind === 'duck' && t < 160) SHIFT[1] = -1;
  return SHIFT;
}

/** 화면이 스스로 타는 박자 (ms): 러버덕 물결 · 커피 내리기 */
export const DUCK_EVERY = 900;
export const COFFEE_EVERY = 1100;
/** 방화벽: 서버의 화상 0.5초를 흉내 낸다 (빠르게 해도 0.3초보다 자주 번쩍이지 않게) */
export function firewallEvery(speed: number): number {
  return Math.max(300, Math.round(500 / Math.max(1, speed)));
}
/** 커피 머신마다 첫 커피를 다르게 (여러 대가 한꺼번에 내리지 않게) */
export function coffeeFirst(id: number): number {
  return (((id * 173) % COFFEE_EVERY) + COFFEE_EVERY) % COFFEE_EVERY;
}
/** 코드 프리즈 눈송이의 갈래가 사거리 끝까지 가는 시간 (ms, ×1) */
export const BURST_MS = 90;
/**
 * 눈송이 갈래 끝이 한가운데서 d (논리 픽셀) 까지 가는 때 (ms, ×1). 갈래 끝 = R × easeOut(t / BURST_MS) 를 거꾸로 푼 것.
 * 얼린 버그는 그때부터 얼어 보인다 (상태는 효과보다 먼저 얼어 있다고 알려 오므로)
 */
export function spokeAt(d: number, R: number): number {
  if (!(d > 0) || !(R > 0)) return 0;
  if (d >= R) return BURST_MS;
  return BURST_MS * (1 - Math.sqrt(1 - d / R));
}
/** 버그 바운티의 금화가 반짝이는 때 */
export function glintOn(now: number, id: number): boolean {
  return (((now + id * 397) % 2400) + 2400) % 2400 < 120;
}
/** 방화벽 불꽃이 흔들리는 때 (웨이브 중) */
export function flickerOn(now: number, id: number): boolean {
  return Math.floor((now + id * 53) / 160) % 2 === 1;
}
/** 돌아가며 고르기 (비었으면 null) */
export function nextPick<T>(list: readonly T[], n: number): T | null {
  if (!list.length) return null;
  return list[((n % list.length) + list.length) % list.length]!;
}

// ── 점과 선 ──

const units = new Map<number, Float32Array>();
/** 둘레 위 n 점의 (cos, sin) 를 번갈아 담은 것 (한 번 만들어 둔다) */
export function ringUnits(n: number): Float32Array {
  let u = units.get(n);
  if (!u) {
    u = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      u[i * 2] = Math.cos((i / n) * Math.PI * 2);
      u[i * 2 + 1] = Math.sin((i / n) * Math.PI * 2);
    }
    units.set(n, u);
  }
  return u;
}

/**
 * (x0, y0) → (x1, y1) 의 정수 점들을 out 에 [x, y, x, y, …] 로 쓰고 점 수를 돌려준다 (긴 축으로 step 픽셀마다).
 * 끝점도 정수로 넘긴다 (step 1 이면 두 끝을 모두 지나고 점이 8방향으로 이어진다)
 */
export function linePts(x0: number, y0: number, x1: number, y1: number, step: number, out: number[]): number {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const n = Math.max(Math.abs(dx), Math.abs(dy));
  if (!(n > 0)) {
    out[0] = Math.round(x0);
    out[1] = Math.round(y0);
    return 1;
  }
  const st = Math.max(1, step);
  let c = 0;
  for (let j = 0; j <= n; j += st) {
    out[c * 2] = Math.round(x0 + (dx * j) / n);
    out[c * 2 + 1] = Math.round(y0 + (dy * j) / n);
    c++;
  }
  return c;
}

/** 긴 축 쪽의 단위 방향 (둘 다 0 이면 [0, 0]) */
export function axisDir(dx: number, dy: number): [number, number] {
  if (dx === 0 && dy === 0) return [0, 0];
  return Math.abs(dx) >= Math.abs(dy) ? [Math.sign(dx), 0] : [0, Math.sign(dy)];
}

/** (x, y) 가 pts ([x, y, x, y, …]) 의 어느 점에서 r 안인가 */
export function nearAny(x: number, y: number, pts: readonly number[], r: number): boolean {
  for (let i = 0; i + 1 < pts.length; i += 2) if ((pts[i]! - x) ** 2 + (pts[i + 1]! - y) ** 2 <= r * r) return true;
  return false;
}

// ── 그리는 버그 (프레임마다 한 번 모은다) ──

/** 버그 목록 (id · 칸 좌표) 의 모양. BugCache 와 테스트가 함께 쓴다 */
export interface BugList {
  n: number;
  id: ArrayLike<number>;
  x: ArrayLike<number>;
  y: ArrayLike<number>;
}

/**
 * 이번 프레임의 버그 자리 (멀리 간 순서). 효과가 버그를 따라갈 때 · 오라 도구가 일하는지 볼 때 함께 쓴다 (enemyPos 를 버그마다 한 번만).
 * gx, gy: 이번 프레임에 그린 버그 그림의 왼쪽 위 (캔버스 픽셀, 그리지 않았으면 NaN). 버그에 붙는 표시는 이 격자에 맞춰 그린다
 */
export class BugCache implements BugList {
  n = 0;
  id: number[] = [];
  kind: EnemyId[] = [];
  /** 칸 좌표 */
  x: number[] = [];
  y: number[] = [];
  /** 그림 크기 (논리 픽셀) */
  w: number[] = [];
  h: number[] = [];
  dist: number[] = [];
  age: number[] = [];
  stun: number[] = [];
  slow: number[] = [];
  burn: number[] = [];
  gx: number[] = [];
  gy: number[] = [];
  /** 얼어 보이는가 (얼어 있어도 눈송이 갈래가 닿기 전에는 0) */
  ice: number[] = [];
  /** id → 자리 번호. 프레임마다 비우지 않고 덮어쓴다 (지난 프레임의 것은 index 가 id 를 맞춰 보고 버린다). 너무 커지면 비운다 */
  private at = new Map<number, number>();

  reset(): void {
    this.n = 0;
    if (this.at.size > 1024) this.at.clear();
  }

  add(id: number, kind: EnemyId, x: number, y: number, w: number, h: number, dist: number, age: number, stun: number, slow = 1, burn = 0): void {
    const i = this.n++;
    this.id[i] = id;
    this.kind[i] = kind;
    this.x[i] = x;
    this.y[i] = y;
    this.w[i] = w;
    this.h[i] = h;
    this.dist[i] = dist;
    this.age[i] = age;
    this.stun[i] = stun;
    this.slow[i] = slow;
    this.burn[i] = burn;
    this.gx[i] = NaN;
    this.gy[i] = NaN;
    this.ice[i] = stun > 0 ? 1 : 0;
    this.at.set(id, i);
  }

  /** id → 자리 번호 (없으면 -1) */
  index(id: number): number {
    const i = this.at.get(id);
    return i !== undefined && i < this.n && this.id[i] === id ? i : -1;
  }

  /** 맵에 들어온 버그 가운데 (x, y) 에서 r 칸 안의 가장 가까운 것 (자리 번호, 없으면 -1). frozen: 얼어 있는 것만 */
  nearest(x: number, y: number, r: number, frozen = false, skip?: readonly number[]): number {
    let best = -1;
    let bestD = r * r;
    for (let i = 0; i < this.n; i++) {
      if (this.dist[i]! < ENTER_DIST || (frozen && !(this.stun[i]! > 0))) continue;
      if (skip && skip.includes(this.id[i]!)) continue;
      const d = (this.x[i]! - x) ** 2 + (this.y[i]! - y) ** 2;
      if (d <= bestD) {
        bestD = d;
        best = i;
      }
    }
    return best;
  }

  /** (x, y) 에서 r 칸 안에 맵에 들어온 버그가 있는가 */
  any(x: number, y: number, r: number): boolean {
    for (let i = 0; i < this.n; i++) if (this.dist[i]! >= ENTER_DIST && (this.x[i]! - x) ** 2 + (this.y[i]! - y) ** 2 <= r * r) return true;
    return false;
  }
}

/**
 * 정규표현식 줄 (x0, y0) → (x1, y1) 위의 버그 (칸 좌표). 줄을 따라 0 ~ 길이, 줄에서 half 칸 안.
 * sim.ts 는 0.45 칸 (LINE_HALF_WIDTH, 내보내지 않는 값) 으로 맞히는데, 화면은 버그를 한 상태 늦게 그려서 0.6 으로 조금 넉넉하게 본다.
 * 줄을 따라 가까운 것부터 max 개. f = 줄의 어디쯤 (0 ~ 1)
 */
export function lineMatches(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  bugs: BugList,
  max: number,
  keep?: (i: number) => boolean,
  half = 0.6,
): { ids: number[]; fr: number[] } {
  const len = Math.hypot(x1 - x0, y1 - y0);
  const found: [number, number][] = [];
  if (len > 0) {
    const ux = (x1 - x0) / len;
    const uy = (y1 - y0) / len;
    for (let i = 0; i < bugs.n; i++) {
      if (keep && !keep(i)) continue;
      const vx = bugs.x[i]! - x0;
      const vy = bugs.y[i]! - y0;
      const along = vx * ux + vy * uy;
      if (along < 0 || along > len) continue;
      if (Math.abs(vx * uy - vy * ux) > half) continue;
      found.push([along, bugs.id[i]!]);
    }
  }
  found.sort((a, b) => a[0] - b[0]);
  const top = found.slice(0, Math.max(0, max));
  return { ids: top.map((m) => m[1]), fr: top.map((m) => (len > 0 ? m[0] / len : 0)) };
}

// ── 누가 쐈나: 한 번에 온 일들을 공격 단위로 묶는다 ──

export type ShoveHit = { i: number; x: number; y: number; dx: number; dy: number; hazard: 'wall' | 'spike' | 'pit' | 'fall'; kind?: EnemyId; bounty?: number };
export type Attack =
  | { k: 'hit'; tower: TowerId; x: number; y: number; splash: number; src: Tower | null }
  | {
      k: 'ray';
      tower: 'ai' | 'regex' | 'revert';
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      src: Tower | null;
      knock?: { x1: number; y1: number; x2: number; y2: number };
    }
  /** pts: 칸 좌표 x0, y0 (도구 한가운데), x1, y1, … */
  | { k: 'chain'; pts: number[]; src: Tower | null }
  | { k: 'stun'; x: number; y: number; r: number; src: Tower | null }
  | { k: 'shove'; x: number; y: number; r: number; src: Tower | null; hits: ShoveHit[] };
/** i: 그 묶음의 첫 일이 몇 번째인지 */
export interface Planned {
  i: number;
  a: Attack;
}

/** 좌표 비교의 여유 (서버는 소수 둘째 자리로 반올림해 보낸다) */
const EPS = 0.011;
/** 장갑이 밀친 자리 · 떨어진 자리를 그 밀치기에 붙이는 여유 (칸) */
const SHOVE_SLACK = 0.35;
/** 튕기는 빔이 이어지는 최대 점 수 (튕김 10 번) */
const MAX_CHAIN_PTS = 11;

const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const same = (a: number, b: number): boolean => Math.abs(a - b) < EPS;

export function cellKey(col: number, row: number): number {
  return row * 4096 + col;
}

/** (x, y) 가 정확히 칸 한가운데면 그 칸의 도구 (kind 를 주면 그 종류일 때만). 아니면 null */
export function towerAtCenter(x: number, y: number, byCell: ReadonlyMap<number, Tower>, kind?: TowerId): Tower | null {
  if (!fin(x) || !fin(y)) return null;
  const c = Math.floor(x);
  const r = Math.floor(y);
  if (Math.abs(x - c - 0.5) >= EPS || Math.abs(y - r - 0.5) >= EPS) return null;
  const t = byCell.get(cellKey(c, r));
  return t && (kind === undefined || t.kind === kind) ? t : null;
}

/**
 * 탄이 맞은 자리 (x, y) 를 쏜 도구 짐작: 그 종류 가운데 사거리 (+0.6) 안의 가장 가까운 것.
 * 쉬고 있는 것 (busy 가 아닌 것) 을 먼저 골라서 나란히 선 두 도구가 번갈아 움찔한다. 짐작이라 그리기에만 쓴다
 */
export function shooterOf(towers: readonly Tower[], kind: TowerId, x: number, y: number, busy?: (id: number) => boolean): Tower | null {
  let best: Tower | null = null;
  let bestD = Infinity;
  let idle: Tower | null = null;
  let idleD = Infinity;
  for (const t of towers) {
    if (t.kind !== kind) continue;
    const lv = TOWERS[kind]?.levels[t.level];
    if (!lv) continue;
    const r = lv.range + 0.6;
    const d = (t.col + 0.5 - x) ** 2 + (t.row + 0.5 - y) ** 2;
    if (d > r * r) continue;
    if (d < bestD) {
      best = t;
      bestD = d;
    }
    if (d < idleD && !busy?.(t.id)) {
      idle = t;
      idleD = d;
    }
  }
  return idle ?? best;
}

/**
 * 한 번에 온 일들 → 공격 묶음. used[i] = 1 이면 그 일은 묶음에 들어갔다 (따로 그리지 않는다).
 * 모양이 틀린 일 (좌표가 수가 아님, 모르는 도구) 은 묶지 않고 그대로 둔다. 던지지 않는다
 */
export function planAttacks(events: readonly GameEvent[], towers: readonly Tower[], busy?: (id: number) => boolean): { attacks: Planned[]; used: Uint8Array } {
  const n = events.length;
  const used = new Uint8Array(n);
  const attacks: Planned[] = [];
  const byCell = new Map<number, Tower>();
  for (const t of towers) byCell.set(cellKey(t.col, t.row), t);
  // 이번 묶음에서 이미 고른 도구는 쉬지 않는 것으로 본다
  const claimed = new Set<number>();
  const isBusy = (id: number): boolean => claimed.has(id) || !!busy?.(id);
  let chain: { pts: number[]; ex: number; ey: number; last: number } | null = null;
  let prevShove = -1;
  const shoves: { x: number; y: number; r: number; hits: ShoveHit[] }[] = [];

  for (let i = 0; i < n; i++) {
    const e = events[i] as GameEvent | undefined;
    if (!e || typeof e !== 'object') continue;
    switch (e.t) {
      case 'hit': {
        if (!fin(e.x) || !fin(e.y) || !isTowerId(e.tower)) break;
        const src = shooterOf(towers, e.tower, e.x, e.y, isBusy);
        if (src) claimed.add(src.id);
        attacks.push({ i, a: { k: 'hit', tower: e.tower, x: e.x, y: e.y, splash: fin(e.splash) ? e.splash : 0, src } });
        used[i] = 1;
        break;
      }
      case 'beam': {
        if (!fin(e.x1) || !fin(e.y1) || !fin(e.x2) || !fin(e.y2) || !isTowerId(e.tower)) break;
        if (e.tower === 'lb') {
          if (chain && chain.last === i - 1 && same(e.x1, chain.ex) && same(e.y1, chain.ey)) {
            // 앞 빔이 끝난 버그에서 이어진다: 같은 튕김
            if (chain.pts.length < MAX_CHAIN_PTS * 2) chain.pts.push(e.x2, e.y2);
          } else {
            const pts = [e.x1, e.y1, e.x2, e.y2];
            chain = { pts, ex: 0, ey: 0, last: i };
            attacks.push({ i, a: { k: 'chain', pts, src: towerAtCenter(e.x1, e.y1, byCell, 'lb') } });
          }
          chain.ex = e.x2;
          chain.ey = e.y2;
          chain.last = i;
          used[i] = 1;
          break;
        }
        if (e.tower !== 'ai' && e.tower !== 'regex' && e.tower !== 'revert') break;
        const a: Extract<Attack, { k: 'ray' }> = { k: 'ray', tower: e.tower, x1: e.x1, y1: e.y1, x2: e.x2, y2: e.y2, src: towerAtCenter(e.x1, e.y1, byCell, e.tower) };
        if (e.tower === 'revert') {
          // 밀었으면 바로 뒤에 맞은 자리에서 시작하는 knock 이 온다 (면역이거나 다 밀렸으면 없다)
          for (let j = i + 1; j <= i + 3 && j < n; j++) {
            const k = events[j] as GameEvent | undefined;
            if (!k || used[j] || k.t !== 'knock' || !fin(k.x1) || !fin(k.y1) || !fin(k.x2) || !fin(k.y2)) continue;
            if (!same(k.x1, e.x2) || !same(k.y1, e.y2)) continue;
            a.knock = { x1: k.x1, y1: k.y1, x2: k.x2, y2: k.y2 };
            used[j] = 1;
            break;
          }
        }
        attacks.push({ i, a });
        used[i] = 1;
        break;
      }
      case 'stun': {
        if (!fin(e.x) || !fin(e.y) || !fin(e.r)) break;
        attacks.push({ i, a: { k: 'stun', x: e.x, y: e.y, r: e.r, src: towerAtCenter(e.x, e.y, byCell, 'freeze') } });
        used[i] = 1;
        break;
      }
      case 'shove': {
        if (!fin(e.x) || !fin(e.y) || !fin(e.r)) break;
        // 이 밀치기로 부딪힌 것들은 바로 앞에 (앞의 밀치기 뒤에) 온다
        const hits: ShoveHit[] = [];
        const reach = e.r + SHOVE_SLACK;
        for (let j = prevShove + 1; j < i; j++) {
          const sl = events[j] as GameEvent | undefined;
          if (!sl || used[j] || sl.t !== 'slam') continue;
          if (!fin(sl.x) || !fin(sl.y) || !fin(sl.dx) || !fin(sl.dy)) continue;
          if (sl.hazard !== 'wall' && sl.hazard !== 'spike' && sl.hazard !== 'pit') continue;
          if ((sl.x - e.x) ** 2 + (sl.y - e.y) ** 2 > reach * reach) continue;
          hits.push({ i: j, x: sl.x, y: sl.y, dx: sl.dx, dy: sl.dy, hazard: sl.hazard });
          used[j] = 1;
        }
        prevShove = i;
        attacks.push({ i: hits.length ? hits[0]!.i : i, a: { k: 'shove', x: e.x, y: e.y, r: e.r, src: towerAtCenter(e.x, e.y, byCell, 'force'), hits } });
        shoves.push({ x: e.x, y: e.y, r: e.r, hits });
        used[i] = 1;
        break;
      }
      case 'fall': {
        // 떨어진 버그는 같은 묶음의 뒤쪽 (버그 차례) 에 온다: 앞의 가장 늦은 밀치기 가운데 닿는 것에 붙인다
        if (!fin(e.x) || !fin(e.y) || !fin(e.dx) || !fin(e.dy)) break;
        for (let q = shoves.length - 1; q >= 0; q--) {
          const sv = shoves[q]!;
          const reach = sv.r + SHOVE_SLACK;
          if ((e.x - sv.x) ** 2 + (e.y - sv.y) ** 2 > reach * reach) continue;
          sv.hits.push({ i, x: e.x, y: e.y, dx: e.dx, dy: e.dy, hazard: 'fall', kind: e.kind, bounty: e.bounty });
          used[i] = 1;
          break;
        }
        break;
      }
      default:
        break;
    }
  }
  return { attacks, used };
}

/** 이번 묶음에서 쓰러진 자리들 [x, y, …] (칸) */
export function killPoints(events: readonly GameEvent[]): number[] {
  const out: number[] = [];
  for (const e of events) if (e && e.t === 'kill' && fin(e.x) && fin(e.y)) out.push(e.x, e.y);
  return out;
}

/** 쓰러뜨린 공격인가 (탄 · AI · revert 가 맞힌 자리, 튕김의 점이 쓰러진 자리 가까이) */
function killed(a: Attack, kills: readonly number[]): boolean {
  if (!kills.length) return false;
  if (a.k === 'hit') return nearAny(a.x, a.y, kills, KILL_SYNC);
  if (a.k === 'ray') return a.tower !== 'regex' && nearAny(a.x2, a.y2, kills, KILL_SYNC);
  if (a.k === 'chain') {
    for (let j = 2; j + 1 < a.pts.length; j += 2) if (nearAny(a.pts[j]!, a.pts[j + 1]!, kills, KILL_SYNC)) return true;
  }
  return false;
}

/**
 * 묶음을 띄울 때까지 늦출 시간 (ms). 쓰러뜨린 것은 0 (지금), 나머지는 순서대로 0 ~ 90.
 * 일이 너무 밀렸으면 앞쪽 묶음은 null (그리지 않는다)
 */
export function attackDelay(p: Planned, n: number, kills: readonly number[]): number | null {
  if (n > BACKLOG_N && p.i < n - BACKLOG_KEEP) return null;
  if (killed(p.a, kills)) return 0;
  return staggerMs(p.i, n);
}

/** 장갑 묶음: 도구 → 버그의 긴 축 방향마다 하나 (최대 3, 맞은 순서). x, y = 그 방향의 첫 버그 (칸) */
export function fistGroups(cx: number, cy: number, hits: readonly ShoveHit[]): { fx: number; fy: number; x: number; y: number }[] {
  const out: { fx: number; fy: number; x: number; y: number }[] = [];
  for (const h of hits) {
    let [fx, fy] = axisDir(h.x - cx, h.y - cy);
    if (fx === 0 && fy === 0) [fx, fy] = axisDir(h.dx, h.dy);
    if (fx === 0 && fy === 0) continue;
    if (out.some((g) => g.fx === fx && g.fy === fy)) continue;
    out.push({ fx, fy, x: h.x, y: h.y });
    if (out.length >= 3) break;
  }
  return out;
}
