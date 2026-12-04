/**
 * 공격 효과 그리기 (3.1.0 비주얼 패치). 무엇을 언제 띄울지는 render.ts, 계산은 attackfx.ts 가 하고, 여기서는 받은 캔버스에 그리기만 한다.
 * 모두 논리 픽셀(칸 하나 = 16) 의 네모로 그리고 양 끝을 캔버스 픽셀에 맞춰 반올림한다 (흐린 가장자리 · 곡선 · 그림자 · 선 긋기 없음).
 * 색은 art.ts 의 PAL 만 쓴다 (외곽선 k = #11111b).
 */
import { COLS, ENTER_DIST, TILE } from '@code-freeze/shared';
import { PAL } from './art';
import { AIR, BURST_MS, GROUND, MID, clamp, easeOut, fade, lineMatches, linePts, ringUnits, spokeAt, type BugCache, type Fx } from './attackfx';
import type { Sprite, Sprites } from './sprites';

/** 효과 색 (PAL 의 글자) */
const P = {
  k: PAL.k!,
  w: PAL.w!,
  g: PAL.g!,
  G: PAL.G!,
  y: PAL.y!,
  c: PAL.c!,
  o: PAL.o!,
  p: PAL.p!,
  P: PAL.P!,
  u: PAL.u!,
  b: PAL.b!,
  l: PAL.l!,
};

/**
 * 픽셀에 맞춘 그리기. 좌표는 논리 픽셀, 기준점(ox, oy) 은 캔버스 픽셀.
 * 기준점은 보통 맵의 왼쪽 위이고, 버그에 붙는 표시는 그 버그 그림의 왼쪽 위로 옮겨서 버그와 같은 격자에 그린다 (on → map 으로 돌아온다)
 */
export class Pen {
  ox = 0;
  oy = 0;
  sc = 1;
  /** 맵의 왼쪽 위 (캔버스 픽셀) */
  mx = 0;
  my = 0;
  constructor(readonly ctx: CanvasRenderingContext2D) {}

  /** 맵 기준점과 배율 (프레임마다) */
  setMap(mx: number, my: number, sc: number): void {
    this.mx = mx;
    this.my = my;
    this.sc = sc;
    this.map();
  }
  map(): void {
    this.ox = this.mx;
    this.oy = this.my;
  }
  /** 기준점을 캔버스 픽셀 (x, y) 로 */
  on(x: number, y: number): void {
    this.ox = x;
    this.oy = y;
  }
  X(lx: number): number {
    return this.ox + Math.round(lx * this.sc);
  }
  Y(ly: number): number {
    return this.oy + Math.round(ly * this.sc);
  }
  begin(): void {
    this.ctx.beginPath();
  }
  /** 네모 하나를 지금 길(path)에 더한다. 두 끝을 따로 반올림해서 배율이 소수여도 가장자리가 흐리지 않다 */
  box(lx: number, ly: number, w: number, h: number): void {
    const x = this.X(lx);
    const y = this.Y(ly);
    this.ctx.rect(x, y, this.X(lx + w) - x, this.Y(ly + h) - y);
  }
  /** 점 하나 (크기 s, (lx, ly) 가 가운데쯤) */
  dot(lx: number, ly: number, s: number): void {
    const o = s >> 1;
    this.box(lx - o, ly - o, s, s);
  }
  /** 모은 네모들을 한 번에 칠한다 */
  fill(color: string, alpha = 1): void {
    if (alpha <= 0) return;
    const c = this.ctx;
    c.globalAlpha = Math.min(1, alpha);
    c.fillStyle = color;
    c.fill();
  }
  /** 그림의 왼쪽 위를 (lx, ly) 에. srcW: 그림의 왼쪽 몇 칸만 (로그 줄이 찍히는 중), dstH: 높이를 바꿔 그린다 (도장이 눌린다) */
  blitTL(img: Sprite, lx: number, ly: number, alpha = 1, srcW = img.width, dstH = img.height): void {
    if (alpha <= 0 || srcW <= 0) return;
    const x = this.X(Math.round(lx));
    const y = this.Y(Math.round(ly));
    const c = this.ctx;
    c.globalAlpha = Math.min(1, alpha);
    c.drawImage(img, 0, 0, srcW, img.height, x, y, this.X(Math.round(lx) + srcW) - x, this.Y(Math.round(ly) + dstH) - y);
  }
  /** 그림의 가운데를 (lx, ly) 에 */
  blitC(img: Sprite, lx: number, ly: number, alpha = 1): void {
    this.blitTL(img, Math.round(lx - img.width / 2), Math.round(ly - img.height / 2), alpha);
  }
}

/** 그릴 때 함께 쓰는 것 (프레임마다 lite 만 바뀐다) */
export interface PaintCtx {
  pen: Pen;
  spr: Sprites;
  bugs: BugCache;
  /** 가벼운 모양 (덜 중요한 꾸밈을 뺀다) */
  lite: boolean;
  /** 움직임 줄이기 */
  calm: boolean;
}

/** 선 · 점을 담는 그릇 (다시 쓴다) */
const BUF: number[] = [];

/**
 * 둘레의 점 n 개를 지금 길에 더한다 (arc 대신). (i + shift) % mod === rem 인 점만 (invert 면 그 밖의 점만)
 */
export function ring(pen: Pen, cx: number, cy: number, R: number, n: number, size: number, mod = 1, rem = 0, shift = 0, invert = false): void {
  const u = ringUnits(n);
  for (let i = 0; i < n; i++) {
    if (((i + shift) % mod === rem) === invert) continue;
    pen.dot(cx + Math.round(R * u[i * 2]!), cy + Math.round(R * u[i * 2 + 1]!), size);
  }
}

/** 버그를 따라가는 표시의 자리: 그 버그 그림의 왼쪽 위 (캔버스 픽셀) 와 크기. 없으면 false */
function bugAt(bugs: BugCache, id: number, out: number[]): boolean {
  const i = bugs.index(id);
  if (i < 0 || Number.isNaN(bugs.gx[i]!)) return false;
  out[0] = bugs.gx[i]!;
  out[1] = bugs.gy[i]!;
  out[2] = bugs.w[i]!;
  out[3] = bugs.h[i]!;
  return true;
}
const AT: number[] = [0, 0, 0, 0];

/**
 * 3.1.0 의 효과 하나를 layer 층에 그린다. t: ×1 시간표로 지난 시간 (ms). 3.1.0 의 것이 아니면 false (render.ts 가 그린다)
 */
export function paintFx(c: PaintCtx, f: Fx, layer: number, t: number): boolean {
  switch (f.kind) {
    case 'chip':
      chip(c, f, t);
      return true;
    case 'splash':
      splash(c, f, layer, t);
      return true;
    case 'check':
      c.pen.blitC(c.spr.fx.check, f.x, f.y - 10 - Math.floor(t / 170), fade(t, 240, 340));
      return true;
    case 'laser':
      laser(c, f, t);
      return true;
    case 'lockon':
      lockon(c, f, t);
      return true;
    case 'bits':
      bits(c, f, t);
      return true;
    case 'scan':
      scan(c, f, layer, t);
      return true;
    case 'burst':
      burst(c, f, layer, t);
      return true;
    case 'locks':
      locks(c, f, t);
      return true;
    case 'chain':
      chain(c, f, layer, t);
      return true;
    case 'undo':
      undo(c, f, t);
      return true;
    case 'rewind':
      rewind(c, f, layer, t);
      return true;
    case 'fist':
      fist(c, f, layer, t);
      return true;
    case 'pow':
      c.pen.blitC(c.spr.fx.pow, f.x, f.y, fade(t, 90, 140));
      return true;
    case 'ember':
      ember(c, f, t);
      return true;
    case 'quack':
      c.pen.blitC(c.spr.fx.question, f.x, f.y - Math.floor(t / 350), fade(t, 500, 700));
      return true;
    case 'cup':
      cup(c, f, t);
      return true;
    case 'coin':
      coin(c, f, t);
      return true;
    case 'stamp':
      stamp(c, f, t);
      return true;
    default:
      return false;
  }
}

/** console.log(): 맞은 버그 머리 위에 로그 한 줄이 찍히고 (> 부터 왼쪽에서 타자), 조금 떠올라 사라진다. (x, y) = 종이의 왼쪽 위 */
function chip(c: PaintCtx, f: Fx, t: number): void {
  const img = f.v ? c.spr.fx.logLineB : c.spr.fx.logLineA;
  const cols = t < 60 ? clamp(3 + Math.floor(t / 6), 3, img.width) : img.width;
  const rise = t < 120 ? 0 : Math.min(2, Math.floor((t - 120) / 60));
  c.pen.blitTL(img, f.x, f.y - rise, fade(t, 180, 300), cols);
}

/** 테스트 커버리지: 실제로 맞는 둘레 (splash) 까지 퍼지는 초록 점 고리 + 튀는 방울 */
function splash(c: PaintCtx, f: Fx, layer: number, t: number): void {
  const pen = c.pen;
  const k = Math.min(1, t / 280);
  const Rs = f.r ?? 16;
  if (layer === GROUND) {
    // 가벼운 모양에서도 고리는 그대로 (점을 줄이면 먼지처럼 보인다). 빼는 것은 방울뿐
    const R = Rs * (0.5 + 0.5 * easeOut(k));
    const n = clamp(Math.round((2 * Math.PI * Rs) / 5), 12, 32);
    pen.begin();
    ring(pen, f.x, f.y, R, n, 2);
    pen.fill(P.g, 0.9 * (1 - k));
    return;
  }
  if (layer !== AIR || c.lite) return;
  const e = easeOut(k);
  const lift = Math.round(4 * Math.sin(Math.PI * k));
  const a = fade(k, 0.6, 1);
  for (let pass = 0; pass < (k < 0.4 ? 2 : 1); pass++) {
    pen.begin();
    for (let i = 0; i < 6; i++) {
      const ang = ((i * 60 + (f.v ?? 0)) * Math.PI) / 180;
      const x = Math.round(f.x + Math.cos(ang) * 0.6 * Rs * e);
      const y = Math.round(f.y + Math.sin(ang) * 0.6 * Rs * e) - lift;
      if (pass === 0) pen.box(x - 1, y - 1, 2, 2);
      else pen.box(x - 1, y - 1, 1, 1);
    }
    pen.fill(pass === 0 ? P.g : P.w, a);
  }
}

/** AI 에이전트: 두 눈에서 나간 청록 레이저가 버그에서 만난다 (처음 80ms 는 버그를 3픽셀 뚫고 지나간다: 갑옷 무시) */
function laser(c: PaintCtx, f: Fx, t: number): void {
  const pen = c.pen;
  const tx = f.x2 ?? f.x;
  const ty = f.y2 ?? f.y;
  pen.begin();
  for (let e = 0; e < (c.lite ? 1 : 2); e++) {
    const ex = c.lite ? f.x : f.x + (e ? 2 : -2);
    const ey = f.y - 1;
    let x1 = tx;
    let y1 = ty;
    if (t < 80) {
      const l = Math.hypot(tx - ex, ty - ey) || 1;
      x1 = Math.round(tx + (3 * (tx - ex)) / l);
      y1 = Math.round(ty + (3 * (ty - ey)) / l);
    }
    const m = linePts(ex, ey, x1, y1, t < 150 ? 1 : 2, BUF);
    for (let j = 0; j < m; j++) pen.box(BUF[j * 2]!, BUF[j * 2 + 1]!, 1, 1);
  }
  pen.fill(t < 70 ? P.w : P.c, t < 150 ? 1 : 0.7);
}

/** 네 귀퉁이 꺾쇠 (L, T, R, B 는 꺾쇠가 놓이는 바깥 칸, arm 픽셀) 를 지금 길에 더한다 */
function corners(pen: Pen, L: number, T: number, R: number, B: number, arm: number): void {
  pen.box(L, T, arm, 1);
  pen.box(L, T, 1, arm);
  pen.box(R - arm + 1, T, arm, 1);
  pen.box(R, T, 1, arm);
  pen.box(L, B, arm, 1);
  pen.box(L, B - arm + 1, 1, arm);
  pen.box(R - arm + 1, B, arm, 1);
  pen.box(R, B - arm + 1, 1, arm);
}

/** AI 에이전트: 버그를 조준 꺾쇠가 조여 잡고 따라간다 */
function lockon(c: PaintCtx, f: Fx, t: number): void {
  const { pen, bugs } = c;
  if (!f.ok) {
    f.ok = true;
    const i = bugs.nearest(f.x / TILE, f.y / TILE, 0.8);
    f.ids = i >= 0 ? [bugs.id[i]!] : [];
  }
  const id = f.ids?.[0];
  if (id !== undefined && bugAt(bugs, id, AT)) {
    // 마지막 자리를 기억해 둔다 (배열은 한 번만 만든다)
    const mem = (f.mem ??= [0, 0, 0, 0]);
    for (let j = 0; j < 4; j++) mem[j] = AT[j]!;
  } else if (f.mem) for (let j = 0; j < 4; j++) AT[j] = f.mem[j]!;
  else {
    // 맞은 버그가 이미 사라졌다: 맞은 자리에 8×8 크기로
    AT[0] = pen.X(f.x - 4);
    AT[1] = pen.Y(f.y - 4);
    AT[2] = 8;
    AT[3] = 8;
  }
  const off = Math.round(3 * (1 - easeOut(Math.min(1, t / 80))));
  const w = AT[2]!;
  const h = AT[3]!;
  const a = fade(t, 200, 260);
  pen.on(AT[0]!, AT[1]!);
  for (let pass = 0; pass < 2; pass++) {
    const o = pass === 0 ? 1 : 0;
    pen.begin();
    corners(pen, -2 - off + o, -2 - off + o, w + 1 + off + o, h + 1 + off + o, 3);
    pen.fill(pass === 0 ? P.k : P.c, a);
  }
  pen.map();
}

/** AI 에이전트: 맞은 버그 양옆 위로 0 · 1 이 흘러나온다 (버그 그림 크기에 맞춰 바깥에) */
function bits(c: PaintCtx, f: Fx, t: number): void {
  const { pen, bugs } = c;
  if (!f.ok) {
    f.ok = true;
    const i = bugs.nearest(f.x / TILE, f.y / TILE, 0.8);
    // 반 폭 · 반 높이 (논리 픽셀). 버그가 없으면 8×8
    f.dx = i >= 0 ? Math.ceil(bugs.w[i]! / 2) : 4;
    f.dy = i >= 0 ? Math.ceil(bugs.h[i]! / 2) : 4;
  }
  const hw = f.dx ?? 4;
  const hh = f.dy ?? 4;
  const rise = Math.min(2, Math.floor(t / 90));
  const a = fade(t, 200, 260);
  pen.blitC(c.spr.fx.bit1, f.x + hw + 3, f.y - hh - 5 - rise, a);
  pen.blitC(c.spr.fx.bit0, f.x - hw - 3, f.y - hh - 3 - rise, a);
}

/** 정규표현식 [ ] : 버그 그림 양옆 (외곽선 grow 만큼 키워서) */
function brackets(pen: Pen, w: number, h: number, g: number): void {
  const d = g * 2;
  pen.box(-3 - g, -1 - g, 1 + d, h + 1 + d);
  pen.box(-2 - g, -1 - g, 2 + d, 1 + d);
  pen.box(-2 - g, h - 1 - g, 2 + d, 1 + d);
  pen.box(w + 2 - g, -1 - g, 1 + d, h + 1 + d);
  pen.box(w - g, -1 - g, 2 + d, 1 + d);
  pen.box(w - g, h - 1 - g, 2 + d, 1 + d);
}

/** 정규표현식: /…/ 리터럴이 줄을 따라 훑고 (빗금 머리, 점선 몸통), 걸린 버그마다 [ ] 가 붙는다 */
function scan(c: PaintCtx, f: Fx, layer: number, t: number): void {
  const { pen, bugs, spr } = c;
  const ex = f.x2 ?? f.x;
  const ey = f.y2 ?? f.y;
  const hp = easeOut(Math.min(1, t / 90));
  const hx = Math.round(f.x + (ex - f.x) * hp);
  const hy = Math.round(f.y + (ey - f.y) * hp);
  if (layer === MID) {
    const early = t < 160;
    const m = linePts(f.x, f.y, hx, hy, c.lite ? (early ? 3 : 6) : early ? 2 : 4, BUF);
    pen.begin();
    for (let j = 0; j < m; j++) pen.box(BUF[j * 2]!, BUF[j * 2 + 1]!, 1, 1);
    pen.fill(early ? P.p : P.P, early ? 1 : 0.6);
    if (!c.lite && t < 200) pen.blitC(spr.fx.slash, f.x, f.y);
    pen.blitC(spr.fx.slash, hx, hy);
    return;
  }
  if (layer !== AIR) return;
  if (!f.ok) {
    f.ok = true;
    const p = f.pts ?? [];
    const m = lineMatches(p[0] ?? 0, p[1] ?? 0, p[2] ?? 0, p[3] ?? 0, bugs, c.lite ? 3 : 6, (i) => bugs.dist[i]! >= ENTER_DIST && bugs.age[i]! >= 0);
    f.ids = m.ids;
    f.fr = m.fr;
  }
  if (t >= 240 || !f.ids?.length) return;
  for (let pass = 0; pass < 2; pass++) {
    pen.begin();
    let any = false;
    for (let j = 0; j < f.ids.length; j++) {
      if (hp < (f.fr?.[j] ?? 0) || !bugAt(bugs, f.ids[j]!, AT)) continue;
      pen.on(AT[0]!, AT[1]!);
      brackets(pen, AT[2]!, AT[3]!, pass === 0 ? 1 : 0);
      any = true;
    }
    pen.map();
    if (any) pen.fill(pass === 0 ? P.k : P.p);
  }
}

/**
 * 코드 프리즈: 여덟 갈래 눈송이가 사거리까지 갈라져 나간다 (가까운 쪽은 흰색, 먼 쪽은 하늘색).
 * 가벼운 모양에서도 갈래는 그대로 (점을 줄이면 먼지처럼 보인다). 빼는 것은 끝의 얼음 결정뿐
 */
function burst(c: PaintCtx, f: Fx, layer: number, t: number): void {
  const pen = c.pen;
  const Rmax = f.r ?? 16;
  const Rc = Rmax * easeOut(Math.min(1, t / BURST_MS));
  const a = 0.8 * fade(t, 200, 320);
  const size = 2;
  const ax = 3;
  const dg = 2;
  const inner = 0.6 * Rmax;
  const S2 = Math.SQRT2;
  if (layer === GROUND) {
    // 잔가지: 사거리의 2/3 쯤에 가까운 점
    const dT = 4 + ax * Math.max(0, Math.round((0.66 * Rmax - 4) / ax));
    const mT = 3 + dg * Math.max(0, Math.round(((0.66 * Rmax) / S2 - 3) / dg));
    for (let pass = 0; pass < 2; pass++) {
      const white = pass === 0;
      pen.begin();
      for (let d = 4; d <= Rc; d += ax) {
        if (d <= inner !== white) continue;
        pen.dot(f.x + d, f.y, size);
        pen.dot(f.x - d, f.y, size);
        pen.dot(f.x, f.y + d, size);
        pen.dot(f.x, f.y - d, size);
      }
      for (let m = 3; m * S2 <= Rc; m += dg) {
        if (m * S2 <= inner !== white) continue;
        pen.dot(f.x + m, f.y + m, size);
        pen.dot(f.x - m, f.y + m, size);
        pen.dot(f.x + m, f.y - m, size);
        pen.dot(f.x - m, f.y - m, size);
      }
      if (!white) {
        if (dT <= Rc) {
          for (let s = -2; s <= 2; s += 4) {
            pen.box(f.x + dT, f.y + s, 1, 1);
            pen.box(f.x - dT, f.y + s, 1, 1);
            pen.box(f.x + s, f.y + dT, 1, 1);
            pen.box(f.x + s, f.y - dT, 1, 1);
          }
        }
        if (mT * S2 <= Rc) {
          for (let q = 0; q < 4; q++) {
            const sx = q & 1 ? -1 : 1;
            const sy = q & 2 ? -1 : 1;
            const px = f.x + sx * mT;
            const py = f.y + sy * mT;
            pen.box(px + 2 * sy, py - 2 * sx, 1, 1);
            pen.box(px - 2 * sy, py + 2 * sx, 1, 1);
          }
        }
      }
      pen.fill(white ? P.w : P.u, a);
    }
    return;
  }
  // 갈래 끝의 얼음 결정
  if (layer !== AIR || c.lite || t < BURST_MS || t >= 280 || Rmax < 4) return;
  const dE = 4 + ax * Math.floor((Rmax - 4) / ax);
  const mE = 3 + dg * Math.max(0, Math.floor((Rmax / S2 - 3) / dg));
  const img = c.spr.fx.crystal;
  pen.blitC(img, f.x + dE, f.y, a);
  pen.blitC(img, f.x - dE, f.y, a);
  pen.blitC(img, f.x, f.y + dE, a);
  pen.blitC(img, f.x, f.y - dE, a);
  if (mE * S2 <= Rmax) {
    pen.blitC(img, f.x + mE, f.y + mE, a);
    pen.blitC(img, f.x - mE, f.y + mE, a);
    pen.blitC(img, f.x + mE, f.y - mE, a);
    pen.blitC(img, f.x - mE, f.y - mE, a);
  }
}

/** 코드 프리즈: 새로 언 버그 위에 자물쇠 */
function locks(c: PaintCtx, f: Fx, t: number): void {
  const { pen, bugs } = c;
  if (!f.ok) {
    f.ok = true;
    const ids: number[] = [];
    for (let k = 0; k < (c.lite ? 2 : 4); k++) {
      const i = bugs.nearest(f.x / TILE, f.y / TILE, f.r ?? 1, true, ids);
      if (i < 0) break;
      ids.push(bugs.id[i]!);
    }
    f.ids = ids;
  }
  const rise = t >= 250 ? 2 : 0;
  const a = fade(t, 400, 500);
  const R = (f.r ?? 1) * TILE;
  for (const id of f.ids ?? []) {
    const i = bugs.index(id);
    // 눈송이 갈래가 그 버그에 닿은 뒤에 잠긴다
    if (i < 0 || t < spokeAt(Math.hypot(bugs.x[i]! * TILE - f.x, bugs.y[i]! * TILE - f.y) - 3, R)) continue;
    if (!bugAt(bugs, id, AT)) continue;
    pen.on(AT[0]!, AT[1]!);
    pen.blitC(c.spr.fx.lock, Math.round(AT[2]! / 2), -5 - rise, a);
  }
  pen.map();
}

/** 로드 밸런서: 파란 패킷이 버그에서 버그로 뛰고, 뒤로 점선 케이블이 남는다 (네 번째 뜀부터 작은 패킷: 피해 ×0.8 씩) */
function chain(c: PaintCtx, f: Fx, layer: number, t: number): void {
  const { pen, spr } = c;
  const P0 = f.pts;
  if (!P0) return;
  const n = (P0.length >> 1) - 1;
  if (n < 1) return;
  const hop = f.v ?? 30;
  const end = n * hop;
  const moving = t < end;
  const j = moving ? Math.floor(t / hop) : n - 1;
  const u = moving ? (t - j * hop) / hop : 1;
  const px = Math.round(P0[j * 2]! + (P0[j * 2 + 2]! - P0[j * 2]!) * u);
  const py = Math.round(P0[j * 2 + 1]! + (P0[j * 2 + 3]! - P0[j * 2 + 1]!) * u);
  if (layer === MID) {
    pen.begin();
    for (let s = 0; s < n; s++) {
      if (t < s * hop || t >= (s + 1) * hop + 120) continue;
      const cur = moving && s === j;
      if (c.lite && !cur) continue;
      const m = linePts(P0[s * 2]!, P0[s * 2 + 1]!, cur ? px : P0[s * 2 + 2]!, cur ? py : P0[s * 2 + 3]!, 3, BUF);
      for (let q = 0; q < m; q++) pen.box(BUF[q * 2]!, BUF[q * 2 + 1]!, 1, 1);
    }
    pen.fill(P.b, 0.8);
    return;
  }
  if (layer !== AIR) return;
  if (moving || t < end + 80) pen.blitC(j <= 2 ? spr.fx.packet : spr.fx.packetS, px, py);
  if (c.lite) return;
  // 패킷이 닿은 버그에서 잠깐 번쩍
  for (let pass = 0; pass < 2; pass++) {
    pen.begin();
    let any = false;
    for (let m = 1; m <= n; m++) {
      const dt = t - m * hop;
      if (dt < 0 || dt >= 60) continue;
      const nx = P0[m * 2]!;
      const ny = P0[m * 2 + 1]!;
      if (pass === 0) pen.dot(nx, ny, 2);
      else {
        pen.box(nx - 2, ny, 1, 1);
        pen.box(nx + 2, ny, 1, 1);
        pen.box(nx, ny - 2, 1, 1);
        pen.box(nx, ny + 2, 1, 1);
      }
      any = true;
    }
    if (any) pen.fill(pass === 0 ? P.w : P.u);
  }
}

/** git revert: 화살표 끝에서 되돌리기 아이콘 (↶) 이 버그로 날아간다 (노란 꼬리) */
function undo(c: PaintCtx, f: Fx, t: number): void {
  const pen = c.pen;
  const tx = f.x2 ?? f.x;
  const ty = f.y2 ?? f.y;
  const k = easeOut(Math.min(1, t / 90));
  for (let m = 1; m <= 3; m++) {
    const kk = k - 0.12 * m;
    if (kk <= 0) continue;
    pen.begin();
    pen.dot(Math.round(f.x + (tx - f.x) * kk), Math.round(f.y + (ty - f.y) * kk), 2);
    pen.fill(P.y, 0.8 - 0.2 * m);
  }
  pen.blitC(c.spr.fx.undo, Math.round(f.x + (tx - f.x) * k), Math.round(f.y + (ty - f.y) * k));
}

/** git revert: 밀린 길을 따라 ⏪ 가 미끄러지고, 밀리기 전 자리에 흰 잔상 */
function rewind(c: PaintCtx, f: Fx, layer: number, t: number): void {
  const { pen, bugs, spr } = c;
  const x2 = f.x2 ?? f.x;
  const y2 = f.y2 ?? f.y;
  if (layer === AIR) {
    const k = easeOut(Math.min(1, t / 150));
    const v = f.v ?? 0;
    const img = v === 1 ? spr.fx.rewindR : v === 2 ? spr.fx.rewindU : v === 3 ? spr.fx.rewindD : spr.fx.rewindL;
    pen.blitC(img, Math.round(f.x + (x2 - f.x) * k), Math.round(f.y + (y2 - f.y) * k) - 9, fade(t, 270, 340));
    return;
  }
  if (layer !== MID || c.lite || t >= 300) return;
  const mx = Math.round((f.x + x2) / 2);
  const my = Math.round((f.y + y2) / 2);
  if (!f.ok) {
    f.ok = true;
    const i = bugs.nearest(mx / TILE, my / TILE, 1);
    if (i >= 0) f.enemy = bugs.kind[i];
  }
  if (!f.enemy) return;
  // 잔상: 그 버그 그림을 옅게 (흰 실루엣은 네모난 버그에서 회색 덩어리로 보였다)
  const g = spr.enemy[f.enemy];
  if (!g) return;
  const a = 1 - t / 300;
  pen.blitC(g, f.x, f.y, 0.5 * a);
  pen.blitC(g, mx, my, 0.3 * a);
}

/** 장갑이 나간 몫 (0 ~ 1): 60ms 에 튀어나가 50ms 버티고 110ms 에 돌아온다 */
function reach(t: number): number {
  return t < 60 ? easeOut(t / 60) : t < 110 ? 1 : 1 - Math.min(1, (t - 110) / 110);
}

/** git push --force: 용수철 장갑이 밀친 버그 쪽으로 튀어나갔다 돌아온다 (방향마다 하나). pts: [fx, fy, 시작 x, y, 끝 x, y] × 묶음 */
function fist(c: PaintCtx, f: Fx, layer: number, t: number): void {
  const { pen, spr } = c;
  const g = f.pts;
  if (!g) return;
  const k = reach(t);
  if (layer === MID) {
    // 용수철: 2픽셀마다 좌우로 1픽셀씩 지그재그
    if (c.lite) return;
    pen.begin();
    for (let q = 0; q + 5 < g.length; q += 6) {
      const fx = g[q]!;
      const fy = g[q + 1]!;
      const px = Math.round(g[q + 2]! + (g[q + 4]! - g[q + 2]!) * k);
      const py = Math.round(g[q + 3]! + (g[q + 5]! - g[q + 3]!) * k);
      const m = linePts(g[q + 2]!, g[q + 3]!, px - 4 * fx, py - 4 * fy, 2, BUF);
      for (let j = 0; j < m; j++) {
        const o = j & 1 ? 1 : -1;
        pen.box(BUF[j * 2]! - o * fy, BUF[j * 2 + 1]! + o * fx, 1, 1);
      }
    }
    pen.fill(P.l);
    return;
  }
  if (layer !== AIR) return;
  if (t < 60) {
    // 나가는 동안 뒤로 속도선 세 줄
    pen.begin();
    for (let q = 0; q + 5 < g.length; q += 6) {
      const fx = g[q]!;
      const fy = g[q + 1]!;
      const px = Math.round(g[q + 2]! + (g[q + 4]! - g[q + 2]!) * k);
      const py = Math.round(g[q + 3]! + (g[q + 5]! - g[q + 3]!) * k);
      for (let o = -2; o <= 2; o += 2) for (let j = 6; j <= 8; j++) pen.box(px - j * fx - o * fy, py - j * fy + o * fx, 1, 1);
    }
    pen.fill(P.o);
  }
  for (let q = 0; q + 5 < g.length; q += 6) {
    const fx = g[q]!;
    const fy = g[q + 1]!;
    const px = Math.round(g[q + 2]! + (g[q + 4]! - g[q + 2]!) * k);
    const py = Math.round(g[q + 3]! + (g[q + 5]! - g[q + 3]!) * k);
    pen.blitC(fx > 0 ? spr.fx.fistR : fx < 0 ? spr.fx.fistL : fy > 0 ? spr.fx.fistD : spr.fx.fistU, px, py);
  }
}

/** 포물선 위의 점: (x0, y0) → (x1, y1) 의 kk 만큼, 높이 lift 픽셀 (axis 0 = x, 1 = y) */
function arc(x0: number, y0: number, x1: number, y1: number, kk: number, lift: number, axis: 0 | 1): number {
  return axis === 0 ? Math.round(x0 + (x1 - x0) * kk) : Math.round(y0 + (y1 - y0) * kk) - Math.round(lift * Math.sin(Math.PI * kk));
}

/** 방화벽: 불꽃 끝에서 튄 불씨가 버그 머리 위로 떨어진다 */
function ember(c: PaintCtx, f: Fx, t: number): void {
  const pen = c.pen;
  const tx = f.x2 ?? f.x;
  const ty = f.y2 ?? f.y;
  const k = Math.min(1, t / 200);
  if (k >= 0.85) {
    pen.begin();
    pen.box(tx - 1, ty, 3, 1);
    pen.fill(P.o);
    return;
  }
  pen.begin();
  pen.dot(arc(f.x, f.y, tx, ty, k, 6, 0), arc(f.x, f.y, tx, ty, k, 6, 1), 2);
  pen.fill(P.y);
  if (k >= 0.12) {
    pen.begin();
    pen.box(arc(f.x, f.y, tx, ty, k - 0.12, 6, 0), arc(f.x, f.y, tx, ty, k - 0.12, 6, 1), 1, 1);
    pen.fill(P.o);
  }
}

/** 커피 머신: 잔이 김을 날리며 받을 도구로 폴짝 (맵 위로는 나가지 않게) */
function cup(c: PaintCtx, f: Fx, t: number): void {
  const pen = c.pen;
  const bx = f.x2 ?? f.x;
  const by = f.y2 ?? f.y;
  const k = Math.min(1, t / 360);
  pen.blitC(c.spr.fx.cup, arc(f.x, f.y, bx, by, k, 10, 0), Math.max(3, arc(f.x, f.y, bx, by, k, 10, 1)));
  if (k < 0.1) return;
  pen.begin();
  pen.box(arc(f.x, f.y, bx, by, k - 0.1, 10, 0), Math.max(3, arc(f.x, f.y, bx, by, k - 0.1, 10, 1)) - 2, 1, 1);
  if (k >= 0.2) pen.box(arc(f.x, f.y, bx, by, k - 0.2, 10, 0), Math.max(3, arc(f.x, f.y, bx, by, k - 0.2, 10, 1)) - 3, 1, 1);
  pen.fill(P.l);
}

/**
 * 버그 바운티: 금화가 PAID 도장 뒤에서 튀어나와 양옆으로 포물선을 그리며 떨어진다 (맵 밖으로는 나가지 않는다.
 * 움직임 줄이기면 종이 옆에 나타나 제자리에서 사라진다). dx: 옆으로 가는 빠르기 (칸/초, 부호가 방향)
 */
function coin(c: PaintCtx, f: Fx, t: number): void {
  const a = fade(t, 500, 700);
  const vx = f.dx ?? 0;
  if (c.calm) {
    c.pen.blitC(c.spr.fx.coin, Math.round(f.x + vx * 6), f.y, a);
    return;
  }
  const s = t / 1000;
  // 칸/초: 위로 3 에 중력 12 (꼭대기는 출발점보다 0.375 칸 위, 0.25 초). 더 높이 솟으면 "+N SP" 글자를 가린다
  const x = clamp(f.x + vx * s * TILE, 0.2 * TILE, (COLS - 0.2) * TILE);
  const y = Math.max(0.2 * TILE, f.y + (-3 * s + 6 * s * s) * TILE);
  c.pen.blitC(Math.floor(t / 80) % 2 === 0 ? c.spr.fx.coin : c.spr.fx.coinEdge, Math.round(x), Math.round(y), a);
}

/** 버그 바운티: 현상금 종이에 빨간 PAID 도장이 쾅 (떨어지고, 한 번 눌리고, 사라진다) */
function stamp(c: PaintCtx, f: Fx, t: number): void {
  const img = c.spr.fx.paid;
  const L = Math.round(f.x - img.width / 2);
  let T = Math.round(f.y - img.height / 2);
  let h = img.height;
  if (t < 60) T -= Math.round(4 * (1 - (t / 60) ** 2));
  else if (t < 100) {
    T += 1;
    h -= 1;
  }
  c.pen.blitTL(img, L, T, fade(t, 780, 900), img.width, h);
}

// ── 버그에 붙는 표시 (효과가 아니라 버그 상태에서 프레임마다) ──

/**
 * 느려진 버그 (러버덕): 발밑 양옆에 거품 (버그 그림에 붙여서 3 픽셀 안: 세로 길에서 줄줄이 늘어서도 길 밖으로 번지지 않게)
 */
export function paintWakes(pen: Pen, bugs: BugCache, now: number): void {
  for (let pass = 0; pass < 2; pass++) {
    pen.begin();
    let any = false;
    for (let i = 0; i < bugs.n; i++) {
      if (!(bugs.slow[i]! < 1) || Number.isNaN(bugs.gx[i]!)) continue;
      const o = Math.floor((now + bugs.id[i]! * 61) / 200) % 2;
      const w = bugs.w[i]!;
      const b = bugs.h[i]! - 1;
      pen.on(bugs.gx[i]!, bugs.gy[i]!);
      if (pass === 0) {
        pen.box(-2, b, 2, 1);
        pen.box(w, b, 2, 1);
      } else {
        pen.box(-2 - o, b - 1 - o, 1, 1);
        pen.box(w + 1 + o, b - 1 - o, 1, 1);
      }
      any = true;
    }
    pen.map();
    if (any) pen.fill(pass === 0 ? P.l : P.w);
  }
}

/** 얼어 있는 버그 (코드 프리즈): 위쪽 두 귀퉁이에 얼음 (아래는 체력 막대 자리라 비운다) */
export function paintIce(pen: Pen, bugs: BugCache): void {
  pen.begin();
  let any = false;
  for (let i = 0; i < bugs.n; i++) {
    if (!bugs.ice[i] || Number.isNaN(bugs.gx[i]!)) continue;
    iceCorners(pen, bugs.gx[i]!, bugs.gy[i]!, bugs.w[i]!);
    any = true;
  }
  pen.map();
  if (any) pen.fill(P.w);
}

/** 얼음 귀퉁이 둘 (그림 위쪽 양 끝) 을 지금 길에 더한다. gx, gy: 그림 왼쪽 위 (캔버스 픽셀), w: 그림 폭 (논리 픽셀) */
function iceCorners(pen: Pen, gx: number, gy: number, w: number): void {
  pen.on(gx, gy);
  pen.box(-1, -1, 3, 1);
  pen.box(-1, -1, 1, 3);
  pen.box(w - 2, -1, 3, 1);
  pen.box(w, -1, 1, 3);
}

/** 버그 하나의 얼음 귀퉁이 (지금 상태에서 빠졌지만 장갑이 닿을 때까지 버티는 얼어 있던 버그) */
export function paintIceAt(pen: Pen, gx: number, gy: number, w: number): void {
  pen.begin();
  iceCorners(pen, gx, gy, w);
  pen.map();
  pen.fill(P.w);
}

/** 한 프레임에 그리는 불꽃의 대략 최대 수 (많이 타면 골고루 골라 그린다: 뭉친 버그를 불꽃이 덮지 않고, 한 장씩 그리는 값도 줄어든다) */
const FLAME_MAX = 20;

/** 불붙은 버그 (방화벽): 머리 위에 작은 불꽃 (FLAME_MAX 마리 넘게 타면 버그 번호로 골고루 골라서) */
export function paintFlames(pen: Pen, bugs: BugCache, spr: Sprites, now: number): void {
  let burning = 0;
  for (let i = 0; i < bugs.n; i++) if (bugs.burn[i]! > 0 && !Number.isNaN(bugs.gx[i]!)) burning++;
  if (!burning) return;
  const every = Math.ceil(burning / FLAME_MAX);
  const tick = Math.floor(now / 120);
  for (let i = 0; i < bugs.n; i++) {
    if (!(bugs.burn[i]! > 0) || Number.isNaN(bugs.gx[i]!)) continue;
    const id = bugs.id[i]!;
    // 번호를 섞어서 고른다 (번호가 띄엄띄엄이어도 한쪽으로 몰리지 않게). 같은 버그는 계속 같은 답
    if (every > 1 && (Math.imul(id, 0x9e3779b1) >>> 0) % every !== 0) continue;
    pen.on(bugs.gx[i]!, bugs.gy[i]!);
    pen.blitTL((tick + id) & 1 ? spr.fx.flameB : spr.fx.flameA, Math.round(bugs.w[i]! / 2) - 2, -5);
  }
  pen.map();
}

/** 러버덕 물결 하나가 퍼지는 시간 (ms), 두 번째 물결이 늦게 나오는 만큼 */
export const RIPPLE_MS = 500;
export const RIPPLE_GAP = 120;

/**
 * 러버덕: 꽥! 할 때 사거리까지 퍼지는 노란 물결 두 겹 (가벼운 모양이면 한 겹).
 * 점은 끝까지 2 픽셀 그대로, 사거리에 닿을 무렵 빨리 사라진다 (옅은 1 픽셀 점이 오래 남으면 먼지처럼 보인다)
 */
export function paintRipple(pen: Pen, cx: number, cy: number, R: number, t: number, lite: boolean): void {
  const R0 = 0.3 * R;
  const n = clamp(Math.round((2 * Math.PI * R) / 6), 12, 32);
  for (let r = 0; r < (lite ? 1 : 2); r++) {
    const tt = t - r * RIPPLE_GAP;
    if (tt < 0 || tt >= RIPPLE_MS) continue;
    const k = tt / RIPPLE_MS;
    const rad = R0 + (R - R0) * easeOut(k);
    const size = 2;
    const a = (r === 0 ? 0.8 : 0.5) * fade(k, 0.6, 1);
    if (a < 0.15) continue;
    pen.begin();
    ring(pen, cx, cy, rad, n, size, 4, 0, 0, true);
    pen.fill(P.y, a);
    pen.begin();
    ring(pen, cx, cy, rad, n, size, 4, 0);
    pen.fill(P.w, a);
  }
}
