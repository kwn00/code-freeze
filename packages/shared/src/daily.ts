/**
 * 오늘의 빌드 (4.3.0): 날마다 맵과 package.json 의 짝을 하나 권한다. DOM 을 쓰지 않는다.
 *
 * 규칙이 아니라 고르기다. 누구나 스스로도 고를 수 있는 맵과 덱이고, 뽑기는 보통 판처럼 서버가 그때그때 뽑는다 (시드가 없으므로 미리 해 봐도 다음을 알 수 없다).
 * 기록도 그 맵의 보통 순위표에 남는다. 안 해도 잃는 것이 없다.
 */
import { LEGEND_IDS, MAP_IDS, RECIPES, type DeckTowerId, type LegendId, type MapId } from './content';

/** 오늘의 빌드를 해냈다고 치는 스프린트 (2막 끝) */
export const DAILY_GOAL = 20;

export interface Daily {
  /** 한국 날짜 번호 (kstDay) */
  day: number;
  map: MapId;
  /** 이 덱이 재료를 다 가진 전설 */
  legend: LegendId;
  deck: readonly DeckTowerId[];
}

/** 한국 시간으로 며칠째인지 (자정에 바뀐다. 서버도 사람도 한국 시간을 쓴다) */
export function kstDay(now: number): number {
  return Math.floor((now + 9 * 3_600_000) / 86_400_000);
}

/**
 * 재료 셋에 더하는 둘 (20일마다 돌아가며). 아무거나 넣으면 못 버티는 날이 생긴다: 보통 봇으로 구성마다 50판(맵마다 10판)을 돌려
 * 38판 이상 DAILY_GOAL 을 넘긴 것만 골랐다. 기본 package.json 과 같은 것(cicd 의 log · duck)은 권할 까닭이 없어서 뺐다
 */
const PLUS: Readonly<Record<LegendId, readonly (readonly [DeckTowerId, DeckTowerId])[]>> = {
  cicd: [['log', 'firewall'], ['log', 'regex'], ['log', 'freeze']],
  k8s: [['log', 'ai'], ['log', 'revert'], ['log', 'regex']],
  observ: [['test', 'ai'], ['test', 'force'], ['test', 'revert']],
  zerotrust: [['log', 'ai'], ['log', 'revert'], ['ai', 'revert']],
};

/** 그날의 빌드. 20일이면 맵 다섯 × 전설 넷의 짝을 한 번씩 지나고, 60일 동안 같은 것이 없다 */
export function dailyOf(day: number): Daily {
  const at = (n: number, m: number): number => ((n % m) + m) % m;
  const map = MAP_IDS[at(day, MAP_IDS.length)]!;
  const legend = LEGEND_IDS[at(day, LEGEND_IDS.length)]!;
  const plus = PLUS[legend];
  return { day, map, legend, deck: [...RECIPES[legend], ...plus[at(Math.floor(day / (MAP_IDS.length * LEGEND_IDS.length)), plus.length)]!] };
}
