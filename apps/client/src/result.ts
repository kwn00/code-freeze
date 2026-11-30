/**
 * 결과 화면의 글자 가운데 화면(DOM)을 쓰지 않고 정할 수 있는 것. 순위는 그 판의 맵 순위표 기준이다 (2.1.0).
 */
import type { RunResult } from '@code-freeze/shared';
import { mapName } from './maps';

/** 순위 줄: 어느 맵의 순위표인지 함께 적는다. 서버에서 온 값은 숫자인 것만 쓴다 */
export function rankText(r: Pick<RunResult, 'map' | 'rank' | 'best' | 'cleared'>): string {
  const map = mapName(r.map);
  const best = typeof r.best === 'number' ? r.best : null;
  const rank = typeof r.rank === 'number' ? r.rank : null;
  if (best !== null) return `🏆 내 최고 기록! ${map} 순위표 ${best}등이에요.`;
  if (rank !== null) return `${map} 모든 판 순위 ${rank}등 · 내 최고 기록은 그대로예요.`;
  if (!(r.cleared >= 1)) return '스프린트를 하나 이상 막으면 순위표에 올라요.';
  return '';
}
