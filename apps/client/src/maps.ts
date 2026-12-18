/**
 * 맵 고르기에 쓰는 것 가운데 화면(DOM)을 쓰지 않는 것: 저장된 값 확인, 작은 맵 그림(글자 격자), 순서 넘기기.
 * 맵의 id · 이름 · 모양 · 개수는 shared 의 MAPS / MAP_IDS / mapGeo 에서만 읽는다 (여기에 적어 두지 않는다).
 */
import { COLS, DEFAULT_MAP, MAP_IDS, MAPS, ROWS, isMapId, mapGeo, type MapId } from '@code-freeze/shared';

/** localStorage 에 남겨 둔 맵 (없거나 지금은 없는 맵이면 기본 맵) */
export function storedMap(v: unknown): MapId {
  return isMapId(v) ? v : DEFAULT_MAP;
}

/** 맵 이름 (모르는 값이면 기본 맵의 이름) */
export function mapName(map: unknown): string {
  return MAPS[storedMap(map)].name;
}

/** 방향키로 옆 맵으로 (끝에서 반대쪽 끝으로 돈다). 모르는 키면 null */
export function stepMap(map: MapId, key: string): MapId | null {
  const i = MAP_IDS.indexOf(map);
  const n = MAP_IDS.length;
  if (key === 'ArrowRight' || key === 'ArrowDown') return MAP_IDS[(i + 1) % n]!;
  if (key === 'ArrowLeft' || key === 'ArrowUp') return MAP_IDS[(i - 1 + n) % n]!;
  if (key === 'Home') return MAP_IDS[0]!;
  if (key === 'End') return MAP_IDS[n - 1]!;
  return null;
}

/**
 * 맵의 작은 그림: 글자 격자 (art.ts 와 같은 방식. 글자 하나 = 픽셀 하나, 색은 PAL, '.' 은 투명).
 * 칸 하나 = t 픽셀. 바닥은 투명(뒤의 배경색), 칸 귀퉁이에 점 'd'.
 * 길은 외곽선 'k' 안에 밝은 줄 'n' (t 가 3 보다 작으면 외곽선 없이), 버그가 들어오는 첫 칸의 줄은 'r',
 * prod 서버는 'k' 테두리 안에 'u' (고리 맵은 prod 가 없다).
 * 낭떠러지(2.2.0)는 'd' 로 두른 검은 구멍 'k', 가시는 'e' 와 'k' 의 바둑판 (가운데는 늘 'e').
 */
export function mapThumb(map: MapId, t: number): string[] {
  const { path, tiles, prod, pits, spikes, loop } = mapGeo(map);
  const W = COLS * t;
  const H = ROWS * t;
  const g: string[][] = Array.from({ length: H }, () => Array<string>(W).fill('.'));
  const put = (x: number, y: number, ch: string): void => {
    if (x >= 0 && y >= 0 && x < W && y < H) g[y]![x] = ch;
  };
  const fill = (col: number, row: number, ch: string): void => {
    for (let y = 0; y < t; y++) for (let x = 0; x < t; x++) put(col * t + x, row * t + y, ch);
  };
  const edge = t >= 3 ? 1 : 0;
  for (let row = 0; row < ROWS; row++) {
    for (let col = 0; col < COLS; col++) {
      const key = `${col},${row}`;
      if (tiles.has(key)) fill(col, row, 'k');
      else if (pits.has(key)) {
        // 검은 구멍. 가장자리(옆 칸이 낭떠러지가 아닌 쪽)는 'd' 로 둘러 구멍처럼 보이게 (t 가 3 보다 작으면 위쪽만)
        fill(col, row, 'k');
        const rim = (c: number, r: number): boolean => !pits.has(`${c},${r}`);
        for (let i = 0; i < t; i++) {
          if (rim(col, row - 1)) put(col * t + i, row * t, 'd');
          if (t < 3) continue;
          if (rim(col, row + 1)) put(col * t + i, row * t + t - 1, 'd');
          if (rim(col - 1, row)) put(col * t, row * t + i, 'd');
          if (rim(col + 1, row)) put(col * t + t - 1, row * t + i, 'd');
        }
      } else if (spikes.has(key)) {
        const h = Math.floor(t / 2);
        for (let y = 0; y < t; y++) for (let x = 0; x < t; x++) put(col * t + x, row * t + y, (x + y + h + h) % 2 === 0 ? 'e' : 'k');
      } else if (t >= 3) put(col * t, row * t, 'd');
    }
  }
  // 길의 가운데 줄: 꺾임점의 칸 가운데끼리 네모로 잇는다 (사이의 외곽선 자리도 메운다. 겹치는 길은 그대로 겹쳐 보인다)
  const w = t - edge * 2;
  const bar = (a: readonly [number, number], b: readonly [number, number], ch: string): void => {
    const x0 = Math.min(a[0], b[0]) * t + edge;
    const x1 = Math.max(a[0], b[0]) * t + edge + w;
    const y0 = Math.min(a[1], b[1]) * t + edge;
    const y1 = Math.max(a[1], b[1]) * t + edge + w;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) put(x, y, ch);
  };
  for (let i = 1; i < path.length; i++) bar(path[i - 1]!, path[i]!, 'n');
  // 버그가 들어오는 곳: 맵 바깥의 첫 점에서 맵 안의 첫 칸까지
  const [sx, sy] = path[0]!;
  bar(path[0]!, [Math.min(COLS - 1, Math.max(0, sx)), Math.min(ROWS - 1, Math.max(0, sy))], 'r');
  // prod 서버 (고리 맵은 prod 가 없다: 고리가 끝없이 이어진다. 4.0.0)
  if (loop) return g.map((r) => r.join(''));
  const [pc, pr] = prod;
  fill(pc, pr, 'k');
  const o = t >= 3 ? 1 : 0;
  const inner = t - o * 2;
  for (let y = 0; y < inner; y++) for (let x = 0; x < inner; x++) put(pc * t + o + x, pr * t + o + y, 'u');
  return g.map((r) => r.join(''));
}
