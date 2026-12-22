/**
 * 캔버스 그리기. 맵(9×13 칸)을 정수 배율로 키워서 픽셀이 뭉개지지 않게 한다.
 * 논리 좌표: 칸 하나 = TILE(16) 픽셀. 화면 좌표 = 논리 × scale + 여백.
 * 3.1.0: 도구마다 다른 공격 모양. 누가 쐈는지 짐작 · 시간 나누기는 attackfx.ts, 효과 그림은 fxdraw.ts 에 있고 여기서는 언제 무엇을 띄울지 정한다.
 * 그리는 순서: 바닥 → (바닥 층 효과) → 도구 → (도구 위 효과) → 버그와 버그 표시 → 탄 → (버그 위 효과) → 체력 막대 → 글자
 */
import { COLS, ENEMIES, ENEMY_IDS, MAPS, ROWS, TILE, TOWERS, isLegend, type Cell, type Enemy, type EnemyId, type Shot, type Tower, type TowerId } from '@code-freeze/shared';
import { DEFAULT_MAP, enemyPos, mapGeo, type GameEvent, type MapId, type State } from '@code-freeze/shared';
import { ENEMY_ART, FIRE_TOP, PAL, tierColor, towerColor } from './art';
import {
  AIR,
  BURST_MS,
  BugCache,
  COFFEE_EVERY,
  DUCK_EVERY,
  FX_CAPS,
  GROUND,
  MID,
  ShotWatch,
  TELLS,
  TEXT,
  attackDelay,
  axisDir,
  barWidth,
  clamp,
  coffeeFirst,
  coinCount,
  droppedRewards,
  easeOut,
  evictAt,
  firewallEvery,
  fistGroups,
  flickerOn,
  glintOn,
  hash,
  holdPulses,
  isLite,
  killPoints,
  lastLookOf,
  lifeMs,
  lifeScale,
  nextPick,
  phaseNext,
  planAttacks,
  rowSpans,
  spokeAt,
  tellFrame,
  tellShift,
  tickPulse,
  type Attack,
  type Fx,
  type FxKind,
  type Pulse,
  type ShoveHit,
} from './attackfx';
import { Pen, RIPPLE_GAP, RIPPLE_MS, paintFlames, paintFx, paintIce, paintIceAt, paintRipple, paintWakes, ring, type PaintCtx } from './fxdraw';
import { buffedBy, payoutOf } from './kit';
import type { Sprites } from './sprites';
import type { ViewState } from './view';

const C = {
  base: '#1e1e2e',
  tile: '#212133',
  dot: '#2a2a3d',
  glyph: '#33354d',
  path: '#181825',
  pathEdge: '#313244',
  pathMark: '#45475a',
  ok: 'rgba(166, 227, 161, 0.25)',
  bad: 'rgba(243, 139, 168, 0.25)',
  range: 'rgba(137, 220, 235, 0.12)',
  rangeEdge: 'rgba(137, 220, 235, 0.6)',
  hpBack: '#11111b',
  hp: '#a6e3a1',
  hpLow: '#f38ba8',
  /** 고리 맵 메모리 눈금이 반을 넘었을 때 (PAL.y). 4.0.0 */
  memMid: '#f9e2af',
  text: '#cdd6f4',
};

/** 낭떠러지 색: art.ts 의 PAL (k, n, m, d) 과 style.css 의 :root (--panel, --bg-2) */
const PIT = {
  void: '#11111b',
  speck: '#313244',
  lip: '#7f849c',
  wall: '#585b70',
  wall2: '#45475a',
  wall3: '#181825',
  edge: '#585b70',
};

const GLYPHS = ['{ }', '</>', '//', ';', '=>', '0x', '[]', '&&', '()', '#!', '::', '!='];

/** 밀쳐져 부딪힌 버그가 그 쪽으로 잠깐 밀렸다 돌아온다 (낭떠러지에서 버티면 휘청인다) */
interface Bump {
  x: number;
  y: number;
  dx: number;
  dy: number;
  wobble: boolean;
  born: number;
  life: number;
  /** 처음 그릴 때 가장 가까운 버그로 정한다 */
  id?: number;
}

/** 효과 수 한도: 많이 밀치고 부딪혀도 그리기가 느려지지 않게 (넘치면 오래된 것부터 버린다) */
const MAX_FX = 300;
const MAX_BUMPS = 64;
/** consume 밖의 evNow */
const NO_EVENTS: readonly GameEvent[] = [];

/** 빔 색 (타워마다). 3.1.0 부터 도구마다 따로 그리고, 짐작하지 못한 빔에만 쓴다 */
const BEAM: Partial<Record<TowerId, string>> = { regex: '#cba6f7', lb: '#94e2d5', revert: '#f9e2af', cicd: '#fab387', observ: '#a6e3a1' };

/** 3.0.0 까지의 효과가 그려지는 층 */
const OLD_LAYER: Partial<Record<FxKind, number>> = { knock: GROUND, beam: MID, text: TEXT };

/** npm install 상자가 떨어지는 시간 (ms). 닿을 때까지 그 칸의 도구를 그리지 않는다 */
const DROP_MS = 260;
/** git merge 빛줄기가 날아가는 시간 (ms) */
const STREAK_MS = 200;

/** 글자의 바닥선이 올라갈 수 있는 가장 위 (칸): 글자 높이만큼 맵 안 */
const TEXT_TOP = 0.42;

/** 커피를 받은 도구가 떨리는 모양 (50ms 마다, 논리 픽셀) */
const JITTER = [1, -1, 1, 0];
/** 방화벽 불 고리의 세 색 (돌아가며) */
const FIRE_RING = [PAL.o!, PAL.y!, PAL.O!];

/** 도구가 움찔하는 중 (공격 · 박자). at 부터 len ms 동안. dx, dy: 장갑이 나간 쪽 */
interface Tell {
  at: number;
  len: number;
  dx: number;
  dy: number;
}

/**
 * 얼어 있다고 온 버그 (논리 픽셀 x, y) 가 아직 얼어 보이면 안 되는가: 막 터진 눈송이 (bursts: x, y, 사거리, ×1 시간 …) 의
 * 사거리 안인데 갈래 끝이 아직 닿지 않았다
 */
function iceWait(bursts: readonly number[], x: number, y: number): boolean {
  for (let j = 0; j + 3 < bursts.length; j += 4) {
    const R = bursts[j + 2]!;
    const d = Math.hypot(x - bursts[j]!, y - bursts[j + 1]!);
    if (d <= R + 6 && bursts[j + 3]! < spokeAt(d - 3, R)) return true;
  }
  return false;
}

/** 러버덕 "?" 를 놓아 볼 자리 (오리 한가운데에서, 논리 픽셀): 오른쪽 위, 왼쪽 위, 오른쪽, 왼쪽 */
const QUACK_SPOTS: readonly (readonly [number, number])[] = [
  [5, -11],
  [-5, -11],
  [11, -2],
  [-11, -2],
];

/**
 * 러버덕 "?" (5×7) 의 가운데 (논리 픽셀). 버그가 걷는 길 칸과 맵 밖을 피한다
 * (길 위면 버그 그림과 체력 막대에 가려 "?" 의 점이 안 보인다). 모두 길이면 오리 머리 위
 */
function quackSpot(map: MapId, cx: number, cy: number): [number, number] {
  const { tiles } = mapGeo(map);
  const free = (x: number, y: number): boolean => {
    const c = Math.floor(x / TILE);
    const r = Math.floor(y / TILE);
    return c >= 0 && r >= 0 && c < COLS && r < ROWS && !tiles.has(`${c},${r}`);
  };
  for (const [dx, dy] of QUACK_SPOTS) {
    const x = cx + dx;
    const y = cy + dy;
    // 위쪽은 떠오르는 2 픽셀까지 본다
    if (free(x - 3, y - 6) && free(x + 3, y - 6) && free(x - 3, y + 4) && free(x + 3, y + 4)) return [x, y];
  }
  return [cx + 4, Math.max(4, cy - 6)];
}

const byDist = (a: Enemy, b: Enemy): number => a.dist - b.dist;
const byRow = (a: Tower, b: Tower): number => a.row - b.row;

/**
 * 마우스가 올라간 칸 미리보기: kind 가 없으면 npm install (상자), 있으면 git mv (그 도구 · ★ 를 옮겨 놓은 모양과 사거리)
 */
export interface Preview {
  col: number;
  row: number;
  ok: boolean;
  kind?: TowerId;
  level?: number;
}

/** 그릴 때 화면이 함께 넘기는 것 (서버 상태 밖의, 화면에서만 쓰는 표시) */
export interface DrawOpts {
  preview: Preview | null;
  selected: number | null;
  /** 밀치는 도구가 버그를 밀어 넣을 낭떠러지 · 가시 칸 ("col,row" → 종류). shove.ts */
  hints?: ReadonlyMap<string, 'pit' | 'spike'> | null;
  /** 밀치는 도구를 옮기는 동안, 낭떠러지 · 가시를 쓸 수 있는 빈칸 (점선 네모) */
  spots?: ReadonlySet<string> | null;
  /** 합칠 짝이 있는 도구들: 늘 은은하게 표시한다 (3.0.0) */
  paired?: ReadonlySet<number> | null;
  /** 합칠 짝을 고르는 중: 누를 수 있는 짝들을 뚜렷하게 (3.0.0) */
  partners?: ReadonlySet<number> | null;
  /** 고른 커피 머신이 빠르게 해 주는 도구들 (3.0.0) */
  buffed?: ReadonlySet<number> | null;
  /** npm install 을 칸 없이 누르면 깔리는 다음 자리 (점선. 깔 수 있을 때만) */
  next?: Cell | null;
}

export class Renderer {
  readonly ctx: CanvasRenderingContext2D;
  scale = 2;
  ox = 0;
  oy = 0;
  private fx: Fx[] = [];
  /** 효과 종류마다 지금 몇 개 (FX_CAPS) */
  private fam = new Map<FxKind, number>();
  private bumps: Bump[] = [];
  private bumpOf = new Map<number, Bump>();
  /** 도구 id → 움찔 (3.1.0. 2.2.0 의 "장갑이 앞으로 나간다" 를 대신한다) */
  private tells = new Map<number, Tell>();
  /** 도구 id → 화면이 타는 박자 (러버덕 · 방화벽 · 커피) */
  private pulses = new Map<number, Pulse>();
  /** 도구 id → 커피 잔이 닿는 시각 (잠깐 떨고 김이 난다) */
  private jitter = new Map<number, number>();
  /** 박자의 시계를 마지막으로 본 때 (멈춘 동안 · 그리지 않은 동안은 박자를 미룬다) */
  private clockAt = 0;
  /** 막 나간 탄 (console.log · 테스트): 쏠 때 움찔하고, 그 탄이 닿을 때는 다시 움찔하지 않는다 */
  private shots = new ShotWatch();
  /** 지금 (consume · draw 가 시작할 때): 효과 한도에서 아직 보이지 않은 것을 지우지 않으려고 */
  private now = 0;
  /** 도구가 지금 (this.now) 움찔하는 중인가 (프레임마다 함수를 새로 만들지 않게 한 번) */
  private readonly busyNow = (id: number): boolean => this.busy(id, this.now);
  /** 지금 둘레에 버그가 있는 오라 도구 (러버덕 · 방화벽) */
  private active = new Set<number>();
  /** npm install 상자가 아직 떨어지는 칸 ("col,row" → 닿는 시각): 닿을 때까지 그 칸의 도구를 그리지 않는다 (3.0.0) */
  private arriving = new Map<string, number>();
  /** 이번 프레임의 버그 자리 (멀리 간 순서) */
  private bugs = new BugCache();
  private ens: Enemy[] = [];
  /** 지금 consume 하는 일들 (lastLook 이 일 번호로 버그 id 를 읽는다). consume 밖에서는 비어 있다 */
  private evNow: readonly GameEvent[] = NO_EVENTS;
  private towersByRow: Tower[] = [];
  /** 체력 막대 (캔버스 픽셀 x, y, 폭(논리), 남은 몫, 버그 자리 번호, 뒤에 그린 버그에 덮이면 1) × 막대 */
  private bars: number[] = [];
  /** 이번 프레임에 그릴 버그 그림 (버그 자리 번호마다. 맵 밖이면 null) */
  private bugImgs: (HTMLCanvasElement | null)[] = [];
  /** 버그 그림마다 줄마다 칠한 칸 (체력 막대가 뒤 버그에 덮이는지 볼 때) */
  private readonly spans = Object.fromEntries(ENEMY_IDS.map((k) => [k, rowSpans(ENEMY_ART[k], (ch) => !!PAL[ch])])) as Record<EnemyId, Int16Array>;
  private readonly spanOf = (k: EnemyId): Int16Array | undefined => this.spans[k];
  /** 지난 프레임에 막대가 뒤 버그에 덮였던 버그 id (그리고 이번 프레임 것을 모을 곳. 프레임마다 맞바꾼다) */
  private barIn = new Set<number>();
  private barNext = new Set<number>();
  /** 이번 프레임에 갈래가 퍼지는 중인 눈송이 (논리 픽셀 x, y, 사거리, ×1 시간) × 눈송이 */
  private burstBuf: number[] = [];
  /** 지난 프레임에 얼어 보였던 버그 id (그리고 이번 프레임 것을 모을 곳. 프레임마다 맞바꾼다) */
  private iceIn = new Set<number>();
  private iceNext = new Set<number>();
  /** 이번 그리기에서 글자 모양(font · 가운데 맞춤)을 이미 정했는가 (draw 끝의 restore 가 되돌리므로 그릴 때마다 처음에 한 번) */
  private fontSet = false;
  private pen: Pen;
  private pc: PaintCtx;
  /** 움직임 줄이기 (prefers-reduced-motion): 가벼운 모양, 도구가 들썩이지 않는다 */
  private readonly calm: boolean;
  private waveAt = 0;
  private wasWave = false;
  private pruneAt = 0;
  private floor: HTMLCanvasElement | null = null;
  /** floor 를 구운 맵 (맵이 바뀌면 다시 굽는다) */
  private floorMap: MapId | null = null;
  shake = 0;

  constructor(
    readonly canvas: HTMLCanvasElement,
    readonly spr: Sprites,
  ) {
    this.ctx = canvas.getContext('2d')!;
    this.calm = typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.pen = new Pen(this.ctx);
    this.pc = { pen: this.pen, spr, bugs: this.bugs, lite: this.calm, calm: this.calm };
  }

  /** 화면 크기가 바뀌면: 맵이 들어가는 가장 큰 정수 배율 (dpr 포함) */
  resize(cssW: number, cssH: number): void {
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    this.canvas.width = Math.round(cssW * dpr);
    this.canvas.height = Math.round(cssH * dpr);
    this.canvas.style.width = `${cssW}px`;
    this.canvas.style.height = `${cssH}px`;
    const mw = COLS * TILE;
    const mh = ROWS * TILE;
    // 크면 정수 배율 (픽셀이 고르게), 작은 화면에서는 빈 곳이 많이 남지 않게 0.25 단위까지 허용한다
    const fit = Math.min(this.canvas.width / mw, this.canvas.height / mh);
    this.scale = Math.max(1, fit >= 3 ? Math.floor(fit) : Math.floor(fit * 4) / 4);
    this.ox = Math.floor((this.canvas.width - mw * this.scale) / 2);
    this.oy = Math.floor((this.canvas.height - mh * this.scale) / 2);
    this.floor = null;
  }

  /** 화면(CSS) 좌표 → 칸. 맵 밖이면 null */
  tileAt(cssX: number, cssY: number): [number, number] | null {
    const dpr = this.canvas.width / this.canvas.clientWidth;
    const x = (cssX * dpr - this.ox) / (TILE * this.scale);
    const y = (cssY * dpr - this.oy) / (TILE * this.scale);
    if (x < 0 || y < 0 || x >= COLS || y >= ROWS) return null;
    return [Math.floor(x), Math.floor(y)];
  }

  /** 칸 좌표(소수) → 캔버스 픽셀 */
  private px(v: number, axis: 'x' | 'y'): number {
    return (axis === 'x' ? this.ox : this.oy) + Math.round(v * TILE * this.scale);
  }

  /**
   * 낭떠러지 칸 (/dev/null): 바닥이 보이지 않는 검은 구멍. 위에서 비스듬히 내려다보는 모양이라
   * 먼 쪽(위) 벽이 밝게 보이고, 나머지 쪽은 가장자리 선만 보인다. 옆 칸도 낭떠러지면 그쪽은 열어 둬서 큰 구멍 하나로 이어진다
   */
  private drawPit(g: CanvasRenderingContext2D, col: number, row: number, pits: ReadonlySet<string>): void {
    const s = this.scale;
    const x = col * TILE * s;
    const y = row * TILE * s;
    const open = (c: number, r: number): boolean => pits.has(`${c},${r}`);
    const rect = (color: string, px: number, py: number, w: number, h: number): void => {
      g.fillStyle = color;
      g.fillRect(x + px * s, y + py * s, w * s, h * s);
    };
    rect(PIT.void, 0, 0, TILE, TILE);
    // 깊은 곳에 흩어진 비트 (사라진 데이터)
    const h = hash(col * 7 + 3, row * 11 + 5);
    rect(PIT.speck, 3 + (h % 9), 8 + ((h >>> 4) % 6), 1, 1);
    rect(PIT.speck, 2 + ((h >>> 8) % 11), 11 + ((h >>> 12) % 4), 1, 1);
    if (!open(col, row - 1)) {
      // 먼 쪽 벽: 위 가장자리에서 어둠으로
      rect(PIT.lip, 0, 0, TILE, 1);
      rect(PIT.wall, 0, 1, TILE, 2);
      rect(PIT.wall2, 0, 3, TILE, 2);
      rect(PIT.wall3, 0, 5, TILE, 1);
      // 벽에 금 (칸마다 조금씩 다르게)
      rect(PIT.wall2, 2 + (h % 5), 1, 1, 2);
      rect(PIT.wall3, 9 + ((h >>> 3) % 5), 3, 1, 2);
    }
    const top = open(col, row - 1) ? 0 : 5;
    if (!open(col - 1, row)) {
      rect(PIT.edge, 0, 0, 1, TILE);
      rect(PIT.wall3, 1, top, 1, TILE - top);
    }
    if (!open(col + 1, row)) {
      rect(PIT.edge, TILE - 1, 0, 1, TILE);
      rect(PIT.wall3, TILE - 2, top, 1, TILE - top);
    }
    if (!open(col, row + 1)) rect(PIT.edge, 0, TILE - 1, TILE, 1);
  }

  private bakeFloor(map: MapId): HTMLCanvasElement {
    const s = this.scale;
    const { tiles, pits, spikes } = mapGeo(map);
    const c = document.createElement('canvas');
    c.width = COLS * TILE * s;
    c.height = ROWS * TILE * s;
    const g = c.getContext('2d')!;
    g.imageSmoothingEnabled = false;
    g.fillStyle = C.base;
    g.fillRect(0, 0, c.width, c.height);
    g.font = `${4 * s}px monospace`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    for (let r = 0; r < ROWS; r++) {
      for (let col = 0; col < COLS; col++) {
        const x = col * TILE * s;
        const y = r * TILE * s;
        const h = hash(col, r);
        if (tiles.has(`${col},${r}`)) {
          g.fillStyle = C.path;
          g.fillRect(x, y, TILE * s, TILE * s);
          continue;
        }
        if (pits.has(`${col},${r}`)) {
          this.drawPit(g, col, r, pits);
          continue;
        }
        if (spikes.has(`${col},${r}`)) {
          g.drawImage(this.spr.spikes, x, y, TILE * s, TILE * s);
          continue;
        }
        if ((col + r) % 2 === 0) {
          g.fillStyle = C.tile;
          g.fillRect(x, y, TILE * s, TILE * s);
        }
        g.fillStyle = C.dot;
        g.fillRect(x, y, s, s);
        if (h % 5 === 0) {
          g.fillStyle = C.glyph;
          g.fillText(GLYPHS[(h >>> 8) % GLYPHS.length]!, x + (TILE * s) / 2, y + (TILE * s) / 2);
        }
      }
    }
    // 길 가장자리 (픽셀 1줄) 와 가운데 점선: git log --graph 의 선처럼
    for (const key of tiles) {
      const [col, r] = key.split(',').map(Number) as [number, number];
      if (r < 0 || col < 0 || col >= COLS || r >= ROWS) continue;
      const x = col * TILE * s;
      const y = r * TILE * s;
      g.fillStyle = C.pathEdge;
      // 옆 칸도 길이면 열어 둔다. 맵 바깥의 첫 점(버그가 들어오는 입구)도 길에 들어 있어서 열린다.
      // 길이 맵 가장자리를 따라가면 가장자리에도 선을 긋는다 (prod 칸도 닫는다: 2.0.0 의 main 과 같은 모양)
      const open = (c: number, rr: number): boolean => tiles.has(`${c},${rr}`);
      if (!open(col, r - 1)) g.fillRect(x, y, TILE * s, s);
      if (!open(col, r + 1)) g.fillRect(x, y + (TILE - 1) * s, TILE * s, s);
      if (!open(col - 1, r)) g.fillRect(x, y, s, TILE * s);
      if (!open(col + 1, r)) g.fillRect(x + (TILE - 1) * s, y, s, TILE * s);
      g.fillStyle = C.pathMark;
      g.fillRect(x + 7 * s, y + 7 * s, 2 * s, 2 * s);
    }
    return c;
  }

  private blit(img: HTMLCanvasElement, cx: number, cy: number, alpha = 1): void {
    const s = this.scale;
    const w = Math.round(img.width * s);
    const h = Math.round(img.height * s);
    if (alpha !== 1) this.ctx.globalAlpha = alpha;
    this.ctx.drawImage(img, Math.round(this.px(cx, 'x') - w / 2), Math.round(this.px(cy, 'y') - h / 2), w, h);
    if (alpha !== 1) this.ctx.globalAlpha = 1;
  }

  private addFx(f: Fx): void {
    const cap = FX_CAPS[f.kind];
    if (cap !== undefined && (this.fam.get(f.kind) ?? 0) >= cap) {
      // 같은 종류가 한도만큼 있으면 이미 보이기 시작한 것 가운데 가장 오래된 것을 지운다.
      // 모두 아직 보이지 않았으면 (앞으로 띄울 것뿐) 새 것을 넣지 않는다: 먼저 정한 것이 그려지기도 전에 사라지지 않게
      const i = evictAt(this.fx, f.kind, this.now);
      if (i < 0) return;
      this.removeAt(i);
    }
    if (this.fx.length >= MAX_FX) this.removeAt(0);
    this.fx.push(f);
    this.fam.set(f.kind, (this.fam.get(f.kind) ?? 0) + 1);
  }

  private removeAt(i: number): void {
    const [f] = this.fx.splice(i, 1);
    if (f) this.fam.set(f.kind, (this.fam.get(f.kind) ?? 1) - 1);
  }

  /** 3.0.0 까지의 효과 (칸 좌표, 빠르기와 상관없는 길이) */
  private addOld(f: Omit<Fx, 'layers' | 'q'>): void {
    this.addFx({ ...f, layers: OLD_LAYER[f.kind] ?? AIR, q: 1 });
  }

  /**
   * 3.1.0 의 효과 (논리 픽셀). base: ×1 의 길이 (ms). speed 를 주면 빠르기에 맞춰 줄인다 (그릴 때는 ×1 의 시간표로 본다)
   */
  private addNew(kind: FxKind, layers: number, born: number, base: number, speed: number | null, x: number, y: number, more?: Partial<Fx>): void {
    const life = speed === null ? base : lifeMs(base, speed);
    this.addFx({ kind, layers, q: life / base, x, y, color: '', born, life, ...more });
  }

  /** 가까운 곳 (r 픽셀 안) 에 거의 같은 때 (ms 안) 뜬 같은 종류가 있는가: 겹치면 하나만 띄운다 */
  private similar(kind: FxKind, x: number, y: number, r: number, born: number, ms: number): boolean {
    for (const f of this.fx) if (f.kind === kind && Math.abs(f.born - born) < ms && (f.x - x) ** 2 + (f.y - y) ** 2 <= r * r) return true;
    return false;
  }

  /** 도구가 지금 움찔하는 중인가 */
  private busy(id: number, now: number): boolean {
    const tl = this.tells.get(id);
    return !!tl && now - tl.at < tl.len;
  }

  /** 도구가 움찔한다 (같은 도구는 TELLS 의 guard 안에 다시 움찔하지 않는다: 빨라도 깜빡임이 너무 잦지 않게) */
  private tell(t: Tower | null, born: number, dx = 0, dy = 0): void {
    if (!t || this.arriving.has(`${t.col},${t.row}`)) return;
    const spec = TELLS[t.kind];
    if (!spec) return;
    const prev = this.tells.get(t.id);
    if (prev) {
      if (born - prev.at < spec.guard) return;
      prev.at = born;
      prev.len = spec.len;
      prev.dx = dx;
      prev.dy = dy;
    } else this.tells.set(t.id, { at: born, len: spec.len, dx, dy });
  }

  /** 버그가 떨어진 낭떠러지 칸의 가운데. 좌표는 소수 둘째 자리로 반올림되어 오므로 칸 경계 근처는 옆 칸도 본다 */
  private pitCenter(x: number, y: number, dx: number, dy: number): [number, number] {
    const { pits } = mapGeo(this.floorMap ?? DEFAULT_MAP);
    for (const [ox, oy] of [[0, 0], [-0.02, -0.02], [0.02, 0.02], [-0.02, 0.02], [0.02, -0.02]] as const) {
      const c = Math.floor(x + ox) + dx;
      const r = Math.floor(y + oy) + dy;
      if (pits.has(`${c},${r}`)) return [c + 0.5, r + 0.5];
    }
    return [x + dx * 0.9, y + dy * 0.9];
  }

  /**
   * 시뮬레이션이 남긴 일을 효과로 바꾼다. s: 지금 그리는 상태 (도구 자리 · 빠르기 · 바운티).
   * 공격은 누가 했는지 짐작해서 (attackfx.ts) 도구마다의 모양으로, 한 번에 온 것은 0 ~ 90ms 에 나눠 띄운다
   */
  consume(events: readonly GameEvent[], now: number, s?: ViewState | null): void {
    this.now = now;
    if (s) this.clock(now, s.status === 'wave', s.paused);
    const speed = s?.speed ?? 1;
    const lite = isLite(this.calm, speed, this.fx.length);
    this.evNow = events;
    const { attacks, used } = planAttacks(events, s?.towers ?? [], this.busyNow);
    const kills = killPoints(events);
    for (const p of attacks) {
      const d = attackDelay(p, events.length, kills);
      // 얼림은 늦추지 않는다: 상태가 버그를 이미 얼었다고 알려 오므로, 눈송이가 늦으면 얼음이 먼저 보인다
      if (d !== null) this.attack(p.a, now + (p.a.k === 'stun' ? 0 : d), now, speed, lite);
      else {
        // 너무 밀려 버린 묶음: 효과는 그리지 않지만, 거기 붙은 쓰러짐 · 떨어짐의 +N 은 따로 그려지지 않으므로 지금 띄운다
        for (const r of droppedRewards(p.a)) {
          if (r.kill) this.addOld({ kind: 'pop', x: r.x, y: r.y, color: '#f38ba8', born: now, life: 220 });
          this.addOld({ kind: 'text', x: r.x, y: r.y - 0.3, text: `+${r.bounty}`, color: '#f9e2af', born: now, life: 650 });
        }
      }
    }
    for (let i = 0; i < events.length; i++) {
      if (used[i]) continue;
      const e = events[i]!;
      if (e.t === 'hit') {
        // 묶지 못한 탄 (모양이 틀린 일)
        this.addOld({ kind: 'pop', x: e.x, y: e.y, color: '#f9e2af', born: now, life: 140 });
      } else if (e.t === 'beam') {
        this.addOld({ kind: 'beam', x: e.x1, y: e.y1, x2: e.x2, y2: e.y2, color: BEAM[e.tower] ?? '#89dceb', born: now, life: 200 });
      } else if (e.t === 'kill') {
        this.addOld({ kind: 'pop', x: e.x, y: e.y, color: '#f38ba8', born: now, life: 220 });
        this.addOld({ kind: 'text', x: e.x, y: e.y - 0.3, text: `+${e.bounty}`, color: '#f9e2af', born: now, life: 650 });
      } else if (e.t === 'knock') {
        // 뒤로 밀렸다: 버그는 다음 상태까지 길을 따라 뒤로 미끄러진다 (view.ts). 여기서는 먼지만
        this.addOld({ kind: 'knock', x: e.x1, y: e.y1, x2: e.x2, y2: e.y2, color: '', born: now, life: 420 });
      } else if (e.t === 'slam') {
        this.slam(e, now);
      } else if (e.t === 'fall') {
        this.fall(e, now, 0, i);
      } else if (e.t === 'install') {
        // 상자가 위에서 떨어져 칸에 닿으면 열리며 도구가 나온다
        const x = e.col + 0.5;
        const y = e.row + 0.5;
        this.addOld({ kind: 'drop', x, y, color: '', born: now, life: DROP_MS });
        this.arriving.set(`${e.col},${e.row}`, now + DROP_MS);
        this.addOld({ kind: 'pop', x, y: y + 0.2, color: '#bac2de', born: now + DROP_MS, life: 200 });
      } else if (e.t === 'merge') {
        // 다른 하나가 빛줄기로 빨려 와 번쩍, 새 ★ 이 떠오른다
        const color = tierColor(e.level);
        const x = e.col + 0.5;
        const y = e.row + 0.5;
        this.addOld({ kind: 'streak', x: e.col2 + 0.5, y: e.row2 + 0.5, x2: x, y2: y, color, born: now, life: STREAK_MS });
        this.addOld({ kind: 'ring', x, y, r: 0.9, color, born: now + STREAK_MS - 40, life: 360 });
        this.addOld({ kind: 'pop', x, y, color: '#eff1f5', born: now + STREAK_MS - 40, life: 220 });
        this.addOld({ kind: 'text', x, y: y - 0.45, text: `★${e.level + 1}`, color, born: now + STREAK_MS - 40, life: 1000 });
      } else if (e.t === 'audit') {
        // npm audit fix --force (4.0.0): 주사위가 굴러 번쩍. 붙으면 등급 색 고리와 새 ★, 아니면 바뀐 도구
        const x = e.col + 0.5;
        const y = e.row + 0.5;
        const color = tierColor(e.level);
        this.addOld({ kind: 'pop', x, y, color: '#f9e2af', born: now, life: 220 });
        if (e.ok) {
          this.addOld({ kind: 'ring', x, y, r: 0.9, color, born: now + 120, life: 360 });
          this.addOld({ kind: 'text', x, y: y - 0.45, text: `★${e.level + 1}`, color, born: now + 120, life: 1000 });
        } else {
          this.addOld({ kind: 'text', x, y: y - 0.45, text: TOWERS[e.kind].icon, color: '#bac2de', born: now + 120, life: 900 });
        }
      } else if (e.t === 'octopus') {
        // git merge --octopus (4.0.0): 다른 둘이 빛줄기로 빨려 와 크게 번쩍, 전설 도구가 선다
        const color = towerColor(e.kind, 0);
        const x = e.col + 0.5;
        const y = e.row + 0.5;
        this.addOld({ kind: 'streak', x: e.col2 + 0.5, y: e.row2 + 0.5, x2: x, y2: y, color, born: now, life: STREAK_MS });
        this.addOld({ kind: 'streak', x: e.col3 + 0.5, y: e.row3 + 0.5, x2: x, y2: y, color, born: now, life: STREAK_MS });
        this.addOld({ kind: 'ring', x, y, r: 1.4, color, born: now + STREAK_MS - 40, life: 520 });
        this.addOld({ kind: 'ring', x, y, r: 0.9, color: '#eff1f5', born: now + STREAK_MS + 60, life: 360 });
        this.addOld({ kind: 'pop', x, y, color: '#eff1f5', born: now + STREAK_MS - 40, life: 260 });
        this.addOld({ kind: 'text', x, y: y - 0.45, text: '전설!', color, born: now + STREAK_MS - 40, life: 1200 });
      } else if (e.t === 'wave_clear' && e.payout > 0 && s) {
        // 버그 바운티: 선 자리마다 PAID 도장이 찍히고 금화가 튀고, 받은 SP
        let banks = 0;
        for (const t of s.towers) if (payoutOf(s, t) > 0) banks++;
        for (const t of s.towers) {
          const p = payoutOf(s, t);
          if (p <= 0) continue;
          const cx = t.col * TILE + 8;
          const cy = t.row * TILE + 8;
          // 금화를 먼저 넣어 도장이 그 위에 그려진다: 도장 뒤에서 튀어나와 양옆으로 번갈아 떨어진다.
          // 바운티가 많으면 도구마다 덜 (모두 합쳐 금화 한도 안: 앞 도구의 금화가 그려지기도 전에 지워지지 않게)
          const coins = coinCount(p, banks, lite);
          for (let i = 0; i < coins; i++) {
            const vx = (i % 2 ? -1 : 1) * (1.5 + 0.8 * ((hash(t.id, i) & 255) / 255));
            this.addNew('coin', AIR, now + 40 * i, 700, null, cx, cy - 2, { dx: vx });
          }
          // 도장은 종이 위쪽에 (아래의 ★ 표시를 덮지 않게)
          this.addNew('stamp', AIR, now, 900, null, cx, cy - 2);
          // 받은 SP 는 금화가 꼭대기를 지나 옆으로 떨어질 무렵에, 금화가 솟는 높이보다 위에 (금화와 겹치지 않게)
          this.addOld({ kind: 'text', x: t.col + 0.5, y: t.row - 0.3, text: `+${p} SP`, color: '#f9e2af', born: now + 400, life: 1400 });
        }
      } else if (e.t === 'leak') {
        this.shake = 6;
        // 마지막으로 그린 맵의 prod 위에 (효과는 그 판의 상태와 함께 온다)
        const [px, py] = mapGeo(this.floorMap ?? DEFAULT_MAP).prod;
        this.addOld({ kind: 'text', x: px + 0.5, y: py, text: `-${e.amount}`, color: '#f38ba8', born: now, life: 800 });
      } else if (e.t === 'revive') {
        // 좀비 프로세스가 다시 일어났다 (4.0.0)
        this.addOld({ kind: 'text', x: e.x, y: e.y - 0.6, text: 'respawn', color: '#a6e3a1', born: now, life: 900 });
      } else if (e.t === 'shed') {
        // 분산 모놀리스가 서비스를 떼어 냈다 (4.0.0)
        this.shake = Math.max(this.shake, 4);
        this.addOld({ kind: 'text', x: e.x, y: e.y - 1, text: '+service', color: '#94e2d5', born: now, life: 1000 });
      }
    }
    this.evNow = NO_EVENTS;
  }

  /** 공격 묶음 하나 → 도구의 움찔 + 그 도구의 효과. born: 띄울 때 (now 보다 늦을 수 있다) */
  private attack(a: Attack, born: number, now: number, speed: number, lite: boolean): void {
    const sq = lifeScale(speed);
    switch (a.k) {
      case 'hit': {
        const hx = Math.round(a.x * TILE);
        const hy = Math.round(a.y * TILE);
        // 쏠 때 (탄이 막 나간 상태에서) 이미 움찔한 탄이면 닿을 때는 움찔하지 않는다. 보지 못한 탄만 지금
        if (this.shots.landed(a.tower, a.x, a.y, now) < 0) this.tell(a.src, born);
        if (a.tower === 'log' && a.splash <= 0) {
          // console.log(): 맞은 버그 머리 바로 위에 로그 한 줄 (가까운 곳에 막 찍힌 줄이 있으면 하나로). 자리는 종이의 왼쪽 위
          const i = this.bugs.nearest(a.x, a.y, 0.8);
          const lx = clamp(hx - 4, 0, COLS * TILE - 13);
          const ly = Math.max(0, hy - Math.ceil((i >= 0 ? this.bugs.h[i]! : 8) / 2) - 6);
          if (!this.similar('chip', lx, ly, 6, born, 100)) this.addNew('chip', AIR, born, 300, speed, lx, ly, { v: hash(Math.round(a.x * 100), Math.round(a.y * 100)) & 1 });
        } else if (a.splash > 0) {
          // 테스트: 실제로 맞는 둘레까지 퍼지는 고리, 하나라도 맞았으면 통과 표시
          this.addNew('splash', GROUND | AIR, born, 280, speed, hx, hy, { r: a.splash * TILE, v: hash(hx, hy) & 63 });
          if (this.bugs.any(a.x, a.y, a.splash + 0.2) && !this.similar('check', hx, hy, 8, born, 200)) this.addNew('check', AIR, born, 340, speed, hx, hy);
        } else this.addOld({ kind: 'pop', x: a.x, y: a.y, color: '#f9e2af', born, life: 140 });
        return;
      }
      case 'ray': {
        const cx = Math.round(a.x1 * TILE);
        const cy = Math.round(a.y1 * TILE);
        const tx = Math.round(a.x2 * TILE);
        const ty = Math.round(a.y2 * TILE);
        this.tell(a.src, born);
        if (a.tower === 'ai') {
          this.addNew('laser', MID, born, 220, speed, cx, cy, { x2: tx, y2: ty });
          this.addNew('lockon', AIR, born, 260, speed, tx, ty);
          if (!lite) this.addNew('bits', AIR, born + Math.round(60 * sq), 260, speed, tx, ty);
        } else if (a.tower === 'regex') {
          const len = Math.hypot(a.x2 - a.x1, a.y2 - a.y1) || 1;
          const sx = Math.round(cx + (5 * (a.x2 - a.x1)) / len);
          const sy = Math.round(cy + (5 * (a.y2 - a.y1)) / len);
          this.addNew('scan', MID | AIR, born, 260, speed, sx, sy, { x2: tx, y2: ty, pts: [a.x1, a.y1, a.x2, a.y2] });
        } else if (a.tower === 'revert') {
          // git revert: 화살표 끝 (↶) 에서 버그 머리 쪽으로
          const ul = lifeMs(90, speed);
          this.addNew('undo', AIR, born, 90, speed, cx - 6, cy - 2, { x2: tx, y2: ty - 2 });
          this.addOld({ kind: 'pop', x: a.x2, y: a.y2 - 2 / TILE, color: '#f9e2af', born: born + ul, life: 140 });
          const k = a.knock;
          if (k) {
            const [dx, dy] = axisDir(k.x2 - k.x1, k.y2 - k.y1);
            const v = dx > 0 ? 1 : dx < 0 ? 0 : dy < 0 ? 2 : dy > 0 ? 3 : 0;
            this.addNew('rewind', MID | AIR, born + ul, 340, speed, Math.round(k.x1 * TILE), Math.round(k.y1 * TILE), {
              x2: Math.round(k.x2 * TILE),
              y2: Math.round(k.y2 * TILE),
              v,
            });
            this.addOld({ kind: 'knock', x: k.x1, y: k.y1, x2: k.x2, y2: k.y2, color: '', born: born + ul, life: 420 });
          }
        } else {
          // 전설 도구 (4.0.0: CI/CD · 옵저버빌리티): 빛줄기와 맞은 자리의 번쩍
          const color = BEAM[a.tower] ?? '#89dceb';
          this.addOld({ kind: 'beam', x: a.x1, y: a.y1, x2: a.x2, y2: a.y2, color, born, life: 220 });
          this.addOld({ kind: 'pop', x: a.x2, y: a.y2, color, born, life: 160 });
        }
        return;
      }
      case 'chain': {
        const p = a.pts;
        const n = (p.length >> 1) - 1;
        if (n < 1) return;
        this.tell(a.src, born);
        const cx = p[0]! * TILE;
        const cy = p[1]! * TILE;
        // 첫 버그 쪽 안테나 끝에서 출발한다
        const pts = a.src ? [Math.round(cx + (p[2]! < p[0]! ? -4 : 4)), Math.round(cy - 6)] : [Math.round(cx), Math.round(cy)];
        for (let j = 1; j <= n; j++) pts.push(Math.round(p[j * 2]! * TILE), Math.round(p[j * 2 + 1]! * TILE));
        const hop = clamp(Math.round(240 / n), 22, 40);
        this.addNew('chain', MID | AIR, born, hop * n + 160, speed, pts[0]!, pts[1]!, { pts, v: hop });
        return;
      }
      case 'stun': {
        this.tell(a.src, born);
        const cx = Math.round(a.x * TILE);
        const cy = Math.round(a.y * TILE);
        this.addNew('burst', GROUND | AIR, born, 320, speed, cx, cy, { r: a.r * TILE });
        this.addNew('locks', AIR, born, 500, speed, cx, cy, { r: a.r });
        return;
      }
      case 'shove': {
        // 장갑이 닿는 때: 부딪힘 · 떨어짐은 그때부터
        const contact = born + Math.round(60 * sq);
        const groups = fistGroups(a.x, a.y, a.hits);
        const g0 = groups[0];
        this.tell(a.src, born, g0?.fx ?? 0, g0?.fy ?? 0);
        // 부딪혀 쓰러진 버그는 지금 상태에서 빠졌다: 장갑이 닿을 때까지 그 자리에 그대로 그리고 (떨어짐처럼), 닿으면 터지고 +N.
        // 장갑보다 먼저 넣어 장갑이 그 위에 그려진다
        for (const k of a.kills) {
          const hold = contact - now;
          if (hold > 0) this.addOld({ kind: 'fall', x: k.x, y: k.y, x2: k.x, y2: k.y, enemy: k.kind, color: '', born: now, life: hold, v: hold, ...this.lastLook(k.i) });
          this.addOld({ kind: 'pop', x: k.x, y: k.y, color: '#f38ba8', born: contact, life: 220 });
          this.addOld({ kind: 'text', x: k.x, y: k.y - 0.3, text: `+${k.bounty}`, color: '#f9e2af', born: contact, life: 650 });
        }
        if (groups.length) {
          const cx = Math.round(a.x * TILE);
          const cy = Math.round(a.y * TILE);
          const pts: number[] = [];
          for (const g of groups) {
            const hx = Math.round(g.x * TILE);
            const hy = Math.round(g.y * TILE);
            const sx = cx + 6 * g.fx;
            const sy = cy + 6 * g.fy;
            let ex = hx - 6 * g.fx;
            let ey = hy - 6 * g.fy;
            if ((ex - sx) * g.fx + (ey - sy) * g.fy < 2) {
              ex = sx + 2 * g.fx;
              ey = sy + 2 * g.fy;
            }
            pts.push(g.fx, g.fy, sx, sy, ex, ey);
          }
          this.addNew('fist', MID | AIR, born, 220, speed, cx, cy, { pts });
          // 펑! 은 장갑보다 나중에 넣어서 장갑 위에 그린다.
          // 아래에서 위로 칠 때 닿는 곳은 버그 발밑 (체력 막대 자리) 이라 가려지므로 그때는 버그 한가운데에
          for (const g of groups) {
            const hx = Math.round(g.x * TILE);
            const hy = Math.round(g.y * TILE);
            this.addNew('pow', AIR, contact, 140, speed, hx - 4 * g.fx, g.fy < 0 ? hy : hy - 4 * g.fy);
          }
        }
        a.hits.forEach((h, j) => {
          if (h.hazard === 'fall') this.fall(h, now, contact - now, h.i);
          // 쓰러진 버그는 되튀지 않는다 (가까운 다른 버그가 대신 흔들리지 않게)
          else this.slam(h, contact, !a.kills.some((k) => k.hit === j));
        });
        return;
      }
    }
  }

  /** 밀쳐져 부딪혔다: 벽 조각 / 가시 / 낭떠러지 끝에서 버팀. born: 장갑이 닿는 때. bump: 버그가 그쪽으로 잠깐 밀렸다 돌아온다 */
  private slam(e: Pick<ShoveHit, 'x' | 'y' | 'dx' | 'dy' | 'hazard'>, born: number, bump = true): void {
    // 부딪힌 곳: 버그가 선 칸의 그쪽 가장자리
    const ix = e.x + e.dx * 0.45;
    const iy = e.y + e.dy * 0.45;
    if (e.hazard === 'pit') {
      // 무거워서 버텼다: 가장자리 부스러기만 떨어지고 버그는 휘청인다
      this.addOld({ kind: 'crumble', x: ix, y: iy, dx: e.dx, dy: e.dy, color: '#7f849c', born, life: 420 });
    } else if (e.hazard === 'spike') {
      this.addOld({ kind: 'pop', x: ix, y: iy, color: '#eff1f5', born, life: 120 });
      this.addOld({ kind: 'debris', x: ix, y: iy, dx: e.dx, dy: e.dy, color: '#f38ba8', born, life: 320 });
    } else {
      this.addOld({ kind: 'debris', x: ix, y: iy, dx: e.dx, dy: e.dy, color: '#9399b2', born, life: 260 });
    }
    if (!bump) return;
    if (this.bumps.length >= MAX_BUMPS) this.bumps.shift();
    this.bumps.push({ x: e.x, y: e.y, dx: e.dx, dy: e.dy, wobble: e.hazard === 'pit', born, life: e.hazard === 'pit' ? 520 : 200 });
  }

  /**
   * 낭떠러지로 떨어졌다: 그 버그가 구멍 쪽으로 밀려 작아지고 어두워지며 사라진다.
   * 버그는 지금 상태에서 빠지므로 효과는 지금 시작하고, 장갑이 닿을 때까지 (hold ms) 그 자리에 그대로 그린다
   */
  private fall(e: { x: number; y: number; dx: number; dy: number; kind?: Fx['enemy']; bounty?: number }, now: number, hold: number, ev: number): void {
    const h = Math.max(0, hold);
    const [cx, cy] = this.pitCenter(e.x, e.y, e.dx, e.dy);
    this.addOld({ kind: 'fall', x: e.x, y: e.y, x2: cx, y2: cy, enemy: e.kind, color: '', born: now, life: 560 + h, v: h, ...this.lastLook(ev) });
    this.addOld({ kind: 'pop', x: cx, y: cy, color: '#585b70', born: now + 440 + h, life: 200 });
    // 받은 SP 는 장갑이 닿은 뒤에 (닿기 전에 뜨면 맞기 전에 피해가 난 것처럼 보인다)
    this.addOld({ kind: 'text', x: e.x, y: e.y - 0.3, text: `+${e.bounty ?? 0}`, color: '#f9e2af', born: now + h, life: 650 });
  }

  /**
   * 박자의 시계 (러버덕 · 방화벽 · 커피의 박자, 막 나간 탄이 닿기를 기다리는 시간): 멈춘 동안 (또는 창을 내려 그리지 않은 동안) 은
   * 서 있다가, 다시 움직이면 도구마다 어긋난 박자 그대로 이어진다. consume · draw 가운데 그 프레임에 먼저 부른 쪽이 잰다
   * (창을 내렸다 오면 그동안 쌓인 일을 consume 이 먼저 받는다: 그 전에 탄의 시계를 미뤄야 닿은 탄을 잊지 않는다)
   */
  private clock(now: number, wave: boolean, paused: boolean): void {
    const dt = now - this.clockAt;
    if (wave && this.clockAt > 0 && holdPulses(this.pulses.values(), dt, !paused)) {
      this.waveAt += dt;
      this.shots.hold(dt);
    }
    this.clockAt = now;
  }

  /**
   * 지금 상태에서 빠진 버그 (밀쳐 쓰러짐 · 떨어짐) 가 지난 프레임에 어떻게 보였는지 (lastLookOf).
   * 장갑이 닿을 때까지 버티는 동안 그 모양 그대로 그리려고 (막대가 일이 온 때가 아니라 장갑이 닿을 때 사라지게).
   * ev: 이번 consume 의 일 번호 (planAttacks 가 준 번호). consume 은 draw 보다 먼저 불리므로 this.bugs · this.ens 는 지난 프레임 것이다
   */
  private lastLook(ev: number): Pick<Fx, 'hp' | 'ice' | 'ghost'> {
    return lastLookOf(this.evNow[ev], this.bugs, this.ens);
  }

  draw(s: State, now: number, opts: DrawOpts): void {
    const ctx = this.ctx;
    const sc = this.scale;
    // 처음 상태가 오기 전에는 화면 상태가 아니라 빈 판 (빠르기 · 멈춤이 없다)
    const vs = s as Partial<ViewState>;
    const speed = vs.speed ?? 1;
    const paused = vs.paused ?? false;
    const wave = s.status === 'wave';
    this.now = now;
    this.clock(now, wave, paused);
    if (wave && !this.wasWave) {
      this.waveAt = now;
      this.pulses.clear();
    }
    this.wasWave = wave;
    ctx.imageSmoothingEnabled = false;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = C.path;
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    if (this.shake > 0) {
      ctx.setTransform(1, 0, 0, 1, (Math.random() - 0.5) * this.shake * sc * 0.5, (Math.random() - 0.5) * this.shake * sc * 0.5);
      this.shake = Math.max(0, this.shake - 0.5);
    }
    if (!this.floor || this.floorMap !== s.map) {
      this.floor = this.bakeFloor(s.map);
      this.floorMap = s.map;
    }
    ctx.drawImage(this.floor, this.ox, this.oy);
    // 맵 밖 (어두운 여백) 으로는 아무것도 번지지 않게 (사거리 · 효과 · 글자). draw 끝에서 푼다
    ctx.save();
    ctx.beginPath();
    ctx.rect(this.ox, this.oy, COLS * TILE * sc, ROWS * TILE * sc);
    ctx.clip();
    this.fontSet = false;

    // prod 서버 (고리 맵에는 prod 가 없다: 그 칸에 메모리 눈금을 버그 위에 그린다. 4.0.0)
    const [pc, pr] = mapGeo(s.map).prod;
    const oom = MAPS[s.map].oom;
    if (oom === undefined) this.blit(this.spr.prod, pc + 0.5, pr + 0.5);

    // 고른 타워의 사거리
    const sel = opts.selected !== null ? s.towers.find((t) => t.id === opts.selected) : undefined;
    if (sel) {
      const r = TOWERS[sel.kind].levels[sel.level]?.range ?? 0;
      if (r > 0) this.rangeCircle(sel.col + 0.5, sel.row + 0.5, r);
    }

    // 밀치는 타워를 고른 동안: 위험한 칸을 쓸 수 있는 빈 자리
    if (opts.spots) {
      ctx.strokeStyle = '#fab387';
      ctx.lineWidth = sc;
      ctx.setLineDash([2 * sc, 2 * sc]);
      ctx.globalAlpha = 0.55 + 0.25 * Math.sin(now / 220);
      for (const key of opts.spots) {
        const [col, row] = key.split(',').map(Number) as [number, number];
        if (s.towers.some((t) => t.col === col && t.row === row)) continue;
        ctx.strokeRect(this.px(col, 'x') + 2.5 * sc, this.px(row, 'y') + 2.5 * sc, (TILE - 5) * sc, (TILE - 5) * sc);
      }
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
    }

    // 다음 자리: npm install 버튼(또는 Q)을 누르면 깔리는 칸
    if (opts.next && !(opts.preview && opts.preview.col === opts.next[0] && opts.preview.row === opts.next[1])) {
      const [nc, nr] = opts.next;
      ctx.strokeStyle = '#89dceb';
      ctx.lineWidth = sc;
      ctx.setLineDash([2 * sc, 2 * sc]);
      ctx.lineDashOffset = -Math.floor(now / 120) * sc;
      ctx.globalAlpha = 0.85;
      ctx.strokeRect(this.px(nc, 'x') + 1.5 * sc, this.px(nr, 'y') + 1.5 * sc, (TILE - 3) * sc, (TILE - 3) * sc);
      ctx.setLineDash([]);
      ctx.lineDashOffset = 0;
      ctx.globalAlpha = 0.3;
      this.blit(this.spr.box, nc + 0.5, nr + 0.5);
      ctx.globalAlpha = 1;
    }

    // 마우스가 올라간 칸 미리보기 (깔기: 상자 / 옮기기: 그 도구)
    const pv = opts.preview;
    if (pv) {
      ctx.fillStyle = pv.ok ? C.ok : C.bad;
      ctx.fillRect(this.px(pv.col, 'x'), this.px(pv.row, 'y'), TILE * sc, TILE * sc);
      if (pv.kind) {
        const lv = Math.max(0, Math.min(TOWERS[pv.kind].levels.length - 1, pv.level ?? 0));
        const r = TOWERS[pv.kind].levels[lv]!.range;
        if (pv.ok && r > 0) this.rangeCircle(pv.col + 0.5, pv.row + 0.5, r);
        this.blit(this.spr.towerTier[pv.kind][lv]!, pv.col + 0.5, pv.row + 0.5, 0.55);
      } else this.blit(this.spr.box, pv.col + 0.5, pv.row + 0.5, pv.ok ? 0.75 : 0.4);
    }
    if (opts.hints) this.hazardMarks(opts.hints, now);

    // ── 효과 준비: 끝난 효과 치우기, 버그 자리, 오라 도구, 화면이 타는 박자 ──
    for (const [k, at] of this.arriving) if (now >= at) this.arriving.delete(k);
    this.cull(now);
    this.prune(now);
    const lite = isLite(this.calm, speed, this.fx.length);
    this.pc.lite = lite;
    this.pen.setMap(this.ox, this.oy, sc);
    this.cacheBugs(s);
    this.loops(s, now, speed, wave && !paused, lite);
    // 막 나간 탄 (console.log · 테스트): 탄이 닿을 때가 아니라 나갈 때 움찔한다
    for (const t of this.shots.update(s.shots, s.towers, now, this.busyNow)) this.tell(t, now);

    // 바닥 층: 오라 도구의 사거리 점선, 러버덕 물결, 바닥 효과
    this.auraEdges(s, now, wave, lite);
    this.ripples(s, now, lite);
    this.pass(GROUND, now);

    // 도구 (위에서 아래 순서로 그려서 겹침이 자연스럽게)
    const towers = this.towersByRow;
    towers.length = 0;
    for (const t of s.towers) towers.push(t);
    towers.sort(byRow);
    for (const t of towers) {
      // 상자가 아직 떨어지는 중이면 도구는 상자가 닿은 뒤에 나온다
      if (this.arriving.has(`${t.col},${t.row}`)) continue;
      // 합칠 짝이 있으면 그 칸 귀퉁이에 등급 색 꺾쇠 (짝을 고르는 중이면 누를 짝이 뚜렷하게 깜빡인다)
      const partner = !!opts.partners?.has(t.id);
      if (partner) this.corners(t.col, t.row, '#eff1f5', 0.6 + 0.4 * Math.sin(now / 110), 4);
      else if (opts.paired?.has(t.id) && !opts.partners) this.corners(t.col, t.row, tierColor(t.level), 0.45 + 0.2 * Math.sin(now / 400), 3);
      // 짝을 고르는 동안 짝이 아닌 도구는 흐리게
      const dim = opts.partners && !partner && !(sel && sel.id === t.id) ? 0.45 : 1;
      // 움찔 (공격 장면 · 들썩임), 박자 없는 반짝임, 커피를 받아 떨림
      let ox = 0;
      let oy = t.kind === 'duck' && !this.calm ? Math.round(Math.sin(now / 300 + t.id) * 0.6) : 0;
      let frame = -1;
      const tl = this.tells.get(t.id);
      if (tl && now >= tl.at && now - tl.at < tl.len) {
        const tt = now - tl.at;
        frame = tellFrame(t.kind, tt);
        if (!this.calm) {
          const [dx, dy] = tellShift(t.kind, tt, tl.dx, tl.dy);
          if (t.kind === 'duck') oy = dy;
          else {
            ox += dx;
            oy += dy;
          }
        }
      }
      if (frame < 0 && wave && (((t.kind === 'firewall' || t.kind === 'zerotrust') && flickerOn(now, t.id)) || (t.kind === 'bounty' && glintOn(now, t.id)))) frame = 0;
      let sip = false;
      const jt = this.jitter.get(t.id);
      if (jt !== undefined && now >= jt) {
        const d = now - jt;
        if (d < 200 && !this.calm) ox += JITTER[Math.floor(d / 50)] ?? 0;
        sip = d < 600;
      }
      const img = this.spr.towerTier[t.kind][t.level] ?? this.spr.tower[t.kind];
      const cx = t.col + 0.5 + ox / TILE;
      const cy = t.row + 0.5 + oy / TILE;
      this.blit(img, cx, cy, dim);
      const over = frame >= 0 ? this.spr.fire[t.kind]?.[frame] : undefined;
      if (over) this.overlay(over, img, cx, cy, dim);
      // ★ 표시: 오른쪽 아래 (작은 별 + 숫자, 등급 색). 전설 도구는 왕관
      const badge = isLegend(t.kind) ? this.spr.legend : this.spr.star[t.level];
      if (badge) this.blitTopLeft(badge, t.col + (TILE - badge.width + 1) / TILE, t.row + (TILE - badge.height + 1) / TILE, dim);
      if (opts.buffed?.has(t.id) || sip) this.steam(t.col, t.row, now);
      if (sel && sel.id === t.id) {
        ctx.strokeStyle = '#f9e2af';
        ctx.lineWidth = sc;
        ctx.strokeRect(this.px(t.col, 'x') + sc / 2, this.px(t.row, 'y') + sc / 2, TILE * sc - sc, TILE * sc - sc);
      }
    }

    // 도구 위 · 버그 아래 층: 레이저, 정규표현식 줄, 케이블, 용수철, 잔상
    this.pass(MID, now);

    // 버그 (멀리 간 것을 위에). 체력 막대는 한 번만 그린다: 뒤에 그린 버그 그림에 덮이는 막대는 3.0.0 처럼 버그 사이에
    // (뭉친 버그의 막대를 모두 위에 그리면 검은 판이 되어 버그가 안 보였다), 덮이지 않는 막대는 효과를 다 그린 뒤 맨 위에
    const bugs = this.bugs;
    const bumpOf = this.resolveBumps(now);
    const bars = this.bars;
    bars.length = 0;
    const imgs = this.bugImgs;
    imgs.length = bugs.n;
    // 막 터진 눈송이: 갈래가 닿기 전의 버그는 아직 얼어 보이지 않는다 (상태가 효과보다 먼저 얼었다고 알려 온다)
    const bursts = this.burstBuf;
    bursts.length = 0;
    for (const f of this.fx) {
      if (f.kind !== 'burst' || now < f.born) continue;
      const t = (now - f.born) / f.q;
      if (t < BURST_MS) bursts.push(f.x, f.y, f.r ?? TILE, t);
    }
    // 이미 얼어 보이던 버그는 새 눈송이가 덮어도 그대로 둔다 (★6 처럼 녹기 전에 다시 터지거나 둘이 겹칠 때 얼음이 잠깐 사라지지 않게)
    const iceWas = this.iceIn;
    const iceNow = this.iceNext;
    iceNow.clear();
    // 1) 자리와 그림: 막대가 덮이는지 알려면 뒤에 그릴 버그의 자리가 먼저 있어야 한다
    for (let i = 0; i < bugs.n; i++) {
      imgs[i] = null;
      const e = this.ens[i]!;
      let x = bugs.x[i]!;
      let y = bugs.y[i]!;
      const b = bumpOf.get(e.id);
      if (b) {
        // 부딪힌 쪽으로 잠깐 밀렸다 돌아온다 / 낭떠러지 끝에서 휘청인다
        const k = (now - b.born) / b.life;
        const off = b.wobble ? Math.sin(k * Math.PI * 5) * (1 - k) * 0.14 : Math.sin(k * Math.PI) * 0.2;
        x += b.dx * off;
        y += b.dy * off;
      }
      // 맵 바깥(들어오는 곳)에 있는 동안은 그리지 않는다. 위에서도 옆에서도 들어온다
      if (y < -0.2 || x < -0.2 || x > COLS + 0.2 || y > ROWS + 0.2) continue;
      const def = ENEMIES[e.kind];
      const wobble = Math.round(Math.sin(now / 120 + e.id) * 1) / TILE;
      let ice = e.stunLeft > 0;
      if (ice && bursts.length && !iceWas.has(e.id) && iceWait(bursts, x * TILE, y * TILE)) {
        ice = false;
        bugs.ice[i] = 0;
      }
      if (ice) iceNow.add(e.id);
      const img = e.flash > 0 ? this.spr.enemyFlash[e.kind] : ice ? this.spr.enemyFrozen[e.kind] : this.spr.enemy[e.kind];
      imgs[i] = img;
      const w = Math.round(img.width * sc);
      const h = Math.round(img.height * sc);
      bugs.gx[i] = Math.round(this.px(x, 'x') - w / 2);
      bugs.gy[i] = Math.round(this.px(y + (ice ? 0 : wobble), 'y') - h / 2);
      if (e.hp < e.maxHp || def.boss) {
        const bw = barWidth(img.width);
        const bx = this.px(x, 'x') - Math.round((bw * sc) / 2);
        const by = this.px(y, 'y') + Math.round((img.height / 2 + 1) * sc);
        bars.push(bx, by, bw, Math.max(0, e.hp / e.maxHp), i, 0);
      }
    }
    this.iceIn = iceNow;
    this.iceNext = iceWas;
    // 덮이는지는 흔들림 (1px) · 부딪힘을 뺀 자리와 그림의 칠한 칸으로 정한다 (BugCache.barCovered): 그린 자리로 정하면 버그가 흔들릴 때마다
    // 답이 바뀌어 막대가 불꽃 · 효과 아래위를 오가며 깜빡인다. 지난 프레임에 덮였던 막대는 1px 넓혀 본다 (경계에 머문 두 버그의 좌표가
    // 상태마다 반올림으로 조금 흔들려도 층을 오가지 않게)
    const barWas = this.barIn;
    const barNow = this.barNext;
    barNow.clear();
    for (let b = 0; b + 5 < bars.length; b += 6) {
      const i = bars[b + 4]!;
      const id = bugs.id[i]!;
      if (!bugs.barCovered(i, this.spanOf, barWas.has(id) ? 1 : 0)) continue;
      bars[b + 5] = 1;
      barNow.add(id);
    }
    this.barIn = barNow;
    this.barNext = barWas;
    // 2) 그리기
    let nb = 0;
    for (let i = 0; i < bugs.n; i++) {
      const img = imgs[i];
      if (!img) continue;
      // 깨지는 테스트가 사라져 있는 동안은 반투명 (겨냥되지 않는다)
      if (this.ens[i]!.age < 0) ctx.globalAlpha = 0.3;
      ctx.drawImage(img, bugs.gx[i]!, bugs.gy[i]!, Math.round(img.width * sc), Math.round(img.height * sc));
      ctx.globalAlpha = 1;
      while (nb + 5 < bars.length && bars[nb + 4]! < i) nb += 6;
      if (nb + 5 < bars.length && bars[nb + 4] === i && bars[nb + 5] === 1) this.hpBar(bars[nb]!, bars[nb + 1]!, bars[nb + 2]!, bars[nb + 3]!);
    }
    // 버그 상태 표시: 느려짐 (거품 물결) · 얼음 귀퉁이 · 불꽃
    paintWakes(this.pen, bugs, now);
    paintIce(this.pen, bugs);
    paintFlames(this.pen, bugs, this.spr, now);
    ctx.globalAlpha = 1;

    // 탄 (console.log 종이 꼬리, 테스트 방울)
    for (const sh of s.shots) {
      const img = this.spr.shot[sh.tower];
      if (!img) continue;
      if (sh.tower === 'log' || sh.tower === 'test') this.trail(s, sh);
      this.blit(img, sh.x, sh.y);
    }

    // 버그 위 층: 거의 모든 공격 효과
    this.pass(AIR, now);

    // 체력 막대: 다른 버그에 덮이지 않는 것은 효과에 가리지 않게 맨 위에 (바탕 · 초록 · 빨강을 한 번씩 칠한다)
    this.topBars();

    // 고리 맵 (4.0.0): 메모리 눈금. 맵 위 버그 수가 한도를 넘으면 OOM
    if (oom !== undefined) this.memGauge(pc, pr, s.enemies.length, oom);

    // 글자 (+N, ★N, +N SP, -N)
    this.pass(TEXT, now);
    ctx.restore();
  }

  /** 다른 버그에 덮이지 않는 체력 막대들 (bars 에서 덮임 표시가 0 인 것). 같은 색끼리 모아 칠한다 */
  private topBars(): void {
    const ctx = this.ctx;
    const sc = this.scale;
    const bars = this.bars;
    for (let pass = 0; pass < 3; pass++) {
      ctx.fillStyle = pass === 0 ? C.hpBack : pass === 1 ? C.hp : C.hpLow;
      for (let b = 0; b + 5 < bars.length; b += 6) {
        if (bars[b + 5] === 1) continue;
        const bx = bars[b]!;
        const by = bars[b + 1]!;
        const w = bars[b + 2]!;
        const k = bars[b + 3]!;
        if (pass === 0) ctx.fillRect(bx - sc, by - sc, (w + 2) * sc, 4 * sc);
        else if ((k > 0.35) === (pass === 1)) ctx.fillRect(bx, by, Math.round(w * k) * sc, 2 * sc);
      }
    }
  }

  /**
   * 고리 맵의 메모리 눈금 (4.0.0): 고리가 시작되는 칸에 작은 메모리 막대와 "버그 수/한도".
   * 반을 넘으면 노랑, 3/4 를 넘으면 빨강. 글자 모양은 효과 글자와 같다 (fontSet 을 함께 쓴다).
   * 길 위라 버그가 늘 지나간다: 어두운 판을 깔고 그 위에 적는다 (4.0.1: 버그 그림과 겹치면 수가 안 읽혔다)
   */
  private memGauge(col: number, row: number, n: number, max: number): void {
    const ctx = this.ctx;
    const sc = this.scale;
    const x = this.px(col, 'x');
    const y = this.px(row, 'y');
    const k = Math.min(1, n / max);
    const w = TILE - 2;
    if (!this.fontSet) {
      ctx.font = `${6 * sc}px Galmuri11, monospace`;
      ctx.textAlign = 'center';
      this.fontSet = true;
    }
    const label = `${n}/${max}`;
    const cx = x + (TILE / 2) * sc;
    const ty = y + (TILE - 8) * sc;
    const plate = Math.max(w * sc, Math.ceil(ctx.measureText(label).width) + 2 * sc);
    ctx.fillStyle = C.hpBack;
    ctx.fillRect(Math.round(cx - plate / 2), y + sc, plate, (TILE - 2) * sc);
    ctx.fillStyle = C.pathEdge;
    ctx.fillRect(x + 2 * sc, y + (TILE - 5) * sc, (w - 2) * sc, 3 * sc);
    ctx.fillStyle = k > 0.75 ? C.hpLow : k > 0.5 ? C.memMid : C.hp;
    ctx.fillRect(x + 2 * sc, y + (TILE - 5) * sc, Math.round((w - 2) * k) * sc, 3 * sc);
    ctx.fillStyle = k > 0.75 ? C.hpLow : k > 0.5 ? C.memMid : C.text;
    ctx.fillText(label, cx, ty);
  }

  /** 체력 막대 하나 (캔버스 픽셀 bx, by, 폭은 논리 픽셀, k 남은 몫) */
  private hpBar(bx: number, by: number, w: number, k: number): void {
    const ctx = this.ctx;
    const sc = this.scale;
    ctx.fillStyle = C.hpBack;
    ctx.fillRect(bx - sc, by - sc, (w + 2) * sc, 4 * sc);
    ctx.fillStyle = k > 0.35 ? C.hp : C.hpLow;
    ctx.fillRect(bx, by, Math.round(w * k) * sc, 2 * sc);
  }

  /** 끝난 효과를 그 자리에서 치운다 (새 배열을 만들지 않는다) */
  private cull(now: number): void {
    const fx = this.fx;
    let w = 0;
    for (let i = 0; i < fx.length; i++) {
      const f = fx[i]!;
      if (now - f.born >= f.life) {
        this.fam.set(f.kind, (this.fam.get(f.kind) ?? 1) - 1);
        continue;
      }
      fx[w++] = f;
    }
    fx.length = w;
  }

  /** 오래된 움찔 · 박자 · 떨림 기록을 1초에 한 번 지운다 (사라진 도구 것도) */
  private prune(now: number): void {
    if (now - this.pruneAt < 1000) return;
    this.pruneAt = now;
    for (const [id, tl] of this.tells) if (now - tl.at > 2000) this.tells.delete(id);
    for (const [id, p] of this.pulses) if (now - p.at > 2000 && now > p.next) this.pulses.delete(id);
    for (const [id, j] of this.jitter) if (now - j > 2000) this.jitter.delete(id);
  }

  /** 이번 프레임의 버그 자리 (enemyPos 는 버그마다 한 번만) */
  private cacheBugs(s: State): void {
    const ens = this.ens;
    ens.length = 0;
    for (const e of s.enemies) ens.push(e);
    ens.sort(byDist);
    const c = this.bugs;
    c.reset();
    for (const e of ens) {
      const [x, y] = enemyPos(s, e);
      const img = this.spr.enemy[e.kind];
      c.add(e.id, e.kind, x, y, img?.width ?? 8, img?.height ?? 8, e.dist, e.age, e.stunLeft, e.slow, e.burnLeft);
    }
  }

  /**
   * 서버가 알려 주는 일이 없는 도구의 박자 (화면이 스스로 탄다. 웨이브 중이고 멈추지 않았을 때만):
   * 러버덕 (둘레에 버그가 있으면 꽥, 0.9초마다), 방화벽 (화상처럼 0.5초마다, 빠르게 해도 0.3초보다 자주는 아님), 커피 머신 (1.1초마다 한 잔)
   */
  private loops(s: State, now: number, speed: number, live: boolean, lite: boolean): void {
    this.active.clear();
    if (s.status !== 'wave') return;
    for (const t of s.towers) {
      const kind = t.kind;
      if (kind !== 'duck' && kind !== 'firewall' && kind !== 'coffee') continue;
      if (this.arriving.has(`${t.col},${t.row}`)) continue;
      const lv = TOWERS[kind].levels[t.level];
      if (!lv) continue;
      const cx = t.col + 0.5;
      const cy = t.row + 0.5;
      if (kind !== 'coffee') {
        if (!this.bugs.any(cx, cy, lv.range)) continue;
        this.active.add(t.id);
      }
      // 멈춘 동안은 타지 않는다 (박자는 draw 앞에서 멈춘 시간만큼 미뤄 두어 다시 움직이면 도구마다 어긋난 그대로)
      if (!live) continue;
      let p = this.pulses.get(t.id);
      if (!p) {
        // 커피는 웨이브 시작에서 도구마다 어긋난 박자 위에서 (늦게 깔아도 그 박자로), 러버덕 · 방화벽은 일하기 시작하자마자
        p = { next: kind === 'coffee' ? phaseNext(this.waveAt + coffeeFirst(t.id), COFFEE_EVERY, now) : now, at: -1e9, n: 0 };
        this.pulses.set(t.id, p);
      }
      if (!tickPulse(p, now, kind === 'duck' ? DUCK_EVERY : kind === 'coffee' ? COFFEE_EVERY : firewallEvery(speed))) continue;
      this.tell(t, now);
      const C0x = t.col * TILE + 8;
      const C0y = t.row * TILE + 8;
      if (kind === 'duck') {
        // 세 번에 한 번 "?" (고무 오리에게 설명하다 보면 답이 보인다)
        if (!lite && p.n % 3 === 0 && (this.fam.get('quack') ?? 0) < 3) {
          const [qx, qy] = quackSpot(s.map, C0x, C0y);
          this.addNew('quack', AIR, now, 700, null, qx, qy);
        }
      } else if (kind === 'firewall') {
        // 불꽃 끝에서 가까운 버그 둘 (가벼우면 하나) 의 머리로 불씨
        let skip: number[] | undefined;
        for (let k = 0; k < (lite ? 1 : 2); k++) {
          const i = this.bugs.nearest(cx, cy, lv.range, false, skip);
          if (i < 0) break;
          (skip ??= []).push(this.bugs.id[i]!);
          const tx = Math.round(this.bugs.x[i]! * TILE);
          const ty = Math.round(this.bugs.y[i]! * TILE - this.bugs.h[i]! / 2);
          this.addNew('ember', AIR, now, 200, null, C0x, C0y - 7, { x2: tx, y2: ty });
        }
      } else {
        // 커피: 닿는 도구에 돌아가며 한 잔 (서버는 여러 커피가 겹치면 가장 센 것 하나만 친다. 여기서는 닿는 도구 모두에게 보낸다: 그리기일 뿐)
        const ids = [...buffedBy(s, t)].sort((a, b) => a - b);
        const id = nextPick(ids, p.n - 1);
        const to = id === null ? undefined : s.towers.find((o) => o.id === id);
        if (to) {
          this.addNew('cup', AIR, now, 360, null, C0x, C0y - 6, { x2: to.col * TILE + 8 + 4, y2: to.row * TILE + 8 - 6 });
          this.jitter.set(to.id, now + 360);
        }
      }
    }
  }

  /**
   * 오라 도구 (러버덕 · 코드 프리즈 · 방화벽) 의 사거리: 큰 반투명 원 대신 점 둘레 (3.1.0).
   * 방화벽은 버그가 들어오면 세 색이 돌아가는 불 고리가 된다
   */
  private auraEdges(s: State, now: number, wave: boolean, lite: boolean): void {
    const pen = this.pen;
    if (!wave) {
      // 웨이브 사이 (자리를 정할 때) 에만 옅은 점 둘레. 웨이브 중에는 물결 · 눈송이 · 불 고리가 사거리를 보여 준다
      // (오라 도구가 여럿이면 옅은 점 둘레가 겹쳐 판 전체가 먼지처럼 보였다)
      this.edge(s, 'duck', PAL.y!);
      this.edge(s, 'freeze', PAL.u!);
      this.edge(s, 'firewall', PAL.R!, 6, 16, 48, 0.35);
      return;
    }
    if (!this.active.size) return;
    const shift = Math.floor(now / 120);
    for (let c = 0; c < 3; c++) {
      pen.begin();
      let any = false;
      for (const t of s.towers) {
        if (t.kind !== 'firewall' || !this.active.has(t.id)) continue;
        const R = (TOWERS.firewall.levels[t.level]?.range ?? 0) * TILE;
        let n = clamp(Math.round((2 * Math.PI * R) / 6), 16, 48);
        if (lite) n >>= 1;
        ring(pen, t.col * TILE + 8, t.row * TILE + 8, R, n, 1, 3, c, shift);
        any = true;
      }
      if (any) pen.fill(FIRE_RING[c]!, 0.8);
    }
  }

  /** 오라 도구 한 종류의 사거리 점 둘레 (옅게). gap: 점 사이 (논리 픽셀) */
  private edge(s: State, kind: TowerId, color: string, gap = 8, lo = 12, hi = 40, alpha = 0.25): void {
    const pen = this.pen;
    let any = false;
    pen.begin();
    for (const t of s.towers) {
      if (t.kind !== kind || this.arriving.has(`${t.col},${t.row}`)) continue;
      const R = (TOWERS[kind].levels[t.level]?.range ?? 0) * TILE;
      ring(pen, t.col * TILE + 8, t.row * TILE + 8, R, clamp(Math.round((2 * Math.PI * R) / gap), lo, hi), 1);
      any = true;
    }
    if (any) pen.fill(color, alpha);
  }

  /** 러버덕이 꽥 할 때의 물결 (박자에서) */
  private ripples(s: State, now: number, lite: boolean): void {
    for (const t of s.towers) {
      if (t.kind !== 'duck') continue;
      const p = this.pulses.get(t.id);
      if (!p) continue;
      const tt = now - p.at;
      if (tt < 0 || tt >= RIPPLE_MS + RIPPLE_GAP) continue;
      paintRipple(this.pen, t.col * TILE + 8, t.row * TILE + 8, (TOWERS.duck.levels[t.level]?.range ?? 0) * TILE, tt, lite);
    }
  }

  /** 한 층의 효과들 */
  private pass(layer: number, now: number): void {
    const pc = this.pc;
    for (const f of this.fx) {
      if (!(f.layers & layer) || now < f.born) continue;
      if (!paintFx(pc, f, layer, (now - f.born) / f.q)) this.paintOld(f, now);
    }
    this.ctx.globalAlpha = 1;
    this.pen.map();
  }

  /** 도구 그림 위에 공격 장면을 덧그린다 (위로 2 픽셀 더 크다). 도구와 같은 자리 · 크기 계산 */
  private overlay(over: HTMLCanvasElement, base: HTMLCanvasElement, cx: number, cy: number, alpha: number): void {
    const s = this.scale;
    const w = Math.round(base.width * s);
    const h = Math.round(base.height * s);
    const top = Math.round(FIRE_TOP * s);
    if (alpha !== 1) this.ctx.globalAlpha = alpha;
    this.ctx.drawImage(over, Math.round(this.px(cx, 'x') - w / 2), Math.round(this.px(cy, 'y') - h / 2) - top, w, h + top);
    if (alpha !== 1) this.ctx.globalAlpha = 1;
  }

  /** 날아가는 탄의 꼬리: 쏜 도구 (같은 종류 가운데 가장 가까운 것) 반대쪽으로 */
  private trail(s: State, sh: Shot): void {
    let best: Tower | null = null;
    let bd = Infinity;
    for (const t of s.towers) {
      if (t.kind !== sh.tower) continue;
      const r = (TOWERS[t.kind].levels[t.level]?.range ?? 0) + 1;
      const d = (t.col + 0.5 - sh.x) ** 2 + (t.row + 0.5 - sh.y) ** 2;
      if (d <= r * r && d < bd) {
        bd = d;
        best = t;
      }
    }
    if (!best || bd <= 0) return;
    const l = Math.sqrt(bd);
    const ux = (sh.x - best.col - 0.5) / l;
    const uy = (sh.y - best.row - 0.5) / l;
    const x = sh.x * TILE;
    const y = sh.y * TILE;
    const tx = best.col * TILE + 8;
    const ty = best.row * TILE + 8;
    // 쏜 도구 그림 (14×14 와 외곽선) 위에는 꼬리를 그리지 않는다 (막 나온 탄)
    const off = (px: number, py: number): boolean => Math.abs(px - tx) > 8 || Math.abs(py - ty) > 8;
    const pen = this.pen;
    if (sh.tower === 'log') {
      const ax = Math.round(x - 5 * ux);
      const ay = Math.round(y - 5 * uy);
      if (off(ax, ay)) {
        pen.begin();
        pen.dot(ax, ay, 2);
        pen.fill(PAL.l!, 0.55);
      }
      const bx = Math.round(x - 8 * ux);
      const by = Math.round(y - 8 * uy);
      if (off(bx, by)) {
        pen.begin();
        pen.box(bx, by, 1, 1);
        pen.fill(PAL.l!, 0.3);
      }
    } else {
      const ax = Math.round(x - 4 * ux);
      const ay = Math.round(y - 4 * uy) + 1;
      if (off(ax, ay)) {
        pen.begin();
        pen.box(ax, ay, 1, 1);
        pen.fill(PAL.G!, 0.7);
      }
    }
    this.ctx.globalAlpha = 1;
  }

  /** 3.0.0 까지의 효과 (칸 좌표) */
  private paintOld(f: Fx, now: number): void {
    const ctx = this.ctx;
    const sc = this.scale;
    const k = (now - f.born) / f.life;
    ctx.globalAlpha = Math.max(0, 1 - k);
    if (f.kind === 'pop') {
      const r = Math.round((2 + k * 5) * sc);
      ctx.fillStyle = f.color;
      const x = this.px(f.x, 'x');
      const y = this.px(f.y, 'y');
      ctx.fillRect(x - r, y - sc, sc * 2, sc * 2);
      ctx.fillRect(x + r - sc * 2, y - sc, sc * 2, sc * 2);
      ctx.fillRect(x - sc, y - r, sc * 2, sc * 2);
      ctx.fillRect(x - sc, y + r - sc * 2, sc * 2, sc * 2);
    } else if (f.kind === 'ring') {
      // git merge 의 고리 (드물어서 원으로 둔다)
      ctx.strokeStyle = f.color;
      ctx.lineWidth = 2 * sc;
      ctx.beginPath();
      ctx.arc(this.px(f.x, 'x'), this.px(f.y, 'y'), (f.r ?? 1) * TILE * sc * (0.5 + k * 0.5), 0, Math.PI * 2);
      ctx.stroke();
    } else if (f.kind === 'beam') {
      ctx.strokeStyle = f.color;
      ctx.lineWidth = Math.max(1, Math.round((1 - k) * 3)) * sc;
      ctx.beginPath();
      ctx.moveTo(this.px(f.x, 'x'), this.px(f.y, 'y') - 4 * sc);
      ctx.lineTo(this.px(f.x2!, 'x'), this.px(f.y2!, 'y'));
      ctx.stroke();
    } else if (f.kind === 'text') {
      // 글자 모양은 한 번만 정한다 (font 를 넣을 때마다 글꼴 문자열을 다시 읽어 느리다)
      if (!this.fontSet) {
        ctx.font = `${6 * sc}px Galmuri11, monospace`;
        ctx.textAlign = 'center';
        this.fontSet = true;
      }
      ctx.fillStyle = '#11111b';
      // 맵 위쪽 끝에서는 더 오르지 않는다 (글자가 맵 밖으로 잘리지 않게)
      const y = this.px(Math.max(TEXT_TOP, f.y - k * 0.6), 'y');
      ctx.fillText(f.text!, this.px(f.x, 'x') + sc, y + sc);
      ctx.fillStyle = f.color;
      ctx.fillText(f.text!, this.px(f.x, 'x'), y);
    } else if (f.kind === 'knock') {
      // 밀리기 전 자리에서 먼지가 인다 (밀린 길은 ⏪ 가 보여 준다)
      const spread = 0.12 + easeOut(k) * 0.3;
      ctx.fillStyle = '#7f849c';
      for (const [ox, oy] of [[-1, 0.4], [1, 0.4], [-0.6, -0.5], [0.6, -0.5]] as const) {
        const cx = this.px(f.x + ox * spread, 'x');
        const cy = this.px(f.y + oy * spread + k * 0.1, 'y');
        ctx.fillRect(Math.round(cx - sc), Math.round(cy - sc), 2 * sc, 2 * sc);
      }
    } else if (f.kind === 'debris') {
      // 부딪힌 벽에서 조각이 되튀어 흩어진다 (벽 = 회색, 가시 = 빨강)
      const dx = f.dx ?? 0;
      const dy = f.dy ?? 0;
      const d = easeOut(k) * 0.42;
      ctx.fillStyle = f.color;
      for (let i = -2; i <= 2; i++) {
        const ax = -dx * 0.7 + -dy * i * 0.55;
        const ay = -dy * 0.7 + dx * i * 0.55;
        const px = this.px(f.x + ax * d, 'x');
        const py = this.px(f.y + ay * d + k * k * 0.25, 'y');
        const size = (i === 0 ? 3 : 2) * sc;
        ctx.fillRect(Math.round(px - size / 2), Math.round(py - size / 2), size, size);
      }
    } else if (f.kind === 'crumble') {
      // 낭떠러지 가장자리의 부스러기가 구멍 속으로 떨어진다
      const dx = f.dx ?? 0;
      const dy = f.dy ?? 0;
      ctx.fillStyle = f.color;
      for (let i = -1; i <= 1; i++) {
        const t = Math.min(1, Math.max(0, k * 1.3 - Math.abs(i) * 0.15));
        const px = this.px(f.x + dx * t * 0.35 + -dy * i * 0.25, 'x');
        const py = this.px(f.y + dy * t * 0.35 + dx * i * 0.25 + t * 0.1, 'y');
        const size = Math.max(1, Math.round((1 - t) * 2 + 0.5)) * sc;
        ctx.fillRect(Math.round(px - size / 2), Math.round(py - size / 2), size, size);
      }
    } else if (f.kind === 'drop') {
      // 위에서 떨어지다(ease-in) 닿으면 살짝 눌렸다가 사라진다
      const fall = Math.min(1, k / 0.75);
      const y = f.y - 1.4 * (1 - fall * fall);
      const img = this.spr.box;
      const squash = k > 0.75 ? 1 - (k - 0.75) * 1.2 : 1;
      const w = Math.round(img.width * sc * (2 - squash));
      const h = Math.max(1, Math.round(img.height * sc * squash));
      ctx.globalAlpha = k > 0.75 ? Math.max(0, 1 - (k - 0.75) * 4) : 1;
      ctx.drawImage(img, Math.round(this.px(f.x, 'x') - w / 2), Math.round(this.px(y, 'y') + (img.height * sc) / 2 - h), w, h);
    } else if (f.kind === 'streak') {
      // 빛줄기: 머리 네모와 뒤따르는 작은 네모들
      const head = easeOut(k);
      for (let i = 0; i < 5; i++) {
        const t = Math.max(0, head - i * 0.12);
        const cx = this.px(f.x + (f.x2! - f.x) * t, 'x');
        const cy = this.px(f.y + (f.y2! - f.y) * t, 'y');
        const size = (i === 0 ? 4 : 3 - Math.min(2, i * 0.5)) * sc;
        ctx.globalAlpha = 1 - i * 0.18;
        ctx.fillStyle = '#11111b';
        ctx.fillRect(Math.round(cx - size / 2 - sc / 2), Math.round(cy - size / 2 - sc / 2), size + sc, size + sc);
        ctx.fillStyle = i === 0 ? '#eff1f5' : f.color;
        ctx.fillRect(Math.round(cx - size / 2), Math.round(cy - size / 2), size, size);
      }
    } else if (f.kind === 'fall' && f.enemy) {
      // 장갑이 닿을 때까지 (v ms) 그 자리에 있다가, 구멍 쪽으로 밀려가다(앞 35%) 작아지고 어두워지며 가라앉는다
      const hold = f.v ?? 0;
      const kk = Math.max(0, now - f.born - hold) / Math.max(1, f.life - hold);
      const m = easeOut(Math.min(1, kk / 0.35));
      const sink = Math.max(0, (kk - 0.2) / 0.8);
      const cx = f.x + (f.x2! - f.x) * m;
      const cy = f.y + (f.y2! - f.y) * m + sink * 0.12;
      const size = 1 - 0.85 * sink;
      // 얼어 있던 버그는 얼음 빛 그대로 떨어진다
      const img = (f.ice ? this.spr.enemyFrozen : this.spr.enemy)[f.enemy];
      // 사라져 있던 깨지는 테스트는 반투명 그대로 (버그 차례와 같은 0.3)
      const base = f.ghost ? 0.3 : 1;
      if (img) {
        ctx.globalAlpha = base;
        const w = Math.max(1, Math.round(img.width * sc * size));
        const h = Math.max(1, Math.round(img.height * sc * size));
        const ix = Math.round(this.px(cx, 'x') - w / 2);
        const iy = Math.round(this.px(cy, 'y') - h / 2);
        ctx.drawImage(img, ix, iy, w, h);
        // 버티는 동안 (장갑이 닿기 전) 은 얼음 귀퉁이 · 체력 막대도 그대로 (버그 차례에 그리던 자리 · 모양): 장갑이 닿을 때 버그와 함께 사라진다
        if (now - f.born < hold) {
          // 반투명은 버그 그림만 (버그 차례처럼 막대 · 얼음 귀퉁이는 그대로 진하게)
          ctx.globalAlpha = 1;
          if (f.ice) paintIceAt(this.pen, ix, iy, img.width);
          if (f.hp !== undefined) {
            const bw = barWidth(img.width);
            this.hpBar(this.px(cx, 'x') - Math.round((bw * sc) / 2), this.px(cy, 'y') + Math.round((img.height / 2 + 1) * sc), bw, f.hp);
          }
        }
        // 버티는 동안 (장갑이 닿기 전) 은 그림자가 없다
        if (sink > 0) {
          ctx.globalAlpha = Math.min(1, sink * 1.4) * base;
          ctx.drawImage(this.spr.enemyShade[f.enemy], ix, iy, w, h);
        }
      }
    }
    ctx.globalAlpha = 1;
  }

  /** 부딪힘 효과를 그 자리에 가장 가까운 버그에게 붙인다 (그때가 된 뒤 처음 한 번). 버그 id → 부딪힘 */
  private resolveBumps(now: number): Map<number, Bump> {
    const out = this.bumpOf;
    out.clear();
    if (!this.bumps.length) return out;
    this.bumps = this.bumps.filter((b) => now - b.born < b.life);
    for (const b of this.bumps) {
      if (now < b.born) continue;
      if (b.id === undefined) {
        const i = this.bugs.nearest(b.x, b.y, 0.8);
        b.id = i >= 0 ? this.bugs.id[i]! : -1;
      }
      if (b.id >= 0) out.set(b.id, b);
    }
    return out;
  }

  /** 밀쳐 넣을 칸: 칸 네 귀퉁이에 깜빡이는 꺾쇠 (낭떠러지 = 흰색, 가시 = 빨강) */
  private hazardMarks(hints: ReadonlyMap<string, 'pit' | 'spike'>, now: number): void {
    const ctx = this.ctx;
    const sc = this.scale;
    ctx.globalAlpha = 0.65 + 0.35 * Math.sin(now / 140);
    const len = 5 * sc;
    const w = 2 * sc;
    for (const [key, kind] of hints) {
      const [col, row] = key.split(',').map(Number) as [number, number];
      const x0 = this.px(col, 'x') + sc;
      const y0 = this.px(row, 'y') + sc;
      const x1 = this.px(col + 1, 'x') - sc;
      const y1 = this.px(row + 1, 'y') - sc;
      for (const color of ['#11111b', kind === 'pit' ? '#eff1f5' : '#f38ba8']) {
        // 외곽선 색을 한 픽셀 밀어 먼저 그려 어두운 바닥 위에서도 보이게
        const o = color === '#11111b' ? sc : 0;
        ctx.fillStyle = color;
        for (const [cx, cy, sx, sy] of [[x0, y0, 1, 1], [x1, y0, -1, 1], [x0, y1, 1, -1], [x1, y1, -1, -1]] as const) {
          ctx.fillRect(sx > 0 ? cx + o : cx - len + o, sy > 0 ? cy + o : cy - w + o, len, w);
          ctx.fillRect(sx > 0 ? cx + o : cx - w + o, sy > 0 ? cy + o : cy - len + o, w, len);
        }
      }
    }
    ctx.globalAlpha = 1;
  }

  /** 그림의 왼쪽 위를 (x, y) 칸 좌표에 맞춰 그린다 (픽셀이 칸 격자에 맞게) */
  private blitTopLeft(img: HTMLCanvasElement, x: number, y: number, alpha = 1): void {
    const s = this.scale;
    if (alpha !== 1) this.ctx.globalAlpha = alpha;
    this.ctx.drawImage(img, this.px(x, 'x'), this.px(y, 'y'), Math.round(img.width * s), Math.round(img.height * s));
    if (alpha !== 1) this.ctx.globalAlpha = 1;
  }

  /** 칸 네 귀퉁이의 꺾쇠 (외곽선 위에 색). len: 꺾쇠 길이 (논리 픽셀) */
  private corners(col: number, row: number, color: string, alpha: number, len: number): void {
    const ctx = this.ctx;
    const sc = this.scale;
    const L = len * sc;
    const w = sc;
    const x0 = this.px(col, 'x');
    const y0 = this.px(row, 'y');
    const x1 = this.px(col + 1, 'x');
    const y1 = this.px(row + 1, 'y');
    ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
    for (const [c, o] of [['#11111b', w], [color, 0]] as const) {
      ctx.fillStyle = c;
      for (const [cx, cy, sx, sy] of [[x0, y0, 1, 1], [x1, y0, -1, 1], [x0, y1, 1, -1], [x1, y1, -1, -1]] as const) {
        const ox = sx > 0 ? cx + o : cx - L - o;
        const oy = sy > 0 ? cy + o : cy - w - o;
        ctx.fillRect(ox, oy, L, w);
        ctx.fillRect(sx > 0 ? cx + o : cx - w - o, sy > 0 ? cy + o : cy - L - o, w, L);
      }
    }
    ctx.globalAlpha = 1;
  }

  /** 커피를 받는 도구 위로 김 두 줄기가 오른다 */
  private steam(col: number, row: number, now: number): void {
    const ctx = this.ctx;
    const sc = this.scale;
    for (let i = 0; i < 2; i++) {
      const k = ((now / 700 + i * 0.5 + col * 0.13 + row * 0.29) % 1 + 1) % 1;
      const x = this.px(col + 0.3 + i * 0.4 + Math.sin(k * Math.PI * 2) * 0.05, 'x');
      const y = this.px(row + 0.25 - k * 0.35, 'y');
      ctx.globalAlpha = 0.8 * (1 - k);
      ctx.fillStyle = '#bac2de';
      ctx.fillRect(x, y, 2 * sc, 2 * sc);
    }
    ctx.globalAlpha = 1;
  }

  private rangeCircle(cx: number, cy: number, range: number): void {
    const ctx = this.ctx;
    ctx.fillStyle = C.range;
    ctx.strokeStyle = C.rangeEdge;
    ctx.lineWidth = this.scale;
    ctx.setLineDash([3 * this.scale, 3 * this.scale]);
    ctx.beginPath();
    ctx.arc(this.px(cx, 'x'), this.px(cy, 'y'), range * TILE * this.scale, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.setLineDash([]);
  }}
