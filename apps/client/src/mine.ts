/**
 * 타이틀의 '내 최고' 와 다음 목표, 오늘의 빌드에서 막은 스프린트 (4.3.0). DOM 을 쓰지 않는다.
 *
 * 내 최고는 서버의 순위표 기록에서 온다 (/api/mine). 서버가 자는 동안에도 보이게 마지막으로 받은 것을 이 브라우저에 남겨 둔다: 보여 주는 데만 쓴다.
 */
import { DEPLOY_WAVE, LEADERBOARD_SEASON, MAP_IDS, MAX_CLEARED, WIN_WAVE, isCleanName, type MapId } from '@code-freeze/shared';

export type Bests = Partial<Record<MapId, number>>;
export interface Mine {
  name: string;
  best: Bests;
}

export const MINE_KEY = 'cf-mine';
export const DAILY_KEY = 'cf-daily';

const int = (v: unknown, min: number, max: number): v is number => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;

/** 서버의 답이나 남겨 둔 값을 확인한다. 다른 시즌 · 다른 이름의 것이면 null. 이상한 맵 · 수는 그것만 뺀다 */
export function checkMine(v: unknown, name: string): Mine | null {
  if (typeof v !== 'object' || v === null) return null;
  const r = v as Record<string, unknown>;
  if (r.season !== LEADERBOARD_SEASON || r.name !== name || !isCleanName(name) || typeof r.best !== 'object' || r.best === null) return null;
  const best: Bests = {};
  for (const map of MAP_IDS) {
    const n = (r.best as Record<string, unknown>)[map];
    if (int(n, 1, MAX_CLEARED)) best[map] = n;
  }
  return { name, best };
}

export function storedMine(raw: string | null, name: string): Mine {
  try {
    return checkMine(JSON.parse(raw ?? 'null'), name) ?? { name, best: {} };
  } catch {
    return { name, best: {} };
  }
}
export const packMine = (m: Mine): string => JSON.stringify({ season: LEADERBOARD_SEASON, ...m });

/** 맵마다 더 높은 쪽 (받는 사이에 끝난 판을 잃지 않게) */
export function mergeBests(a: Bests, b: Bests): Bests {
  const out: Bests = {};
  for (const map of MAP_IDS) {
    const n = Math.max(a[map] ?? 0, b[map] ?? 0);
    if (n > 0) out[map] = n;
  }
  return out;
}

/** 다음 목표: 막이 끝나는 10 · 20, 프리즈 성공 30, 새해 배포 40, 그 뒤는 하나 더 */
export function nextGoal(best: number): number {
  return [10, 20, WIN_WAVE, DEPLOY_WAVE].find((g) => g > best) ?? best + 1;
}
const goalText = (g: number): string => `${g === WIN_WAVE ? '🎉 ' : g === DEPLOY_WAVE ? '🚀 ' : ''}${g}`;

/** 맵 이름 옆의 글. 기록이 하나도 없는 사람(처음 온 사람)에게는 적지 않는다 */
export function bestNote(bests: Bests, map: MapId): string {
  if (Object.keys(bests).length === 0) return '';
  const best = bests[map];
  return best === undefined ? `기록 없음 · 첫 목표 ${goalText(nextGoal(0))}` : `최고 ${best} · 다음 목표 ${goalText(nextGoal(best))}`;
}

/** 오늘의 빌드에서 막은 가장 높은 스프린트 (이 브라우저에만 남긴다) */
export function storedDaily(raw: string | null, day: number): number {
  try {
    const v = JSON.parse(raw ?? 'null') as { day?: unknown; best?: unknown } | null;
    return v && v.day === day && int(v.best, 1, MAX_CLEARED) ? v.best : 0;
  } catch {
    return 0;
  }
}
