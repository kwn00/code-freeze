/**
 * 공격 효과 (3.1.0 비주얼 패치) 가운데 화면(DOM)을 쓰지 않는 것: 누가 쐈는지 짐작하기, 효과를 띄울 때 나누기, 점 · 선 계산.
 * 서버는 일(이벤트)에 "어느 도구가" 를 따로 적어 보내지 않는다 (보내는 양을 늘리지 않으려고). 여기서는 이미 받은 일의 모양으로 짐작한다:
 * 빔 · 얼림 · 밀치기는 도구 칸의 한가운데서 시작하고, 튕기는 빔은 앞 빔이 끝난 곳에서 이어지고, 밀친 자리(slam)는 밀치기 바로 앞에 온다 (sim.ts).
 * 짐작은 그리기에만 쓴다. 게임 판단 · 화면의 버튼 · 서버로 보내는 것에는 쓰지 않는다.
 */
import { ENEMIES, ENTER_DIST, TILE, TOWERS, ULIMIT, isTowerId, type EnemyId, type GameEvent, type MapGeo, type Shot, type Tower, type TowerId } from '@code-freeze/shared';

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
  /** 떨어짐 · 밀쳐 쓰러짐: 장갑이 닿기 전 버티는 동안 그릴 체력 막대의 남은 몫 (막대가 없던 버그면 없음) */
  hp?: number;
  /** 떨어짐 · 밀쳐 쓰러짐: 얼어 있던 버그 (얼음 빛으로 그린다) */
  ice?: boolean;
  /** 떨어짐 · 밀쳐 쓰러짐: 사라져 있던 (반투명으로 그리던) 깨지는 테스트 */
  ghost?: boolean;
}

/**
 * 효과 종류마다 한꺼번에 살아 있을 수 있는 수. 넘치면 같은 종류 가운데 이미 보이기 시작한 가장 오래된 것을 지운다 (evictAt).
 * PAID 도장은 바운티마다 하나라 도구 수 한도 (ULIMIT) 만큼, 금화는 바운티가 많으면 도구마다 덜 띄워 한도 안에 둔다 (coinCount)
 */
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
  stamp: ULIMIT,
  debris: 24,
};

/**
 * 한도가 찬 종류에 새 효과를 넣을 때 지울 것 (fx 의 자리 번호): 같은 종류 가운데 now 전에 보이기 시작한 것 중 가장 오래된 것.
 * 아직 보이지 않은 것 (앞으로 띄울 것, 지금 막 넣은 것) 은 지우지 않는다: 그런 것만 있으면 -1 (새 효과를 넣지 않는다)
 */
export function evictAt(fx: readonly Pick<Fx, 'kind' | 'born'>[], kind: FxKind, now: number): number {
  let at = -1;
  let born = now;
  for (let i = 0; i < fx.length; i++) {
    const f = fx[i]!;
    if (f.kind === kind && f.born < born) {
      born = f.born;
      at = i;
    }
  }
  return at;
}

/**
 * 웨이브를 마치고 바운티 하나가 뿜는 금화 수: 받은 SP 에 따라 2 ~ 5 (가벼운 모양이면 반, 적어도 1).
 * 바운티가 tools 개면 모두 합쳐 금화 한도 (FX_CAPS.coin) 를 넘지 않게 도구마다 줄인다 (앞 도구의 금화가 그려지기도 전에 지워지지 않게)
 */
export function coinCount(payout: number, tools: number, lite: boolean): number {
  let n = clamp(Math.ceil(payout / 100) + 1, 2, 5);
  if (lite) n = Math.max(1, n >> 1);
  return Math.max(1, Math.min(n, Math.floor((FX_CAPS.coin ?? 40) / Math.max(1, tools))));
}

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
/** anchor + every × k (k 는 정수) 가운데 now 와 같거나 뒤인 첫 때. 늦게 만든 박자도 도구마다의 어긋남을 지킨다 */
export function phaseNext(anchor: number, every: number, now: number): number {
  if (!(every > 0) || anchor >= now) return anchor;
  return anchor + every * Math.ceil((now - anchor) / every);
}

/** 서버가 알려 주지 않는 도구의 박자 (러버덕 · 방화벽 · 커피): 다음 때, 마지막으로 탄 때, 몇 번째 */
export interface Pulse {
  next: number;
  at: number;
  n: number;
}
/** 박자를 탈 때가 됐으면 타고 (at, n, 다음 때) true */
export function tickPulse(p: Pulse, now: number, every: number): boolean {
  if (now < p.next) return false;
  p.at = now;
  p.n++;
  p.next = now + every;
  return true;
}
/** 프레임 사이가 이만큼 (ms) 넘게 벌어지면 (창을 내려 그리지 않았다) 그동안은 박자의 시계가 멈춘 것으로 본다 */
export const HOLD_GAP = 250;
/**
 * 박자의 시계는 웨이브가 흐르는 동안 (live) 만 간다. 멈춰 있던 dt (ms) 만큼 다음 때를 모두 미뤄서, 다시 움직이면 도구마다 어긋난 박자 그대로 이어진다
 * (미루지 않으면 멈춘 사이에 때가 지난 박자가 한꺼번에 타고, 그 뒤로 같은 박자로 맞물린다). 미뤘으면 true
 */
export function holdPulses(pulses: Iterable<Pulse>, dt: number, live: boolean): boolean {
  if (!(dt > 0) || (live && dt < HOLD_GAP)) return false;
  for (const p of pulses) p.next += dt;
  return true;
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

  /** 맵에 들어온 버그 가운데 (x, y) 에서 r 칸 안의 가장 가까운 것 (자리 번호, 없으면 -1). frozen: 얼어 있는 것만, kind: 그 종류만 */
  nearest(x: number, y: number, r: number, frozen = false, skip?: readonly number[] | ReadonlySet<number>, kind?: EnemyId): number {
    let best = -1;
    let bestD = r * r;
    for (let i = 0; i < this.n; i++) {
      if (this.dist[i]! < ENTER_DIST || (frozen && !(this.stun[i]! > 0)) || (kind !== undefined && this.kind[i] !== kind)) continue;
      if (skip && ('has' in skip ? skip.has(this.id[i]!) : skip.includes(this.id[i]!))) continue;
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

  /**
   * i 번째 버그의 체력 막대 (바탕 포함) 가 뒤에 그리는 버그 (i 보다 뒤, 이번 프레임에 그린 것) 그림의 칠한 칸에 덮이는가.
   * 흔들림 (1px) · 부딪힘을 뺀 자리 (x, y) 와 그림의 칠한 칸 (spanOf: 줄마다 처음 · 끝) 으로 본다. 그린 자리로 보면 버그가 흔들릴 때마다
   * 답이 바뀌어, 막대가 불꽃 · 효과 아래 (버그 사이) 와 맨 위를 오가며 깜빡인다. grow: 막대 네모를 이만큼 (논리 픽셀) 넓혀 본다
   */
  barCovered(i: number, spanOf: (kind: EnemyId) => ArrayLike<number> | undefined, grow = 0): boolean {
    const bw = barWidth(this.w[i]!);
    const bx = this.x[i]! * TILE - bw / 2 - 1 - grow;
    const by = this.y[i]! * TILE + this.h[i]! / 2 - grow;
    const w = bw + 2 + grow * 2;
    const h = 4 + grow * 2;
    for (let j = i + 1; j < this.n; j++) {
      if (Number.isNaN(this.gx[j]!)) continue;
      const left = this.x[j]! * TILE - this.w[j]! / 2;
      const top = this.y[j]! * TILE - this.h[j]! / 2;
      if (left >= bx + w || top >= by + h || left + this.w[j]! <= bx || top + this.h[j]! <= by) continue;
      const sp = spanOf(this.kind[j]!);
      if (!sp || spansHit(sp, left, top, bx, by, w, h)) return true;
    }
    return false;
  }
}

/** 지난 상태에 있다가 새 상태에서 빠진 버그 (view.ts 가 모은다): 종류, 지난 상태의 길 위 거리 (보간하지 않은 서버 값), 얼어 있었는가 */
export interface Gone {
  kind: EnemyId;
  dist: number;
  stun: boolean;
}

/** 길 위의 점 (칸 좌표, 칸 가운데가 정수 + 0.5) → 길 위 거리. 가장 가까운 구간에 내려 본다 (일의 x, y 는 서버가 길 위 거리로 만든 점) */
export function distOnPath(geo: MapGeo, x: number, y: number): number {
  let best = Infinity;
  let out = 0;
  for (let i = 1; i < geo.path.length; i++) {
    const [ax, ay] = geo.path[i - 1]!;
    const [bx, by] = geo.path[i]!;
    const dx = bx - ax;
    const dy = by - ay;
    const px = x - 0.5 - ax;
    const py = y - 0.5 - ay;
    const len2 = dx * dx + dy * dy;
    const k = len2 === 0 ? 0 : clamp((px * dx + py * dy) / len2, 0, 1);
    const d = (px - dx * k) ** 2 + (py - dy * k) ** 2;
    if (d < best - 1e-9) {
      best = d;
      out = geo.seg[i - 1]! + k * (geo.seg[i]! - geo.seg[i - 1]!);
    }
  }
  return out;
}

/** 언 버그는 움직이지 않으므로 지난 상태의 자리와 이만큼 (칸) 안에서만 짝짓는다 */
export const FROZEN_MATCH = 0.1;
/** 걷는 버그가 일보다 앞에 있어도 되는 만큼 (칸. 숫자 반올림 · 뒤로 밀림의 끝자락) */
export const MATCH_BEHIND = 0.15;
/** 한 종류에서 짝을 고를 버그가 이보다 많으면 모든 짝을 견주지 않고 가까운 짝부터 */
const MATCH_EXACT = 10;

/** 걷는 버그가 지난 상태 뒤 다음 상태까지 갈 수 있는 길 (칸): 상태 한 번 = 0.1초 × 빠르기, 화난 레이스 컨디션까지 넉넉히 */
export function matchWindow(kind: EnemyId, speed: number): number {
  const d = ENEMIES[kind];
  return 0.15 + d.speed * (d.enrage ?? 1) * 0.1 * Math.max(1, speed) * 1.25;
}

/**
 * 이번에 받은 쓰러짐 · 떨어짐 (kill · fall) 마다 어느 버그였는지 짐작한다 (일에는 버그 id 가 없다). 결과: 일 번호 → 버그 id (모르면 -1).
 * - 후보는 지난 상태에 있다가 새 상태에서 빠진 같은 종류의 버그 (gone). 자리는 보간하지 않은 지난 상태의 길 위 거리다.
 * - 버그는 지난 상태 뒤 몇 틱을 더 걸은 뒤에 쓰러지므로, 걷는 버그의 일은 그 자리보다 길 앞쪽 (0 ~ matchWindow) 에 있다.
 *   언 버그는 움직이지 않으므로 거의 그 자리 (FROZEN_MATCH) 에서만.
 * - 한 버그를 두 일이 같이 쓰지 않고, 앞선 거리의 제곱의 합이 가장 작은 짝을 고른다. 같은 틱에 같이 밀린 버그들은 똑같이 앞서 있으므로
 *   가까운 짝부터 고르면 (앞 버그 자리에 뒤 일이 더 가깝다) 한 칸씩 밀려 짝지어진다.
 * 짐작이라 그리기에만 쓴다
 */
export function matchRemoved(events: readonly GameEvent[], gone: ReadonlyMap<number, Gone>, geo: MapGeo, speed: number): number[] {
  const out = new Array<number>(events.length).fill(-1);
  if (!gone.size) return out;
  const byKind = new Map<EnemyId, number[]>();
  for (let k = 0; k < events.length; k++) {
    const e = events[k]!;
    if (e.t !== 'kill' && e.t !== 'fall') continue;
    const ks = byKind.get(e.kind);
    if (ks) ks.push(k);
    else byKind.set(e.kind, [k]);
  }
  for (const [kind, ks] of byKind) {
    const win = matchWindow(kind, speed);
    const ids: number[] = [];
    const cd: number[] = [];
    const cs: boolean[] = [];
    for (const [id, g] of gone) {
      if (g.kind !== kind) continue;
      ids.push(id);
      cd.push(g.dist);
      cs.push(g.stun);
    }
    if (!ids.length) continue;
    const ed = ks.map((k) => {
      const e = events[k] as { x: number; y: number };
      return distOnPath(geo, e.x, e.y);
    });
    const cost = (a: number, b: number): number => {
      const g = ed[a]! - cd[b]!;
      if (cs[b] ? Math.abs(g) > FROZEN_MATCH : g < -MATCH_BEHIND || g > win) return Infinity;
      return g * g;
    };
    // 어느 일과도 짝이 될 수 없는 버그는 뺀다
    const use: number[] = [];
    for (let b = 0; b < ids.length; b++) if (ks.some((_, a) => cost(a, b) < Infinity)) use.push(b);
    if (!use.length) continue;
    if (use.length <= MATCH_EXACT) {
      // 쓴 버그 묶음 (비트) 마다 가장 작은 합. 짝이 없는 일은 어느 짝보다 비싸게 친다
      const miss = win * win + 1;
      const full = 1 << use.length;
      let dp = new Float64Array(full).fill(Infinity);
      dp[0] = 0;
      const pick: Int8Array[] = [];
      for (let a = 0; a < ks.length; a++) {
        const nx = new Float64Array(full).fill(Infinity);
        const ch = new Int8Array(full).fill(-2);
        for (let m = 0; m < full; m++) {
          const v = dp[m]!;
          if (v === Infinity) continue;
          if (v + miss < nx[m]!) {
            nx[m] = v + miss;
            ch[m] = -1;
          }
          for (let b = 0; b < use.length; b++) {
            if (m & (1 << b)) continue;
            const c = cost(a, use[b]!);
            if (c === Infinity) continue;
            const m2 = m | (1 << b);
            if (v + c < nx[m2]!) {
              nx[m2] = v + c;
              ch[m2] = b;
            }
          }
        }
        dp = nx;
        pick.push(ch);
      }
      let m = 0;
      for (let x = 1; x < full; x++) if (dp[x]! < dp[m]!) m = x;
      for (let a = ks.length - 1; a >= 0; a--) {
        const b = pick[a]![m]!;
        if (b < 0) continue;
        out[ks[a]!] = ids[use[b]!]!;
        m &= ~(1 << b);
      }
    } else {
      // 많으면 가까운 짝부터 (드물다: 한 상태에 같은 종류가 열 넘게 함께 쓰러질 때)
      const pairs: [number, number, number][] = [];
      for (let a = 0; a < ks.length; a++) for (const b of use) {
        const c = cost(a, b);
        if (c < Infinity) pairs.push([c, a, b]);
      }
      pairs.sort((p, q) => p[0] - q[0] || p[1] - q[1] || p[2] - q[2]);
      const taken = new Set<number>();
      for (const [, a, b] of pairs) {
        if (out[ks[a]!] !== -1 || taken.has(b)) continue;
        out[ks[a]!] = ids[b]!;
        taken.add(b);
      }
    }
  }
  return out;
}

/** 체력 막대의 폭 (논리 픽셀, 바탕 빼고): 그림 폭의 0.9, 적어도 10 */
export function barWidth(w: number): number {
  return Math.max(10, Math.round(w * 0.9));
}

/** 글자 격자 그림의 줄마다 칠한 칸의 처음과 끝 [x0, x1, x0, x1, …] (끝 포함. 빈 줄은 1, 0). painted: 칠하는 글자인가 */
export function rowSpans(rows: readonly string[], painted: (ch: string) => boolean): Int16Array {
  const out = new Int16Array(rows.length * 2);
  rows.forEach((r, y) => {
    let a = -1;
    let b = -1;
    for (let x = 0; x < r.length; x++) {
      if (!painted(r[x]!)) continue;
      if (a < 0) a = x;
      b = x;
    }
    out[y * 2] = a < 0 ? 1 : a;
    out[y * 2 + 1] = a < 0 ? 0 : b;
  });
  return out;
}

/** 왼쪽 위가 (left, top) 인 그림 (줄마다 칠한 칸 spans) 의 칠한 칸이 네모 (x, y, w, h) 에 겹치는가. 모두 논리 픽셀 */
export function spansHit(spans: ArrayLike<number>, left: number, top: number, x: number, y: number, w: number, h: number): boolean {
  const rows = spans.length >> 1;
  // 그림의 줄 r 은 top + r ~ top + r + 1: 네모의 세로 범위에 걸치는 줄만 본다
  const r0 = Math.max(0, Math.floor(y - top));
  const r1 = Math.min(rows - 1, Math.ceil(y + h - top) - 1);
  for (let r = r0; r <= r1; r++) {
    const a = spans[r * 2]!;
    const b = spans[r * 2 + 1]!;
    if (a <= b && left + a < x + w && left + b + 1 > x) return true;
  }
  return false;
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
/** 밀쳐 부딪혀 쓰러진 버그 (그 부딪힘 자리의 kill). hit: 그 부딪힘이 hits 의 몇 번째인지 */
export type ShoveKill = { i: number; hit: number; x: number; y: number; kind: EnemyId; bounty: number };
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
  | { k: 'shove'; x: number; y: number; r: number; src: Tower | null; hits: ShoveHit[]; kills: ShoveKill[] };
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

// ── 막 나간 탄: console.log · 테스트는 쏠 때 움찔한다 ──

/** 막 나간 탄으로 보는, 쏜 도구 한가운데서의 거리 (칸). 탄은 한 틱에 SHOT_STEP 칸 가므로 두 틱 안에 나간 것 (×1 이면 상태는 세 틱마다 온다) */
export const SHOT_NEAR = 0.65;
/** 탄이 한 틱에 가는 거리 (칸): sim 의 SHOT_SPEED 9 / TICK_HZ 30 */
export const SHOT_STEP = 0.3;
/** 쏜 도구 한가운데에서 탄까지의 거리가 SHOT_STEP 의 정수 배에서 벗어나도 되는 만큼 (좌표 반올림 · 버그를 따라 꺾임은 0.01 칸 안) */
const STEP_SLACK = 0.02;
/** 본 탄이 닿기 (hit) 를 기다리는 시간 (ms). 넘으면 잊는다 (웨이브가 끝나 탄이 사라졌다 등) */
export const SHOT_WAIT = 1000;
/** 맞은 자리가 본 탄의 나간 쪽 줄에서 이만큼 (칸) 안이면 그 탄이 닿은 것 (탄은 움직이는 버그를 따라가므로 넉넉하게) */
const SHOT_LANE = 1;

/** 탄을 쏘는 도구 가운데 쏠 때 움찔하는 것 (console.log · 테스트) */
function shotTell(kind: TowerId): boolean {
  return TOWERS[kind]?.attack === 'shot' && TELLS[kind] !== undefined;
}

/**
 * 한가운데에서 거리의 제곱이 d2 인 도구가 그 탄을 쏘았을 수 있는가: 탄은 도구 한가운데에서 나가 틱마다 SHOT_STEP 씩 가므로
 * 쏜 도구에서의 거리는 SHOT_STEP 의 정수 배 (1 이상) 다. 옆 도구 위를 지나가는 탄은 대개 그렇지 않다
 */
function stepsAway(d2: number): boolean {
  const d = Math.sqrt(d2);
  const k = Math.round(d / SHOT_STEP);
  return k >= 1 && Math.abs(d - k * SHOT_STEP) <= STEP_SLACK;
}

/**
 * 탄 (console.log · 테스트) 을 쏜 도구를 쏠 때 움찔하게 한다. 맞은 일 (hit) 은 탄이 닿을 때 와서 탄이 나간 때보다 0.25 ~ 0.35초 늦다.
 * 탄에는 id 가 없어서 상태마다 탄 목록을 비교한다: 지난 상태에 없던 탄이 같은 종류 도구의 SHOT_NEAR 안에 있고
 * 그 도구 한가운데에서의 거리가 SHOT_STEP 의 정수 배이면 그 도구가 막 쏜 것 (옆 도구가 쏜 탄이 지나가는 것은 빼려고).
 * 그렇게 본 탄이 닿으면 (landed) 다시 움찔하지 않고, 보지 못한 탄 (빠르면 대개 두 상태 사이에 나가서 닿는다) 만 닿을 때 움찔한다.
 * 짐작이라 그리기에만 쓴다
 */
export class ShotWatch {
  /** 지난 상태의 탄 (종류, 칸 x, y) */
  private pk: TowerId[] = [];
  private px: number[] = [];
  private py: number[] = [];
  /** 본 탄: 쏜 도구 id, 종류, 도구 한가운데 (칸), 나간 쪽 단위 벡터, 본 때 */
  private fly: { id: number; kind: TowerId; cx: number; cy: number; ux: number; uy: number; at: number }[] = [];

  /** 날아가는 것으로 기억하는 탄 수 */
  get flying(): number {
    return this.fly.length;
  }

  /**
   * 이번 프레임의 탄 목록. 새 상태면 막 쏜 도구들을 돌려준다 (같은 상태면, 또는 막 쏜 것이 없으면 빈 배열).
   * 같은 탄 근처에 같은 종류 도구가 둘이면 움찔하고 있지 않은 (busy 가 아닌) 것, 그다음 가까운 것
   */
  update(shots: readonly Pick<Shot, 'tower' | 'x' | 'y'>[], towers: readonly Tower[], now: number, busy?: (id: number) => boolean): Tower[] {
    if (this.unchanged(shots)) return [];
    this.expire(now);
    const out: Tower[] = [];
    for (const sh of shots) {
      if (!shotTell(sh.tower) || !fin(sh.x) || !fin(sh.y) || this.was(sh)) continue;
      let best: Tower | null = null;
      let bestD = SHOT_NEAR * SHOT_NEAR;
      let idle: Tower | null = null;
      let idleD = bestD;
      for (const t of towers) {
        if (t.kind !== sh.tower) continue;
        const d = (t.col + 0.5 - sh.x) ** 2 + (t.row + 0.5 - sh.y) ** 2;
        // 옆 도구 위를 지나가는 탄 (거리가 틱마다 가는 거리의 정수 배가 아니다) 은 그 도구가 쏜 것이 아니다
        if (d > SHOT_NEAR * SHOT_NEAR || !stepsAway(d)) continue;
        if (d <= bestD) {
          best = t;
          bestD = d;
        }
        if (d <= idleD && !busy?.(t.id) && !out.includes(t)) {
          idle = t;
          idleD = d;
        }
      }
      const t = idle ?? best;
      if (!t) continue;
      const cx = t.col + 0.5;
      const cy = t.row + 0.5;
      const l = Math.hypot(sh.x - cx, sh.y - cy);
      // 도구 한가운데에 있는 탄은 나간 쪽을 모른다: 닿은 자리의 쪽은 보지 않는다
      this.fly.push({ id: t.id, kind: t.kind, cx, cy, ux: l > 0 ? (sh.x - cx) / l : 0, uy: l > 0 ? (sh.y - cy) / l : 0, at: now });
      if (!out.includes(t)) out.push(t);
    }
    this.remember(shots);
    return out;
  }

  /**
   * 탄이 (x, y) 에 닿았다 (hit). 본 탄이면 (같은 종류, 그 도구에서 나간 쪽 줄 위) 그 탄을 잊고 그 도구 id 를, 아니면 -1.
   * 여럿이면 줄에 가장 가까운 것
   */
  landed(kind: TowerId, x: number, y: number, now: number): number {
    this.expire(now);
    let best = -1;
    let bestOff = 0;
    for (let j = 0; j < this.fly.length; j++) {
      const f = this.fly[j]!;
      if (f.kind !== kind) continue;
      const vx = x - f.cx;
      const vy = y - f.cy;
      let off = 0;
      if (f.ux !== 0 || f.uy !== 0) {
        if (vx * f.ux + vy * f.uy <= 0) continue;
        off = Math.abs(vx * f.uy - vy * f.ux);
      }
      if (off > SHOT_LANE) continue;
      if (best < 0 || off < bestOff) {
        best = j;
        bestOff = off;
      }
    }
    if (best < 0) return -1;
    const [f] = this.fly.splice(best, 1);
    return f!.id;
  }

  /**
   * 판이 멈춘 동안 (멈춤 · 창을 내림: holdPulses 가 박자를 미룬 dt ms) 은 탄도 서 있으므로 기다리는 시계도 멈춘다.
   * 미루지 않으면 1초 넘게 멈췄다 다시 움직여 닿은 탄을 잊어서 (SHOT_WAIT), 쏠 때 움찔한 도구가 닿을 때 또 움찔한다
   */
  hold(dt: number): void {
    if (!(dt > 0)) return;
    for (const f of this.fly) f.at += dt;
  }

  private expire(now: number): void {
    let w = 0;
    for (const f of this.fly) if (now - f.at <= SHOT_WAIT) this.fly[w++] = f;
    this.fly.length = w;
  }

  /** 지난 상태의 탄 목록과 똑같은가 (상태가 오지 않은 프레임: 화면 상태는 프레임마다 새로 만들어진다) */
  private unchanged(shots: readonly Pick<Shot, 'tower' | 'x' | 'y'>[]): boolean {
    if (shots.length !== this.pk.length) return false;
    for (let i = 0; i < shots.length; i++) {
      const sh = shots[i]!;
      if (sh.tower !== this.pk[i] || sh.x !== this.px[i] || sh.y !== this.py[i]) return false;
    }
    return true;
  }

  /** 지난 상태에도 같은 자리에 같은 종류의 탄이 있었는가 (움직이지 않은 탄은 막 나간 것이 아니다) */
  private was(sh: Pick<Shot, 'tower' | 'x' | 'y'>): boolean {
    for (let i = 0; i < this.pk.length; i++) if (this.pk[i] === sh.tower && same(this.px[i]!, sh.x) && same(this.py[i]!, sh.y)) return true;
    return false;
  }

  private remember(shots: readonly Pick<Shot, 'tower' | 'x' | 'y'>[]): void {
    this.pk.length = 0;
    this.px.length = 0;
    this.py.length = 0;
    for (const sh of shots) {
      this.pk.push(sh.tower);
      this.px.push(sh.x);
      this.py.push(sh.y);
    }
  }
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
  const shoves: { x: number; y: number; r: number; hits: ShoveHit[]; kills: ShoveKill[] }[] = [];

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
        const kills: ShoveKill[] = [];
        attacks.push({ i: hits.length ? hits[0]!.i : i, a: { k: 'shove', x: e.x, y: e.y, r: e.r, src: towerAtCenter(e.x, e.y, byCell, 'force'), hits, kills } });
        shoves.push({ x: e.x, y: e.y, r: e.r, hits, kills });
        used[i] = 1;
        break;
      }
      case 'fall': {
        // 떨어진 버그는 같은 묶음의 뒤쪽 (버그 차례) 에 온다: 앞의 가장 늦은 밀치기 가운데 닿고, 그 도구에서 멀어지는 쪽으로 민 것에 붙인다
        // (sim.ts shoveOne 은 늘 도구 반대쪽으로 민다: (버그 - 도구) · (dx, dy) > 0. 겹친 두 도구 가운데 맞는 쪽의 장갑이 나간다)
        if (!fin(e.x) || !fin(e.y) || !fin(e.dx) || !fin(e.dy)) break;
        for (let q = shoves.length - 1; q >= 0; q--) {
          const sv = shoves[q]!;
          const reach = sv.r + SHOVE_SLACK;
          if ((e.x - sv.x) ** 2 + (e.y - sv.y) ** 2 > reach * reach) continue;
          if ((e.x - sv.x) * e.dx + (e.y - sv.y) * e.dy <= 0) continue;
          sv.hits.push({ i, x: e.x, y: e.y, dx: e.dx, dy: e.dy, hazard: 'fall', kind: e.kind, bounty: e.bounty });
          used[i] = 1;
          break;
        }
        break;
      }
      case 'kill': {
        // 밀쳐 부딪힌 자리에서 쓰러졌다 (가시 · 벽): 같은 틱이라 버그는 아직 걷지 않아 자리가 같다. 그 밀치기에 붙여
        // 장갑이 닿을 때 터지게 한다 (떨어짐처럼). 다른 쓰러짐은 그대로 둔다
        if (!fin(e.x) || !fin(e.y)) break;
        for (let q = shoves.length - 1; q >= 0; q--) {
          const sv = shoves[q]!;
          let h = -1;
          for (let j = 0; j < sv.hits.length && h < 0; j++) {
            const s = sv.hits[j]!;
            if (s.hazard !== 'fall' && same(s.x, e.x) && same(s.y, e.y) && !sv.kills.some((k) => k.hit === j)) h = j;
          }
          if (h < 0) continue;
          sv.kills.push({ i, hit: h, x: e.x, y: e.y, kind: e.kind, bounty: fin(e.bounty) ? e.bounty : 0 });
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

/** 쓰러뜨린 공격인가 (탄 · AI · revert 가 맞힌 자리, 튕김의 점, 밀쳐 부딪힌 자리가 쓰러진 자리 가까이) */
function killed(a: Attack, kills: readonly number[]): boolean {
  if (a.k === 'shove' && a.kills.length) return true;
  if (!kills.length) return false;
  if (a.k === 'hit') return nearAny(a.x, a.y, kills, KILL_SYNC);
  if (a.k === 'ray') return a.tower !== 'regex' && nearAny(a.x2, a.y2, kills, KILL_SYNC);
  if (a.k === 'chain') {
    for (let j = 2; j + 1 < a.pts.length; j += 2) if (nearAny(a.pts[j]!, a.pts[j + 1]!, kills, KILL_SYNC)) return true;
  }
  if (a.k === 'shove') {
    // 떨어짐은 버티는 시간 (hold) 이 있어 늦춰도 된다. 부딪힘으로 쓰러졌으면 장갑이 늦지 않게
    for (const h of a.hits) if (h.hazard !== 'fall' && nearAny(h.x, h.y, kills, KILL_SYNC)) return true;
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

/**
 * 너무 밀려 그리지 않는 묶음 (attackDelay 가 null) 에 붙어 있던 쓰러짐 · 떨어짐. 이 일들은 묶음에 들어가 (used) 따로 그리지 않으므로,
 * 묶음을 버려도 받은 돈 (+N) 은 지금 띄운다 (묶이지 않은 쓰러짐처럼). kill: 밀쳐 부딪혀 쓰러짐 (터짐도 띄운다) / 낭떠러지로 떨어짐
 */
export function droppedRewards(a: Attack): { x: number; y: number; bounty: number; kill: boolean }[] {
  const out: { x: number; y: number; bounty: number; kill: boolean }[] = [];
  if (a.k !== 'shove') return out;
  for (const k of a.kills) out.push({ x: k.x, y: k.y, bounty: k.bounty, kill: true });
  for (const h of a.hits) if (h.hazard === 'fall') out.push({ x: h.x, y: h.y, bounty: fin(h.bounty) ? h.bounty : 0, kill: false });
  return out;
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
