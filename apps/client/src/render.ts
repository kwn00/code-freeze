/**
 * 캔버스 그리기. 맵(9×13 칸)을 정수 배율로 키워서 픽셀이 뭉개지지 않게 한다.
 * 논리 좌표: 칸 하나 = TILE(16) 픽셀. 화면 좌표 = 논리 × scale + 여백.
 */
import { COLS, ENEMIES, ROWS, TILE, TOWERS, type Cell, type EnemyId, type TowerId } from '@code-freeze/shared';
import { DEFAULT_MAP, enemyPos, mapGeo, type GameEvent, type MapId, type State } from '@code-freeze/shared';
import { tierColor } from './art';
import { payoutOf } from './kit';
import type { Sprites } from './sprites';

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

interface Fx {
  /**
   * pop: 작은 터짐 / beam: 빔 / text: 떠오르는 글자 / ring: 퍼지는 고리 /
   * knock: 뒤로 밀린 자국 (x,y → x2,y2) / shock: 밀치는 충격파 / debris: 부딪혀 튀는 조각 (dx,dy 쪽 벽) /
   * crumble: 낭떠러지 가장자리에서 떨어지는 부스러기 / fall: 낭떠러지로 떨어지는 버그 (x,y → 구멍 x2,y2) /
   * drop: npm install 상자가 칸에 떨어진다 (3.0.0) / streak: git merge 로 (x,y) 의 도구가 (x2,y2) 로 빨려 간다 (3.0.0)
   */
  kind: 'pop' | 'beam' | 'text' | 'ring' | 'knock' | 'shock' | 'debris' | 'crumble' | 'fall' | 'drop' | 'streak';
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
}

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

/** 빔 색 (타워마다) */
const BEAM: Partial<Record<TowerId, string>> = { regex: '#cba6f7', lb: '#94e2d5', revert: '#f9e2af' };

const easeOut = (k: number): number => 1 - (1 - k) * (1 - k);

/** npm install 상자가 떨어지는 시간 (ms). 닿을 때까지 그 칸의 도구를 그리지 않는다 */
const DROP_MS = 260;
/** git merge 빛줄기가 날아가는 시간 (ms) */
const STREAK_MS = 200;

function hash(a: number, b: number): number {
  let h = (a * 374761393 + b * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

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
  private bumps: Bump[] = [];
  /** 밀치는 타워가 마지막으로 밀친 때 ("col,row" → 시각): 장갑이 앞으로 나간다 */
  private punched = new Map<string, number>();
  /** npm install 상자가 아직 떨어지는 칸 ("col,row" → 닿는 시각): 닿을 때까지 그 칸의 도구를 그리지 않는다 (3.0.0) */
  private arriving = new Map<string, number>();
  private floor: HTMLCanvasElement | null = null;
  /** floor 를 구운 맵 (맵이 바뀌면 다시 굽는다) */
  private floorMap: MapId | null = null;
  shake = 0;

  constructor(
    readonly canvas: HTMLCanvasElement,
    readonly spr: Sprites,
  ) {
    this.ctx = canvas.getContext('2d')!;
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
    if (this.fx.length >= MAX_FX) this.fx.splice(0, this.fx.length - MAX_FX + 1);
    this.fx.push(f);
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

  /** 시뮬레이션이 남긴 일을 효과로 바꾼다. s: 지금 그리는 상태 (바운티가 선 자리를 찾는다) */
  consume(events: readonly GameEvent[], now: number, s?: State | null): void {
    for (const e of events) {
      if (e.t === 'hit') {
        if (e.splash > 0) this.addFx({ kind: 'ring', x: e.x, y: e.y, r: e.splash, color: '#a6e3a1', born: now, life: 260 });
        else this.addFx({ kind: 'pop', x: e.x, y: e.y, color: '#f9e2af', born: now, life: 140 });
      } else if (e.t === 'beam') {
        this.addFx({ kind: 'beam', x: e.x1, y: e.y1, x2: e.x2, y2: e.y2, color: BEAM[e.tower] ?? '#89dceb', born: now, life: e.tower === 'ai' ? 160 : 200 });
      } else if (e.t === 'stun') {
        this.addFx({ kind: 'ring', x: e.x, y: e.y, r: e.r, color: '#eff1f5', born: now, life: 320 });
      } else if (e.t === 'kill') {
        this.addFx({ kind: 'pop', x: e.x, y: e.y, color: '#f38ba8', born: now, life: 220 });
        this.addFx({ kind: 'text', x: e.x, y: e.y - 0.3, text: `+${e.bounty}`, color: '#f9e2af', born: now, life: 650 });
      } else if (e.t === 'knock') {
        // 뒤로 밀렸다: 버그는 다음 상태까지 길을 따라 뒤로 미끄러진다 (view.ts). 여기서는 먼지와 노란 자국만
        this.addFx({ kind: 'knock', x: e.x1, y: e.y1, x2: e.x2, y2: e.y2, color: '#f9e2af', born: now, life: 420 });
      } else if (e.t === 'shove') {
        this.addFx({ kind: 'shock', x: e.x, y: e.y, r: e.r, color: '#fab387', born: now, life: 300 });
        this.punched.set(`${Math.floor(e.x)},${Math.floor(e.y)}`, now);
      } else if (e.t === 'slam') {
        // 부딪힌 곳: 버그가 선 칸의 그쪽 가장자리
        const ix = e.x + e.dx * 0.45;
        const iy = e.y + e.dy * 0.45;
        if (e.hazard === 'pit') {
          // 무거워서 버텼다: 가장자리 부스러기만 떨어지고 버그는 휘청인다
          this.addFx({ kind: 'crumble', x: ix, y: iy, dx: e.dx, dy: e.dy, color: '#7f849c', born: now, life: 420 });
        } else if (e.hazard === 'spike') {
          this.addFx({ kind: 'pop', x: ix, y: iy, color: '#eff1f5', born: now, life: 120 });
          this.addFx({ kind: 'debris', x: ix, y: iy, dx: e.dx, dy: e.dy, color: '#f38ba8', born: now, life: 320 });
        } else {
          this.addFx({ kind: 'debris', x: ix, y: iy, dx: e.dx, dy: e.dy, color: '#9399b2', born: now, life: 260 });
        }
        if (this.bumps.length >= MAX_BUMPS) this.bumps.shift();
        this.bumps.push({ x: e.x, y: e.y, dx: e.dx, dy: e.dy, wobble: e.hazard === 'pit', born: now, life: e.hazard === 'pit' ? 520 : 200 });
      } else if (e.t === 'fall') {
        // 낭떠러지로 떨어졌다: 그 버그가 구멍 쪽으로 밀려 작아지고 어두워지며 사라진다
        const [cx, cy] = this.pitCenter(e.x, e.y, e.dx, e.dy);
        this.addFx({ kind: 'fall', x: e.x, y: e.y, x2: cx, y2: cy, enemy: e.kind, color: '', born: now, life: 560 });
        this.addFx({ kind: 'pop', x: cx, y: cy, color: '#585b70', born: now + 440, life: 200 });
        this.addFx({ kind: 'text', x: e.x, y: e.y - 0.3, text: `+${e.bounty}`, color: '#f9e2af', born: now, life: 650 });
      } else if (e.t === 'install') {
        // 상자가 위에서 떨어져 칸에 닿으면 열리며 도구가 나온다
        const x = e.col + 0.5;
        const y = e.row + 0.5;
        this.addFx({ kind: 'drop', x, y, color: '', born: now, life: DROP_MS });
        this.arriving.set(`${e.col},${e.row}`, now + DROP_MS);
        this.addFx({ kind: 'pop', x, y: y + 0.2, color: '#bac2de', born: now + DROP_MS, life: 200 });
      } else if (e.t === 'merge') {
        // 다른 하나가 빛줄기로 빨려 와 번쩍, 새 ★ 이 떠오른다
        const color = tierColor(e.level);
        const x = e.col + 0.5;
        const y = e.row + 0.5;
        this.addFx({ kind: 'streak', x: e.col2 + 0.5, y: e.row2 + 0.5, x2: x, y2: y, color, born: now, life: STREAK_MS });
        this.addFx({ kind: 'ring', x, y, r: 0.9, color, born: now + STREAK_MS - 40, life: 360 });
        this.addFx({ kind: 'pop', x, y, color: '#eff1f5', born: now + STREAK_MS - 40, life: 220 });
        this.addFx({ kind: 'text', x, y: y - 0.45, text: `★${e.level + 1}`, color, born: now + STREAK_MS - 40, life: 1000 });
      } else if (e.t === 'wave_clear' && e.payout > 0 && s) {
        // 버그 바운티: 선 자리마다 받은 SP
        for (const t of s.towers) {
          const p = payoutOf(s, t);
          if (p <= 0) continue;
          this.addFx({ kind: 'text', x: t.col + 0.5, y: t.row + 0.1, text: `+${p} SP`, color: '#f9e2af', born: now, life: 1400 });
          this.addFx({ kind: 'pop', x: t.col + 0.5, y: t.row + 0.5, color: '#f9e2af', born: now, life: 260 });
        }
      } else if (e.t === 'leak') {
        this.shake = 6;
        // 마지막으로 그린 맵의 prod 위에 (효과는 그 판의 상태와 함께 온다)
        const [px, py] = mapGeo(this.floorMap ?? DEFAULT_MAP).prod;
        this.addFx({ kind: 'text', x: px + 0.5, y: py, text: `-${e.amount}`, color: '#f38ba8', born: now, life: 800 });
      }
    }
  }

  draw(s: State, now: number, opts: DrawOpts): void {
    const ctx = this.ctx;
    const sc = this.scale;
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

    // prod 서버
    const [pc, pr] = mapGeo(s.map).prod;
    this.blit(this.spr.prod, pc + 0.5, pr + 0.5);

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

    // 도구 (위에서 아래 순서로 그려서 겹침이 자연스럽게)
    const towers = [...s.towers].sort((a, b) => a.row - b.row);
    for (const [k, at] of this.arriving) if (now >= at) this.arriving.delete(k);
    for (const t of towers) {
      const def = TOWERS[t.kind];
      const lv = def.levels[t.level]!;
      // 상자가 아직 떨어지는 중이면 도구는 상자가 닿은 뒤에 나온다
      if (this.arriving.has(`${t.col},${t.row}`)) continue;
      // 오라 타워는 둘레가 은은하게
      if (def.attack === 'aura') {
        ctx.fillStyle = t.kind === 'duck' ? 'rgba(249, 226, 175, 0.07)' : 'rgba(250, 179, 135, 0.09)';
        ctx.beginPath();
        ctx.arc(this.px(t.col + 0.5, 'x'), this.px(t.row + 0.5, 'y'), lv.range * TILE * sc, 0, Math.PI * 2);
        ctx.fill();
      }
      const bob = t.kind === 'duck' ? Math.round(Math.sin(now / 300 + t.id) * 0.6) / TILE : 0;
      // 밀치는 타워: 밀친 직후 장갑이 앞으로 두 픽셀 나갔다 돌아온다
      let punch = 0;
      if (def.attack === 'shove') {
        const at = this.punched.get(`${t.col},${t.row}`);
        if (at !== undefined && now - at < 180) punch = Math.round(Math.sin(((now - at) / 180) * Math.PI) * 2) / TILE;
      }
      // 합칠 짝이 있으면 그 칸 귀퉁이에 등급 색 꺾쇠 (짝을 고르는 중이면 누를 짝이 뚜렷하게 깜빡인다)
      const partner = !!opts.partners?.has(t.id);
      if (partner) this.corners(t.col, t.row, '#eff1f5', 0.6 + 0.4 * Math.sin(now / 110), 4);
      else if (opts.paired?.has(t.id) && !opts.partners) this.corners(t.col, t.row, tierColor(t.level), 0.45 + 0.2 * Math.sin(now / 400), 3);
      // 짝을 고르는 동안 짝이 아닌 도구는 흐리게
      const dim = opts.partners && !partner && !(sel && sel.id === t.id) ? 0.45 : 1;
      this.blit(this.spr.towerTier[t.kind][t.level] ?? this.spr.tower[t.kind], t.col + 0.5 + punch, t.row + 0.5 + bob, dim);
      // ★ 표시: 오른쪽 아래 (작은 별 + 숫자, 등급 색)
      const badge = this.spr.star[t.level];
      if (badge) this.blitTopLeft(badge, t.col + (TILE - badge.width + 1) / TILE, t.row + (TILE - badge.height + 1) / TILE, dim);
      if (opts.buffed?.has(t.id)) this.steam(t.col, t.row, now);
      if (sel && sel.id === t.id) {
        ctx.strokeStyle = '#f9e2af';
        ctx.lineWidth = sc;
        ctx.strokeRect(this.px(t.col, 'x') + sc / 2, this.px(t.row, 'y') + sc / 2, TILE * sc - sc, TILE * sc - sc);
      }
    }

    // 버그 (멀리 간 것을 위에)
    const enemies = [...s.enemies].sort((a, b) => a.dist - b.dist);
    const bumpOf = this.resolveBumps(s, now);
    for (const e of enemies) {
      let [x, y] = enemyPos(s, e);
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
      const img = e.flash > 0 ? this.spr.enemyFlash[e.kind] : e.stunLeft > 0 ? this.spr.enemyFrozen[e.kind] : this.spr.enemy[e.kind];
      // 깨지는 테스트가 사라져 있는 동안은 반투명 (겨냥되지 않는다)
      this.blit(img, x, y + (e.stunLeft > 0 ? 0 : wobble), e.age < 0 ? 0.3 : 1);
      if (e.burnLeft > 0 && Math.floor(now / 100) % 2 === 0) {
        ctx.fillStyle = '#fab387';
        ctx.fillRect(this.px(x, 'x') - sc, this.px(y, 'y') - (img.height / 2 + 3) * sc, 2 * sc, 2 * sc);
      }
      if (e.slow < 1) {
        ctx.fillStyle = '#89dceb';
        ctx.fillRect(this.px(x, 'x') + 3 * sc, this.px(y, 'y') - (img.height / 2 + 3) * sc, 2 * sc, 2 * sc);
      }
      if (e.hp < e.maxHp || def.boss) {
        const w = Math.max(10, Math.round(img.width * 0.9));
        const bx = this.px(x, 'x') - Math.round((w * sc) / 2);
        const by = this.px(y, 'y') + Math.round((img.height / 2 + 1) * sc);
        ctx.fillStyle = C.hpBack;
        ctx.fillRect(bx - sc, by - sc, (w + 2) * sc, 4 * sc);
        const k = Math.max(0, e.hp / e.maxHp);
        ctx.fillStyle = k > 0.35 ? C.hp : C.hpLow;
        ctx.fillRect(bx, by, Math.round(w * k) * sc, 2 * sc);
      }
    }

    // 탄
    for (const sh of s.shots) {
      const img = this.spr.shot[sh.tower];
      if (img) this.blit(img, sh.x, sh.y);
    }

    // 효과
    this.fx = this.fx.filter((f) => now - f.born < f.life);
    for (const f of this.fx) {
      if (now < f.born) continue;
      const k = (now - f.born) / f.life;
      ctx.globalAlpha = 1 - k;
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
        ctx.font = `${6 * sc}px Galmuri11, monospace`;
        ctx.textAlign = 'center';
        ctx.fillStyle = '#11111b';
        const y = this.px(f.y - k * 0.6, 'y');
        ctx.fillText(f.text!, this.px(f.x, 'x') + sc, y + sc);
        ctx.fillStyle = f.color;
        ctx.fillText(f.text!, this.px(f.x, 'x'), y);
      } else if (f.kind === 'knock') {
        // 밀리기 전 자리에서 먼지가 일고, 밀린 자리까지 노란 점이 남았다 사라진다
        const sq = (cx: number, cy: number, size: number, color: string): void => {
          ctx.fillStyle = color;
          ctx.fillRect(Math.round(this.px(cx, 'x') - (size * sc) / 2), Math.round(this.px(cy, 'y') - (size * sc) / 2), size * sc, size * sc);
        };
        const spread = 0.12 + easeOut(k) * 0.3;
        for (const [ox, oy] of [[-1, 0.4], [1, 0.4], [-0.6, -0.5], [0.6, -0.5]] as const) sq(f.x + ox * spread, f.y + oy * spread + k * 0.1, 2, '#7f849c');
        for (let i = 1; i <= 3; i++) {
          const t = i / 4;
          sq(f.x + (f.x2! - f.x) * t, f.y + (f.y2! - f.y) * t, i === 3 ? 3 : 2, f.color);
        }
      } else if (f.kind === 'shock') {
        // 충격파: 굵은 고리 하나와 뒤따르는 가는 고리
        const cx = this.px(f.x, 'x');
        const cy = this.px(f.y, 'y');
        const R = (f.r ?? 1) * TILE * sc;
        ctx.strokeStyle = f.color;
        ctx.lineWidth = Math.max(1, Math.round((1 - k) * 3)) * sc;
        ctx.beginPath();
        ctx.arc(cx, cy, R * (0.25 + 0.75 * easeOut(k)), 0, Math.PI * 2);
        ctx.stroke();
        const k2 = Math.max(0, k - 0.25) / 0.75;
        if (k2 > 0) {
          ctx.lineWidth = sc;
          ctx.beginPath();
          ctx.arc(cx, cy, R * (0.2 + 0.7 * easeOut(k2)), 0, Math.PI * 2);
          ctx.stroke();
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
        ctx.globalAlpha = 1;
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
        ctx.globalAlpha = 1;
        const head = easeOut(k);
        ctx.fillStyle = f.color;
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
        // 구멍 쪽으로 밀려가다(앞 35%) 작아지고 어두워지며 가라앉는다
        ctx.globalAlpha = 1;
        const m = easeOut(Math.min(1, k / 0.35));
        const sink = Math.max(0, (k - 0.2) / 0.8);
        const cx = f.x + (f.x2! - f.x) * m;
        const cy = f.y + (f.y2! - f.y) * m + sink * 0.12;
        const size = 1 - 0.85 * sink;
        const img = this.spr.enemy[f.enemy];
        if (img) {
          const w = Math.max(1, Math.round(img.width * sc * size));
          const h = Math.max(1, Math.round(img.height * sc * size));
          const ix = Math.round(this.px(cx, 'x') - w / 2);
          const iy = Math.round(this.px(cy, 'y') - h / 2);
          ctx.drawImage(img, ix, iy, w, h);
          ctx.globalAlpha = Math.min(1, sink * 1.4);
          ctx.drawImage(this.spr.enemyShade[f.enemy], ix, iy, w, h);
        }
      }
      ctx.globalAlpha = 1;
    }
  }

  /** 부딪힘 효과를 그 자리에 가장 가까운 버그에게 붙인다 (처음 한 번). 버그 id → 부딪힘 */
  private resolveBumps(s: State, now: number): Map<number, Bump> {
    const out = new Map<number, Bump>();
    if (!this.bumps.length) return out;
    this.bumps = this.bumps.filter((b) => now - b.born < b.life);
    for (const b of this.bumps) {
      if (b.id === undefined) {
        let best = 0.8 * 0.8;
        b.id = -1;
        for (const e of s.enemies) {
          const [x, y] = enemyPos(s, e);
          const d = (x - b.x) ** 2 + (y - b.y) ** 2;
          if (d < best) {
            best = d;
            b.id = e.id;
          }
        }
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
  }
}
