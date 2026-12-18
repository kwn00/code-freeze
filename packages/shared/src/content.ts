/**
 * 게임 콘텐츠: 맵, 타워, 버그, 웨이브. 화면(DOM)을 쓰지 않는다 (단위 테스트에서 검사한다).
 * 새 타워·버그·웨이브는 이 파일에 데이터로 넣으면 된다.
 */

export const GAME_TITLE = 'CODE FREEZE';
export const GAME_TAGLINE = '코드 프리즈 전날 밤, prod 를 지켜라';

/** 맵 크기 (칸). 칸 하나 = 16 논리 픽셀. 세로 폰에 맞춘 세로 맵 */
export const COLS = 9;
export const ROWS = 13;
export const TILE = 16;

/** 칸 좌표 [col, row] */
export type Cell = readonly [number, number];

/**
 * 맵 (2.1.0). 맵마다 다른 것은 버그가 걷는 길뿐이다: 타워·버그·웨이브·돈은 모든 맵이 같다.
 * - path: 꺾임점. 가로나 세로로만 꺾는다. 첫 점은 맵 바로 바깥(한 칸)에서 들어오고, 마지막 점이 prod 서버 (맵 안)
 * - 길은 한 칸에서 수직으로 엇갈려 지나갈 수 있다 (circular). 나란히 겹쳐 달리지는 않는다
 * - pits·spikes (2.2.0): 길 바로 옆의 위험한 칸. 밀치는 타워로 버그를 밀어 넣는다
 * - id 는 순위표 저장소(DB)에 그대로 남는다. 한 번 내보낸 id 는 바꾸지 않는다
 */
export interface MapDef {
  id: MapId;
  /** 화면 이름 */
  name: string;
  /** 고르기 버튼에 쓰는 짧은 이름 */
  short: string;
  /** 한 줄 설명 (쉬운 말) */
  desc: string;
  path: readonly Cell[];
  /** 낭떠러지 칸 (2.2.0): 길 바로 옆. 여기로 밀쳐진 버그는 떨어진다 (무거운 버그·보스는 버틴다). 지을 수 없다 */
  pits?: readonly Cell[];
  /** 가시 칸 (2.2.0): 길 바로 옆. 여기로 밀쳐진 버그는 크게 다친다. 지을 수 없다 */
  spikes?: readonly Cell[];
  /**
   * 고리 (4.0.0 while(true)): 고리가 시작되는 꺾임점의 번호. 마지막 꺾임점은 이 점과 같아야 한다.
   * 있으면 prod 서버가 없다: 버그는 고리를 끝없이 돌고, 한 바퀴를 돌 때마다 가용성이 그 버그의 피해만큼 준다
   */
  loop?: number;
  /** 고리 맵의 버그 수 한도 (ulimit -u): 맵 위 버그가 이보다 많아지면 OOM 으로 끝난다. 4.0.0 */
  oom?: number;
}

export type MapId = 'main' | 'circular' | 'hotfix' | 'devnull' | 'loop';
/** 고르는 화면에 나오는 순서 */
export const MAP_IDS: readonly MapId[] = ['main', 'circular', 'hotfix', 'devnull', 'loop'];
/** 2.1.0 전의 모든 판은 이 맵이었다 (저장소에 맵이 없는 예전 기록도 이 맵으로 읽는다) */
export const DEFAULT_MAP: MapId = 'main';

export const MAPS: Record<MapId, MapDef> = {
  /** 처음부터 있던 맵. 2.0.0 과 똑같다 (바꾸면 예전 기록과 견줄 수 없다) */
  main: {
    id: 'main',
    name: 'main 브랜치',
    short: 'main',
    desc: '길이 지그재그로 내려와요. 처음 맵이에요',
    path: [
      [1, -1],
      [1, 2],
      [7, 2],
      [7, 5],
      [1, 5],
      [1, 8],
      [7, 8],
      [7, 10],
      [4, 10],
      [4, 12],
    ],
  },
  /** 오른쪽 옆에서 들어와 한 바퀴 돌며 자기 길을 한 번 엇갈려 지난다. 고리 안 칸은 네 쪽이 다 길이다 */
  circular: {
    id: 'circular',
    name: '순환 참조',
    short: '순환 참조',
    desc: '옆에서 들어온 길이 한 번 겹쳐요',
    path: [
      [9, 2],
      [4, 2],
      [4, 10],
      [7, 10],
      [7, 6],
      [1, 6],
      [1, 12],
    ],
  },
  /** 길이 가장 짧다 (22칸). main 보다 어렵다: 초반에 버그를 놓치면 돈이 모자라기 쉽다 */
  hotfix: {
    id: 'hotfix',
    name: 'hotfix 브랜치',
    short: 'hotfix',
    desc: '길이 짧아 어려워요. 버그가 금방 prod 에 닿아요',
    path: [
      [4, -1],
      [4, 4],
      [2, 4],
      [2, 8],
      [7, 8],
      [7, 11],
      [4, 11],
    ],
  },
  /**
   * 2.2.0. 위에서 들어와 세로로 세 번 오르내린다. 길 옆에 낭떠러지(/dev/null) 셋과 가시 두 줄이 있다.
   * 낭떠러지: 입구 길이 꺾이는 모서리(3,0), 왼쪽·오른쪽 가장자리(0,8)(8,8). 가시: 두 U자 굽이의 바깥쪽.
   * 위험한 칸마다 붙은 길 칸의 건너편 칸에 강제 푸시를 지으면 밀어 넣을 수 있다 (모서리 (3,0) 은 두 길과 붙어 (5,0)·(3,2) 두 자리, 나머지는 한 자리).
   * 그 자리들은 (입구 옆 (5,0) 을 빼면) 길이 꺾이는 안쪽이라 다른 타워에게도 좋은 자리다 (무엇을 지을지 고르는 재미)
   */
  devnull: {
    id: 'devnull',
    name: '/dev/null',
    short: '/dev/null',
    desc: '길 옆에 낭떠러지와 가시가 있어요. 강제 푸시로 밀어 넣어요',
    path: [
      [4, -1],
      [4, 1],
      [1, 1],
      [1, 10],
      [4, 10],
      [4, 4],
      [7, 4],
      [7, 12],
    ],
    pits: [
      [3, 0],
      [0, 8],
      [8, 8],
    ],
    spikes: [
      [5, 3],
      [6, 3],
      [2, 11],
      [3, 11],
    ],
  },
  /**
   * 4.0.0. prod 서버가 없다: 위에서 들어온 길이 (4,2) 에서 고리에 올라타 시계 방향으로 끝없이 돈다 (한 바퀴 28 칸).
   * 놓친 버그는 사라지지 않고 다음 바퀴에 다시 온다. 대신 한 바퀴마다 가용성이 그 버그의 피해만큼 준다.
   * 맵 위 버그가 oom 마리를 넘으면 그 자리에서 OOM 으로 끝난다 (갈라지고 낳는 버그가 쌓이면 진다)
   */
  loop: {
    id: 'loop',
    name: '무한 루프',
    short: 'while(1)',
    desc: '버그가 고리를 끝없이 돌아요. 한 바퀴마다 가용성이 줄고, 80 마리가 넘으면 OOM',
    path: [
      [-1, 11],
      [4, 11],
      [4, 8],
      [7, 8],
      [7, 1],
      [1, 1],
      [1, 8],
      [4, 8],
    ],
    loop: 2,
    oom: 80,
  },
};

/** 이름이 맵 id 인지 (클라이언트·저장소에서 온 값을 확인할 때) */
export function isMapId(v: unknown): v is MapId {
  return typeof v === 'string' && (MAP_IDS as readonly string[]).includes(v);
}

export const START_MONEY = 200;
/** prod 서버 가용성. 버그가 prod 에 닿을 때마다 그 버그의 피해만큼 줄고, 0 이 되면 장애 */
export const START_LIVES = 20;

// ── 시즌 3 (3.0.0): 뽑고 합치는 랜덤 디펜스 ──────────────────────────
// 판을 시작할 때 package.json 에 도구 DECK_SIZE 종을 적는다. npm install 은 그중 하나를 ★1 로 깐다 (주머니 방식).
// 같은 도구 · 같은 ★ 둘을 git merge 하면 ★ 하나 높은 도구가 되고, 종류는 package.json 의 도구 중 무작위다.
// SP 는 뽑기(npm install, 할수록 비싸다)와 종류 전체 강화(npm update)에 쓴다. 무작위는 서버만 정한다 (sim.ts 의 Rng).

/** package.json 에 적는 도구 수 (서로 다른 종류) */
export const DECK_SIZE = 5;
/** 가장 높은 ★ (= TowerDef.levels 의 길이) */
export const MAX_STAR = 6;
/** npm install 값: base + step × (이 판에서 지금까지 깐 횟수). 웨이브가 지나도 내려가지 않는다 */
export const INSTALL = { base: 30, step: 3 };
/** ulimit: 동시에 서 있을 수 있는 도구 수. 꽉 차면 합치거나 지워야 뽑을 수 있다 */
export const ULIMIT = 20;
/** npm update: 종류마다 단계 0~costs.length. 한 단계마다 그 종류 전체(앞으로 깔 것까지)의 힘(피해·화상·커피·바운티) +bonus */
export const UPDATE = { bonus: 0.15, costs: [100, 200, 300, 400, 500] as readonly number[] };
/** npm uninstall 로 돌려받는 값: base × 2^(★-1). 늘 만드는 데 든 값보다 훨씬 적다 (지우고 다시 뽑기로 이득을 보지 못하게) */
export const UNINSTALL = { base: 15 };
/**
 * npm audit fix --force (4.0.0): 도구 하나의 ★ 을 걸고 뽑는다. 붙으면 같은 종류 ★+1, 아니면 같은 ★ 그대로 package.json 의 다른 종류로 바뀐다.
 * 값 = installCost × 2^(★-1) × costScale × (1 + perUse × 이 판에서 한 도박 수). costScale 은 기획안의 0.5 에서 봇으로 재어 0.6 (늘 도박하는 것이 안 하는 것보다 이득이 되지 않게). chance: ★1~★5 의 붙을 확률(%). ★6 은 도박할 수 없다
 */
export const AUDIT = { costScale: 0.6, perUse: 0.1, chance: [40, 40, 40, 30, 20] as readonly number[] };
/**
 * 처음 하는 사람의 package.json (고르지 않으면 이것). 4.0.0 부터 조합법 하나(CI/CD 파이프라인: 테스트 · AI · revert)가 든다.
 * 3.x 는 방화벽 자리였다. 밸런스 테스트(balance.test.ts)와 판 지문(loop.test.ts)이 이 덱으로 돈다
 */
export const DEFAULT_DECK: readonly TowerId[] = ['log', 'test', 'duck', 'ai', 'revert'];

/** package.json 에 넣을 수 있는 도구 (전설 도구는 넣지 못한다) */
export type DeckTowerId = 'log' | 'duck' | 'test' | 'ai' | 'firewall' | 'regex' | 'freeze' | 'lb' | 'revert' | 'force' | 'coffee' | 'bounty';
/** 전설 도구 (4.0.0): 조합법(git merge --octopus)으로만 생긴다 */
export type LegendId = 'cicd' | 'k8s' | 'observ' | 'zerotrust';
export type TowerId = DeckTowerId | LegendId;
/** 순서는 바꾸지 않는다: 순위표에 남는 타워 그림과 덱이 이 번호로 저장된다. 새 도구는 뒤에 붙인다 (coffee·bounty 는 3.0.0, 전설 넷은 4.0.0) */
export const TOWER_IDS: readonly TowerId[] = ['log', 'duck', 'test', 'ai', 'firewall', 'regex', 'freeze', 'lb', 'revert', 'force', 'coffee', 'bounty', 'cicd', 'k8s', 'observ', 'zerotrust'];
/** package.json 에 넣을 수 있는 도구: TOWER_IDS 의 앞 12 종 (번호가 TOWER_IDS 와 같다) */
export const DECK_TOWER_IDS: readonly DeckTowerId[] = ['log', 'duck', 'test', 'ai', 'firewall', 'regex', 'freeze', 'lb', 'revert', 'force', 'coffee', 'bounty'];
/** 전설 도구 (4.0.0) */
export const LEGEND_IDS: readonly LegendId[] = ['cicd', 'k8s', 'observ', 'zerotrust'];

/** 이름이 도구 id 인지 (전설 도구 포함: 판 위에 설 수 있는 모든 도구) */
export function isTowerId(v: unknown): v is TowerId {
  return typeof v === 'string' && (TOWER_IDS as readonly string[]).includes(v);
}

/** package.json 에 넣을 수 있는 도구인지 (전설 도구는 아니다) */
export function isDeckTowerId(v: unknown): v is DeckTowerId {
  return typeof v === 'string' && (DECK_TOWER_IDS as readonly string[]).includes(v);
}

/** 전설 도구인지 (4.0.0) */
export function isLegend(kind: TowerId): kind is LegendId {
  return (LEGEND_IDS as readonly string[]).includes(kind);
}

/** package.json 모양인지: 서로 다른 도구 DECK_SIZE 종, 전설 도구는 안 된다 (클라이언트·저장소에서 온 값을 확인할 때) */
export function isDeck(v: unknown): v is TowerId[] {
  return Array.isArray(v) && v.length === DECK_SIZE && v.every(isDeckTowerId) && new Set(v).size === DECK_SIZE;
}

/** 도구 번호(TOWER_IDS) 로 적은 package.json 모양인지 (통신·순위표 저장에 쓰는 모양). 전설 도구의 번호(12~)는 안 된다 */
export function isDeckIndex(v: unknown): v is number[] {
  return Array.isArray(v) && v.length === DECK_SIZE && v.every((i) => Number.isInteger(i) && i >= 0 && i < DECK_TOWER_IDS.length) && new Set(v).size === DECK_SIZE;
}

/**
 * 조합법 (4.0.0): 서로 다른 세 도구를 모두 ★4 이상으로 판 위에 두고 git merge --octopus 하면 그 전설 도구 하나가 된다.
 * 도구 12 종은 꼭 하나의 조합법에만 든다. package.json 은 5 종이라 한 덱에는 조합법이 많아야 하나 든다
 */
export const RECIPES: Readonly<Record<LegendId, readonly [DeckTowerId, DeckTowerId, DeckTowerId]>> = {
  cicd: ['test', 'ai', 'revert'],
  k8s: ['lb', 'coffee', 'force'],
  observ: ['log', 'regex', 'duck'],
  zerotrust: ['firewall', 'freeze', 'bounty'],
};
/** 조합법 재료가 되는 가장 낮은 단계 (level: ★-1. 3 = ★4) */
export const OCTOPUS_MIN_LEVEL = 3;
/** 판 위에 동시에 설 수 있는 전설 도구 수 */
export const LEGEND_LIMIT = 1;

/** 이 package.json 에 든 조합법 (없으면 null) */
export function recipeOf(deck: readonly TowerId[]): LegendId | null {
  for (const id of LEGEND_IDS) if (RECIPES[id].every((k) => deck.includes(k))) return id;
  return null;
}

/** 이 도구가 재료로 드는 조합법 (전설 도구는 null) */
export function recipeWith(kind: TowerId): LegendId | null {
  for (const id of LEGEND_IDS) if ((RECIPES[id] as readonly TowerId[]).includes(kind)) return id;
  return null;
}

/**
 * ★ 하나의 수치. 시즌 2 의 Lv.1~4 가 ★1~4 의 바탕이고 ★5·6 을 더했다.
 * 순위표의 예전 기록([종류, 단계])을 계속 읽으려면 levels 의 길이를 4 보다 줄이지 않는다 (protocol.ts isBoardTowers).
 */
export interface TowerLevel {
  /** 한 번 맞힐 때 피해 */
  damage: number;
  /** 사거리 (칸). 커피 머신은 효과가 닿는 거리 */
  range: number;
  /** 공격 간격 (초) */
  cooldown: number;
  /** 맞은 자리 둘레에 같은 피해 (칸). 0 이면 한 마리만 */
  splash?: number;
  /** 느리게: 속도를 이 배로 (러버덕) */
  slow?: number;
  /** 갑옷 무시 */
  pierce?: boolean;
  /** 화상: 초당 피해 (방화벽) */
  burn?: number;
  /** 얼림: 이 시간(초) 동안 멈춘다 (코드 프리즈. 보스는 절반) */
  stun?: number;
  /** 튕기기: 처음 맞힌 뒤 가까운 버그에게 이만큼 더 (로드 밸런서). 튕길 때마다 피해 ×0.8 */
  chain?: number;
  /** 뒤로 밀기: 맞은 버그를 길을 따라 이만큼(칸) 뒤로 (git revert. 무거운 버그는 절반. 한 버그는 모두 합쳐 KNOCK_RULES.pushes 번, KNOCK_RULES.budget 칸까지) */
  knock?: number;
  /** 커피 (3.0.0): 사거리 안의 도구가 이만큼 더 빨리 쏜다 (0.5 = 쿨다운이 1.5 배 빠르게 돈다). 여러 대는 겹치지 않고 가장 센 것 하나 */
  haste?: number;
  /** 버그 바운티 (3.0.0): 웨이브를 막을 때마다 받는 SP */
  payout?: number;
  /** 한 번에 맞히는 버그 수: 사거리 안에서 가장 앞선 것부터 (CI/CD 파이프라인, 4.0.0) */
  targets?: number;
  /** 사거리 안 다른 도구의 피해 +amp (쿠버네티스, 4.0.0). 여러 대는 겹치지 않고 가장 센 것 하나. 커피와는 겹친다 */
  amp?: number;
  /** 맵 위 모든 버그가 받는 피해 +vuln (옵저버빌리티, 4.0.0). 여러 대는 겹치지 않는다 */
  vuln?: number;
  /** 사라진 깨지는 테스트도 겨냥된다 (옵저버빌리티, 4.0.0) */
  reveal?: boolean;
  /** 보스에게는 피해·화상이 이 배 (제로 트러스트, 4.0.0) */
  bossCut?: number;
}

export interface TowerDef {
  id: TowerId;
  name: string;
  /** 아래 버튼에 들어가는 짧은 이름 */
  short: string;
  icon: string;
  desc: string;
  /**
   * 'shot' = 탄을 쏜다, 'beam' = 바로 맞힌다, 'aura' = 둘레 전체에 계속,
   * 'line' = 대상 쪽으로 사거리 끝까지 곧게 뚫는다 (그 줄의 모든 버그), 'chain' = 맞히고 가까운 버그로 튕긴다,
   * 'knock' = 맞히고 길 뒤로 민다, 'shove' = 둘레의 버그를 타워 반대쪽 옆으로 밀친다 (벽·가시에 부딪히거나 낭떠러지로 떨어진다),
   * 'buff' = 공격하지 않고 둘레 도구를 빠르게 (커피 머신), 'bank' = 공격하지 않고 웨이브마다 SP (버그 바운티)
   */
  attack: 'shot' | 'beam' | 'aura' | 'line' | 'chain' | 'knock' | 'shove' | 'buff' | 'bank';
  /** ★1~★6 (MAX_STAR 개). 전설 도구는 하나뿐 (★ 이 없다) */
  levels: readonly TowerLevel[];
}

/**
 * ★ 수치 (3.0.0). 모든 도구가 같은 값(npm install)으로 나오므로 같은 ★ 이면 쓸모가 비슷하게 맞췄다.
 * ★ 이 하나 오를 때마다 초당 피해가 약 2.35 배 (★ 둘의 합보다 크다: 합치면 늘 이득).
 * 둔화·얼림·밀기 같은 제어의 세기는 조금만 늘린다 (피해·사거리로 는다).
 * 수치는 시드를 고정한 봇(bots.ts)으로 맞췄다: 무작위 덱 120 개에서 도구마다 넣었을 때와 뺐을 때를 견주어 차이가 고르게.
 * 그 시험은 오래 걸려 테스트에 두지 않았다. 남은 확인은 deck-balance.test.ts(다섯 번째 칸 비교)와 balance.test.ts(난이도 곡선).
 * 러버덕은 시즌 2 보다 덜 느리게 한다 (러버덕이 없으면 어느 덱도 버티지 못했다).
 */
export const TOWERS: Record<TowerId, TowerDef> = {
  log: {
    id: 'log',
    name: 'console.log()',
    short: 'log()',
    icon: '🖨️',
    desc: '빠르게 한 마리씩',
    attack: 'shot',
    levels: [
      { damage: 5.9, range: 2.4, cooldown: 0.5 },
      { damage: 11.7, range: 2.6, cooldown: 0.42 },
      { damage: 22, range: 2.9, cooldown: 0.34 },
      { damage: 46, range: 3, cooldown: 0.3 },
      { damage: 101, range: 3.1, cooldown: 0.28 },
      { damage: 220, range: 3.2, cooldown: 0.26 },
    ],
  },
  duck: {
    id: 'duck',
    name: '러버덕',
    short: '러버덕',
    icon: '🦆',
    desc: '둘레의 버그를 느리게 (피해 조금)',
    attack: 'aura',
    levels: [
      { damage: 1.9, range: 1.9, cooldown: 0.5, slow: 0.79 },
      { damage: 4.6, range: 2.2, cooldown: 0.5, slow: 0.76 },
      { damage: 10.9, range: 2.5, cooldown: 0.5, slow: 0.74 },
      { damage: 25, range: 2.8, cooldown: 0.5, slow: 0.72 },
      { damage: 60, range: 3, cooldown: 0.5, slow: 0.7 },
      { damage: 140, range: 3.2, cooldown: 0.5, slow: 0.68 },
    ],
  },
  test: {
    id: 'test',
    name: '테스트 커버리지',
    short: '테스트',
    icon: '🧪',
    desc: '맞은 자리 둘레까지 터뜨린다',
    attack: 'shot',
    levels: [
      { damage: 8.1, range: 2.2, cooldown: 1.3, splash: 0.9 },
      { damage: 16.8, range: 2.4, cooldown: 1.15, splash: 1.1 },
      { damage: 34, range: 2.6, cooldown: 1, splash: 1.3 },
      { damage: 68, range: 2.8, cooldown: 0.85, splash: 1.5 },
      { damage: 151, range: 2.9, cooldown: 0.8, splash: 1.6 },
      { damage: 332, range: 3, cooldown: 0.75, splash: 1.7 },
    ],
  },
  ai: {
    id: 'ai',
    name: 'AI 에이전트',
    short: 'AI',
    icon: '🤖',
    desc: '멀리서 크게 한 방. 갑옷 무시',
    attack: 'beam',
    levels: [
      { damage: 25, range: 4, cooldown: 2.5, pierce: true },
      { damage: 70, range: 4.5, cooldown: 3, pierce: true },
      { damage: 193, range: 5, cooldown: 3.5, pierce: true },
      { damage: 519, range: 5.5, cooldown: 4, pierce: true },
      { damage: 1220, range: 5.8, cooldown: 4, pierce: true },
      { damage: 2870, range: 6, cooldown: 4, pierce: true },
    ],
  },
  firewall: {
    id: 'firewall',
    name: '방화벽',
    short: '방화벽',
    icon: '🔥',
    desc: '둘레를 태운다 (화상: 계속 피해)',
    attack: 'aura',
    levels: [
      { damage: 2.5, range: 1.5, cooldown: 0.5, burn: 6.8 },
      { damage: 6, range: 1.7, cooldown: 0.5, burn: 15.9 },
      { damage: 13.9, range: 1.9, cooldown: 0.5, burn: 37 },
      { damage: 33, range: 2.1, cooldown: 0.5, burn: 88 },
      { damage: 78, range: 2.3, cooldown: 0.5, burn: 206 },
      { damage: 182, range: 2.5, cooldown: 0.5, burn: 486 },
    ],
  },
  regex: {
    id: 'regex',
    name: '정규표현식',
    short: '정규식',
    icon: '🔣',
    desc: '한 줄로 뚫어서 줄 선 버그를 모두',
    attack: 'line',
    levels: [
      { damage: 8.8, range: 3.2, cooldown: 1.4 },
      { damage: 18.6, range: 3.5, cooldown: 1.25 },
      { damage: 38, range: 3.8, cooldown: 1.1 },
      { damage: 78, range: 4.2, cooldown: 0.95 },
      { damage: 173, range: 4.5, cooldown: 0.9 },
      { damage: 384, range: 4.8, cooldown: 0.85 },
    ],
  },
  freeze: {
    id: 'freeze',
    name: '코드 프리즈',
    short: '프리즈',
    icon: '🧊',
    desc: '둘레를 잠깐 얼린다 (보스는 절반)',
    attack: 'aura',
    levels: [
      { damage: 13.8, range: 1.7, cooldown: 2.6, stun: 1.1 },
      { damage: 29, range: 1.9, cooldown: 2.4, stun: 1.3 },
      { damage: 61, range: 2.1, cooldown: 2.2, stun: 1.5 },
      { damage: 125, range: 2.3, cooldown: 2, stun: 1.7 },
      { damage: 280, range: 2.5, cooldown: 1.9, stun: 1.9 },
      { damage: 625, range: 2.7, cooldown: 1.8, stun: 2.1 },
    ],
  },
  lb: {
    id: 'lb',
    name: '로드 밸런서',
    short: 'LB',
    icon: '📡',
    desc: '맞히고 가까운 버그로 튕긴다',
    attack: 'chain',
    levels: [
      { damage: 7.2, range: 2.8, cooldown: 1.2, chain: 3 },
      { damage: 15.4, range: 3, cooldown: 1.1, chain: 4 },
      { damage: 33, range: 3.2, cooldown: 1, chain: 5 },
      { damage: 70, range: 3.5, cooldown: 0.9, chain: 7 },
      { damage: 155, range: 3.7, cooldown: 0.85, chain: 8 },
      { damage: 343, range: 3.9, cooldown: 0.8, chain: 9 },
    ],
  },
  // 2.2.0 밀치는 타워. revert: 앞선 버그를 길 뒤로 되돌려 다른 타워가 더 오래 쏘게 한다 (한 버그는 모두 합쳐 KNOCK_RULES.pushes 번, KNOCK_RULES.budget 칸까지. 2.3.0 에 횟수 한도를 더했다).
  // force: 바로 옆 길의 버그를 건너편으로 밀친다. 보통 맵에서는 벽에 부딪혀 다치고, /dev/null 에서는 낭떠러지로 떨어지거나 가시에 찔린다
  revert: {
    id: 'revert',
    name: 'git revert',
    short: 'revert',
    icon: '⏪',
    desc: '앞선 버그를 뒤로 되돌린다 (한 버그는 2번, 3칸까지)',
    attack: 'knock',
    levels: [
      { damage: 13.3, range: 2.6, cooldown: 1.4, knock: 1 },
      { damage: 29, range: 2.8, cooldown: 1.3, knock: 1.2 },
      { damage: 64, range: 3, cooldown: 1.2, knock: 1.4 },
      { damage: 137, range: 3.2, cooldown: 1.1, knock: 1.6 },
      { damage: 308, range: 3.4, cooldown: 1.05, knock: 1.7 },
      { damage: 688, range: 3.6, cooldown: 1, knock: 1.8 },
    ],
  },
  force: {
    id: 'force',
    name: 'git push --force',
    short: '강제 푸시',
    icon: '💥',
    desc: '옆 길의 버그를 벽·가시·낭떠러지로 밀친다',
    attack: 'shove',
    // 사거리 1.1: 위아래·옆으로 붙은 길 칸만 민다 (대각선은 닿지 않는다). 그래서 낭떠러지에 밀어 넣는 자리는 그 낭떠러지와 붙은 길 칸의 바로 맞은편뿐이다
    levels: [
      { damage: 150, range: 1.1, cooldown: 3 },
      { damage: 317, range: 1.1, cooldown: 2.7 },
      { damage: 662, range: 1.1, cooldown: 2.4 },
      { damage: 1300, range: 1.1, cooldown: 2 },
      { damage: 2900, range: 1.1, cooldown: 1.9 },
      { damage: 6450, range: 1.1, cooldown: 1.8 },
    ],
  },
  // 3.0.0 공격하지 않는 도구 둘. 커피 머신: 둘레의 도구를 빠르게. 여러 대가 겹치지 않아서 판 전체가 빨라지는 데에 끝이 있다.
  // (처음에는 같거나 낮은 ★ 에만 듣게 했는데, 그러면 셋에 하나꼴로 아무것도 돕지 못해 쓸모가 없었다)
  coffee: {
    id: 'coffee',
    name: '커피 머신',
    short: '커피',
    icon: '☕',
    desc: '둘레의 도구가 더 빨리 쏜다 (여러 대는 겹치지 않는다)',
    attack: 'buff',
    levels: [
      { damage: 0, range: 2.2, cooldown: 1, haste: 0.5 },
      { damage: 0, range: 2.3, cooldown: 1, haste: 0.55 },
      { damage: 0, range: 2.4, cooldown: 1, haste: 0.6 },
      { damage: 0, range: 2.6, cooldown: 1, haste: 0.65 },
      { damage: 0, range: 2.8, cooldown: 1, haste: 0.7 },
      { damage: 0, range: 3, cooldown: 1, haste: 0.75 },
    ],
  },
  // 버그 바운티: 웨이브를 막을 때마다 SP. ★ 마다 약 1.8 배 (합치면 둘의 합보다 조금 적다: 돈만 불리는 판이 끝없이 커지지 않게) — 일찍 깔수록 이득이지만 그만큼 막는 힘이 빠진다
  bounty: {
    id: 'bounty',
    name: '버그 바운티',
    short: '바운티',
    icon: '💰',
    desc: '웨이브를 막을 때마다 SP 를 더 준다',
    attack: 'bank',
    levels: [
      { damage: 0, range: 0, cooldown: 1, payout: 25 },
      { damage: 0, range: 0, cooldown: 1, payout: 45 },
      { damage: 0, range: 0, cooldown: 1, payout: 80 },
      { damage: 0, range: 0, cooldown: 1, payout: 145 },
      { damage: 0, range: 0, cooldown: 1, payout: 260 },
      { damage: 0, range: 0, cooldown: 1, payout: 470 },
    ],
  },
  // 4.0.0 전설 도구 넷 (조합법으로만 생긴다). 힘은 ★6 하나 언저리 (셋을 하나로 줄여 자리가 남는 것이 덤).
  // 합치기 · 도박 · npm update 를 받지 않고, 지우면 SP 를 돌려받지 못한다. 수치는 봇으로 맞췄다 (bots.ts, PR 본문)
  // CI/CD 는 기본 package.json 에 들어서 1500 → 800 으로 낮췄다 (1500 이면 보통 봇도 40 을 막는 판이 23%)
  cicd: {
    id: 'cicd',
    name: 'CI/CD 파이프라인',
    short: 'CI/CD',
    icon: '🚀',
    desc: '맵 어디든, 가장 앞선 버그 여섯에게 갑옷 무시 큰 한 방',
    attack: 'beam',
    levels: [{ damage: 800, range: 99, cooldown: 2.5, pierce: true, targets: 6 }],
  },
  k8s: {
    id: 'k8s',
    name: '쿠버네티스',
    short: 'k8s',
    icon: '☸️',
    desc: '쏘면서, 둘레 도구의 피해를 +30% (커피와 겹친다)',
    attack: 'shot',
    levels: [{ damage: 320, range: 3.2, cooldown: 0.3, splash: 0.8, amp: 0.3 }],
  },
  observ: {
    id: 'observ',
    name: '옵저버빌리티',
    short: '관측',
    icon: '📊',
    desc: '맵 위 모든 버그가 받는 피해 +20%. 사라진 깨지는 테스트도 보인다',
    attack: 'beam',
    levels: [{ damage: 2200, range: 5.5, cooldown: 1, vuln: 0.2, reveal: true }],
  },
  zerotrust: {
    id: 'zerotrust',
    name: '제로 트러스트',
    short: '제로트러스트',
    icon: '🛡️',
    desc: '넓게 태운다 (보스는 절반). 웨이브를 막으면 SP',
    attack: 'aura',
    levels: [{ damage: 160, range: 3, cooldown: 0.5, burn: 800, bossCut: 0.5, payout: 60 }],
  },
};

/** npm install 값 (이 판에서 지금까지 깐 횟수 → 다음 한 번의 값) */
export function installCost(installs: number): number {
  return INSTALL.base + INSTALL.step * Math.max(0, installs);
}

/** npm audit fix --force 의 붙을 확률(%). level: ★-1. 도박할 수 없는 ★ 이면 null (4.0.0) */
export function auditChance(level: number): number | null {
  return AUDIT.chance[level] ?? null;
}

/** npm audit fix --force 값 (4.0.0). installs: 이 판에서 깐 횟수, level: ★-1, audits: 이 판에서 한 도박 수 */
export function auditCost(installs: number, level: number, audits: number): number {
  return Math.round(installCost(installs) * 2 ** level * AUDIT.costScale * (1 + AUDIT.perUse * Math.max(0, audits)));
}

/** npm update 값 (지금 단계 → 다음 단계로 올리는 값). 이미 끝이면 null */
export function updateCost(level: number): number | null {
  return UPDATE.costs[level] ?? null;
}

/** npm uninstall 로 돌려받는 값 (level: ★-1) */
export function uninstallValue(level: number): number {
  return UNINSTALL.base * 2 ** level;
}

export type EnemyId =
  | 'bug'
  | 'off_by_one'
  | 'null_ptr'
  | 'merge_conflict'
  | 'mem_leak'
  | 'tech_debt'
  | 'typo'
  | 'flaky_test'
  | 'race_condition'
  | 'boss_bug'
  | 'god_class'
  | 'legacy_code'
  | 'spaghetti'
  | 'monolith'
  | 'zombie'
  | 'n_plus_one'
  | 'dist_monolith'
  | 'service';
export const ENEMY_IDS: readonly EnemyId[] = [
  'bug',
  'off_by_one',
  'null_ptr',
  'merge_conflict',
  'mem_leak',
  'tech_debt',
  'boss_bug',
  'god_class',
  // 0.2.0 에 더한 것 (통신 번호가 바뀌지 않게 뒤에 붙인다)
  'typo',
  'flaky_test',
  'race_condition',
  'legacy_code',
  'spaghetti',
  'monolith',
  // 4.0.0 에 더한 것 (4막)
  'zombie',
  'n_plus_one',
  'dist_monolith',
  'service',
];

export interface EnemyDef {
  id: EnemyId;
  name: string;
  hp: number;
  /** 칸/초 */
  speed: number;
  /** 맞을 때마다 피해에서 뺀다 (최소 1) */
  armor: number;
  /** 쓰러뜨리면 받는 스토리 포인트 */
  bounty: number;
  /** prod 에 닿으면 줄어드는 가용성 */
  leak: number;
  /** 쓰러질 때 나오는 것 */
  splits?: { kind: EnemyId; count: number };
  /** 초당 체력 회복 */
  regen?: number;
  /** 걸으면서 이만큼(초)마다 낳는 것 */
  spawns?: { kind: EnemyId; every: number };
  /** 이만큼(초)마다 반쯤 사라져서 겨냥되지 않는다 (깨지는 테스트): [보이는 시간, 사라진 시간] */
  phase?: readonly [number, number];
  /** 체력이 절반 아래면 이만큼 빨라진다 (레이스 컨디션) */
  enrage?: number;
  /** 쓰러지면 한 번, 최대 체력의 이만큼으로 다시 일어난다 (좀비 프로세스, 4.0.0). 낭떠러지로 떨어지면 일어나지 못한다 */
  revive?: number;
  /** 체력이 최대 체력의 이 비율 아래로 내려갈 때마다 kind 를 한 마리씩 떼어 내 한 칸 앞에 둔다 (분산 모놀리스, 4.0.0) */
  sheds?: { kind: EnemyId; at: readonly number[] };
  boss?: boolean;
  /** 무겁다 (2.2.0): 낭떠러지로 떨어지지 않고, 뒤로 밀리는 거리가 절반. 보스는 늘 무겁다 */
  heavy?: boolean;
}

export const ENEMIES: Record<EnemyId, EnemyDef> = {
  bug: { id: 'bug', name: '버그', hp: 20, speed: 1.0, armor: 0, bounty: 4, leak: 1 },
  off_by_one: { id: 'off_by_one', name: 'Off-by-one', hp: 16, speed: 1.9, armor: 0, bounty: 5, leak: 1 },
  null_ptr: { id: 'null_ptr', name: 'NullPointerException', hp: 70, speed: 0.75, armor: 2, bounty: 9, leak: 2 },
  merge_conflict: { id: 'merge_conflict', name: 'Merge Conflict', hp: 55, speed: 0.9, armor: 0, bounty: 8, leak: 2, splits: { kind: 'bug', count: 2 } },
  mem_leak: { id: 'mem_leak', name: 'Memory Leak', hp: 90, speed: 0.8, armor: 0, bounty: 10, leak: 2, regen: 6, heavy: true }, // 2.2.0 무겁다: 메모리를 잔뜩 먹어서 낭떠러지로 떨어지지 않는다
  tech_debt: { id: 'tech_debt', name: '기술 부채', hp: 260, speed: 0.45, armor: 6, bounty: 22, leak: 4, heavy: true },
  typo: { id: 'typo', name: '오타', hp: 8, speed: 2.2, armor: 0, bounty: 2, leak: 1 },
  flaky_test: { id: 'flaky_test', name: '깨지는 테스트', hp: 60, speed: 1.1, armor: 1, bounty: 9, leak: 2, phase: [2.0, 1.0] },
  race_condition: { id: 'race_condition', name: '레이스 컨디션', hp: 80, speed: 1.2, armor: 1, bounty: 10, leak: 2, enrage: 1.8 },
  boss_bug: { id: 'boss_bug', name: '왕버그', hp: 900, speed: 0.5, armor: 3, bounty: 80, leak: 10, boss: true, splits: { kind: 'off_by_one', count: 4 } },
  god_class: { id: 'god_class', name: 'God Class', hp: 2600, speed: 0.38, armor: 8, bounty: 200, leak: 20, boss: true, splits: { kind: 'null_ptr', count: 3 } },
  legacy_code: { id: 'legacy_code', name: '레거시 코드', hp: 3200, speed: 0.32, armor: 10, bounty: 220, leak: 10, boss: true, regen: 8, spawns: { kind: 'typo', every: 3 } },
  spaghetti: { id: 'spaghetti', name: '스파게티 코드', hp: 2400, speed: 0.42, armor: 4, bounty: 200, leak: 10, boss: true, splits: { kind: 'merge_conflict', count: 6 } },
  monolith: { id: 'monolith', name: '모놀리스', hp: 5500, speed: 0.28, armor: 12, bounty: 600, leak: 12, boss: true, spawns: { kind: 'null_ptr', every: 8 } },
  // ── 4.0.0: 4막 ──
  zombie: { id: 'zombie', name: '좀비 프로세스', hp: 70, speed: 0.9, armor: 1, bounty: 8, leak: 2, revive: 0.3 },
  n_plus_one: { id: 'n_plus_one', name: 'N+1 쿼리', hp: 110, speed: 0.7, armor: 2, bounty: 12, leak: 3, spawns: { kind: 'typo', every: 2 } },
  dist_monolith: {
    id: 'dist_monolith',
    name: '분산 모놀리스',
    hp: 2800,
    speed: 0.3,
    armor: 10,
    bounty: 700,
    leak: 15,
    boss: true,
    sheds: { kind: 'service', at: [0.75, 0.5, 0.25] },
  },
  /** 분산 모놀리스가 떼어 내는 것. 보스가 아니라서 체력은 그 웨이브의 예산 배수를 따른다 */
  service: { id: 'service', name: '서비스', hp: 90, speed: 0.5, armor: 6, bounty: 20, leak: 5, heavy: true, splits: { kind: 'bug', count: 2 } },
};

/** 웨이브 한 무리: kind 를 count 마리, gap 초 간격으로. delay 는 웨이브 시작부터 이 무리가 나오기까지 */
export interface SpawnGroup {
  kind: EnemyId;
  count: number;
  gap: number;
  delay?: number;
}

export interface WaveDef {
  /** 화면에 뜨는 이름 */
  name: string;
  groups: readonly SpawnGroup[];
}

/** 막 (10 스프린트씩). 화면의 안내와 결과에 쓴다 */
export const ACTS: readonly { from: number; name: string }[] = [
  { from: 1, name: '1막: 코드 프리즈 전야' },
  { from: 11, name: '2막: 핫픽스 주간' },
  { from: 21, name: '3막: 레거시 마이그레이션' },
  { from: 31, name: '4막: 새해 첫 배포' },
];

export const WAVES: readonly WaveDef[] = [
  // ── 1막 ──
  { name: '월요일: 신규 기능 요청', groups: [{ kind: 'bug', count: 8, gap: 1.0 }] },
  { name: '화요일: 엣지 케이스', groups: [{ kind: 'bug', count: 8, gap: 0.8 }, { kind: 'off_by_one', count: 6, gap: 0.7, delay: 4 }] },
  { name: '수요일: QA 리포트', groups: [{ kind: 'null_ptr', count: 5, gap: 1.6 }, { kind: 'bug', count: 10, gap: 0.6, delay: 2 }] },
  { name: '목요일: 동시 머지', groups: [{ kind: 'merge_conflict', count: 6, gap: 1.5 }, { kind: 'off_by_one', count: 10, gap: 0.5, delay: 5 }] },
  { name: '금요일 오후: 왕버그 출몰', groups: [{ kind: 'bug', count: 12, gap: 0.5 }, { kind: 'boss_bug', count: 1, gap: 1, delay: 6 }] },
  { name: '금요일 저녁: 메모리가 샌다', groups: [{ kind: 'mem_leak', count: 6, gap: 1.4 }, { kind: 'null_ptr', count: 6, gap: 1.2, delay: 3 }] },
  { name: '토요일: 쌓인 기술 부채', groups: [{ kind: 'tech_debt', count: 4, gap: 3 }, { kind: 'off_by_one', count: 14, gap: 0.4, delay: 2 }] },
  { name: '일요일: 핫픽스의 핫픽스', groups: [{ kind: 'merge_conflict', count: 10, gap: 0.9 }, { kind: 'mem_leak', count: 6, gap: 1.2, delay: 4 }, { kind: 'bug', count: 20, gap: 0.3, delay: 8 }] },
  { name: '프리즈 D-1: 레거시 총출동', groups: [{ kind: 'tech_debt', count: 6, gap: 2.2 }, { kind: 'null_ptr', count: 10, gap: 0.8, delay: 1 }, { kind: 'boss_bug', count: 2, gap: 6, delay: 10 }] },
  { name: '프리즈 전야: God Class', groups: [{ kind: 'off_by_one', count: 20, gap: 0.35 }, { kind: 'mem_leak', count: 8, gap: 1, delay: 4 }, { kind: 'god_class', count: 1, gap: 1, delay: 12 }] },
  // ── 2막: 프리즈 중에도 장애는 난다 ──
  { name: '핫픽스 1일: 오타 대량 발생', groups: [{ kind: 'typo', count: 30, gap: 0.25 }, { kind: 'bug', count: 15, gap: 0.5, delay: 3 }] },
  { name: '핫픽스 2일: 가끔 깨지는 테스트', groups: [{ kind: 'flaky_test', count: 10, gap: 1.1 }, { kind: 'null_ptr', count: 8, gap: 1.2, delay: 4 }] },
  { name: '핫픽스 3일: 레이스 컨디션', groups: [{ kind: 'race_condition', count: 12, gap: 0.9 }, { kind: 'off_by_one', count: 16, gap: 0.4, delay: 3 }] },
  { name: '핫픽스 4일: 롤백 실패', groups: [{ kind: 'merge_conflict', count: 14, gap: 0.8 }, { kind: 'flaky_test', count: 8, gap: 1, delay: 6 }, { kind: 'typo', count: 20, gap: 0.2, delay: 10 }] },
  { name: '핫픽스 5일: 스파게티 코드', groups: [{ kind: 'mem_leak', count: 10, gap: 1 }, { kind: 'spaghetti', count: 1, gap: 1, delay: 8 }] },
  { name: '주말 당직: 새벽 알림', groups: [{ kind: 'race_condition', count: 14, gap: 0.7 }, { kind: 'tech_debt', count: 6, gap: 2, delay: 2 }] },
  { name: '주말 당직: 메모리 폭주', groups: [{ kind: 'mem_leak', count: 16, gap: 0.7 }, { kind: 'typo', count: 30, gap: 0.2, delay: 5 }] },
  { name: '주말 당직: 장애 전파', groups: [{ kind: 'flaky_test', count: 14, gap: 0.8 }, { kind: 'race_condition', count: 10, gap: 0.8, delay: 4 }, { kind: 'boss_bug', count: 2, gap: 5, delay: 8 }] },
  { name: '주말 당직: 기술 부채 상환일', groups: [{ kind: 'tech_debt', count: 12, gap: 1.4 }, { kind: 'null_ptr', count: 14, gap: 0.7, delay: 2 }] },
  { name: '2막 끝: 레거시 코드 깨어나다', groups: [{ kind: 'race_condition', count: 16, gap: 0.6 }, { kind: 'legacy_code', count: 1, gap: 1, delay: 10 }] },
  // ── 3막: 결국 마이그레이션 ──
  { name: '마이그레이션 1주: 스키마 변경', groups: [{ kind: 'merge_conflict', count: 20, gap: 0.6 }, { kind: 'flaky_test', count: 12, gap: 0.8, delay: 4 }] },
  { name: '마이그레이션 2주: 데이터 깨짐', groups: [{ kind: 'null_ptr', count: 24, gap: 0.5 }, { kind: 'typo', count: 40, gap: 0.15, delay: 3 }] },
  { name: '마이그레이션 3주: 이중 쓰기', groups: [{ kind: 'race_condition', count: 22, gap: 0.5 }, { kind: 'mem_leak', count: 12, gap: 0.9, delay: 4 }] },
  { name: '마이그레이션 4주: 남은 부채', groups: [{ kind: 'tech_debt', count: 16, gap: 1.1 }, { kind: 'spaghetti', count: 1, gap: 1, delay: 12 }] },
  { name: '마이그레이션 5주: God Class 쪼개기', groups: [{ kind: 'flaky_test', count: 18, gap: 0.6 }, { kind: 'god_class', count: 2, gap: 8, delay: 6 }] },
  { name: '전환 D-5: 트래픽 폭증', groups: [{ kind: 'typo', count: 60, gap: 0.12 }, { kind: 'off_by_one', count: 30, gap: 0.25, delay: 2 }, { kind: 'race_condition', count: 16, gap: 0.6, delay: 6 }] },
  { name: '전환 D-4: 롤백 계획', groups: [{ kind: 'mem_leak', count: 20, gap: 0.6 }, { kind: 'tech_debt', count: 12, gap: 1.2, delay: 3 }] },
  { name: '전환 D-3: 레거시의 반격', groups: [{ kind: 'legacy_code', count: 1, gap: 1 }, { kind: 'flaky_test', count: 20, gap: 0.5, delay: 4 }] },
  { name: '전환 D-2: 전부 다', groups: [{ kind: 'merge_conflict', count: 20, gap: 0.5 }, { kind: 'race_condition', count: 20, gap: 0.5, delay: 4 }, { kind: 'boss_bug', count: 3, gap: 4, delay: 8 }] },
  { name: '전환 D-day: 모놀리스', groups: [{ kind: 'tech_debt', count: 5, gap: 2 }, { kind: 'null_ptr', count: 12, gap: 0.8, delay: 2 }, { kind: 'monolith', count: 1, gap: 1, delay: 16 }] },
  // ── 4막: 프리즈가 풀리고 새해 첫 배포 (4.0.0). 난이도는 예전 야근 1~10일차와 같은 곡선 ──
  { name: '배포 1일: 밀린 배포', groups: [{ kind: 'merge_conflict', count: 22, gap: 0.5 }, { kind: 'typo', count: 30, gap: 0.15, delay: 3 }, { kind: 'off_by_one', count: 12, gap: 0.4, delay: 6 }] },
  { name: '배포 2일: 롤아웃 10%', groups: [{ kind: 'zombie', count: 18, gap: 0.6 }, { kind: 'race_condition', count: 14, gap: 0.6, delay: 3 }, { kind: 'bug', count: 12, gap: 0.4, delay: 6 }] },
  { name: '배포 3일: 캐시 스탬피드', groups: [{ kind: 'typo', count: 60, gap: 0.1 }, { kind: 'off_by_one', count: 30, gap: 0.2, delay: 2 }, { kind: 'null_ptr', count: 10, gap: 0.8, delay: 5 }] },
  { name: '배포 4일: N+1 쿼리', groups: [{ kind: 'n_plus_one', count: 10, gap: 1.2 }, { kind: 'null_ptr', count: 18, gap: 0.6, delay: 3 }, { kind: 'off_by_one', count: 14, gap: 0.4, delay: 6 }] },
  { name: '배포 5일: 왕버그 둘', groups: [{ kind: 'mem_leak', count: 10, gap: 0.9 }, { kind: 'race_condition', count: 18, gap: 0.6, delay: 2 }, { kind: 'boss_bug', count: 2, gap: 6, delay: 8 }] },
  { name: '배포 6일: 롤아웃 50%', groups: [{ kind: 'zombie', count: 24, gap: 0.5 }, { kind: 'flaky_test', count: 18, gap: 0.6, delay: 3 }, { kind: 'typo', count: 20, gap: 0.15, delay: 6 }] },
  { name: '배포 7일: 장애 회고', groups: [{ kind: 'tech_debt', count: 10, gap: 1.3 }, { kind: 'mem_leak', count: 10, gap: 0.9, delay: 3 }, { kind: 'merge_conflict', count: 16, gap: 0.6, delay: 6 }] },
  { name: '배포 8일: 핫픽스 롤백', groups: [{ kind: 'n_plus_one', count: 12, gap: 1.1 }, { kind: 'zombie', count: 20, gap: 0.6, delay: 3 }, { kind: 'race_condition', count: 16, gap: 0.6, delay: 7 }] },
  {
    name: '배포 9일: 롤아웃 100%',
    groups: [
      { kind: 'bug', count: 20, gap: 0.3 },
      { kind: 'off_by_one', count: 16, gap: 0.3, delay: 2 },
      { kind: 'null_ptr', count: 10, gap: 0.7, delay: 4 },
      { kind: 'merge_conflict', count: 10, gap: 0.7, delay: 6 },
      { kind: 'mem_leak', count: 8, gap: 0.9, delay: 8 },
      { kind: 'tech_debt', count: 6, gap: 1.4, delay: 10 },
      { kind: 'typo', count: 30, gap: 0.12, delay: 12 },
      { kind: 'flaky_test', count: 10, gap: 0.7, delay: 14 },
      { kind: 'race_condition', count: 10, gap: 0.7, delay: 16 },
      { kind: 'zombie', count: 10, gap: 0.7, delay: 18 },
      { kind: 'n_plus_one', count: 6, gap: 1.2, delay: 20 },
    ],
  },
  {
    name: '새해 첫 배포: 분산 모놀리스',
    groups: [
      { kind: 'zombie', count: 16, gap: 0.6 },
      { kind: 'null_ptr', count: 16, gap: 0.6, delay: 3 },
      { kind: 'flaky_test', count: 10, gap: 0.7, delay: 6 },
      { kind: 'dist_monolith', count: 1, gap: 1, delay: 14 },
    ],
  },
];

/** 이 스프린트를 막으면 "프리즈 성공" (순위표의 🎉). 그 뒤로는 4막, 그다음 끝없는 야근이 이어진다 */
export const WIN_WAVE = 30;
/** 이 스프린트를 막으면 "새해 배포 성공" (4.0.0, 4막의 끝). 그 뒤로 야근이 이어진다 */
export const DEPLOY_WAVE = 40;
/** 0.1.x 의 "프리즈 성공" 기준 (예전 기록을 읽을 때만 쓴다) */
export const OLD_WIN_WAVE = 10;

/** 야근(정해진 스프린트 뒤)에 섞여 나오는 것 */
const ENDLESS_POOL: readonly EnemyId[] = ['bug', 'off_by_one', 'null_ptr', 'merge_conflict', 'mem_leak', 'tech_debt', 'typo', 'flaky_test', 'race_condition', 'zombie', 'n_plus_one'];
const ENDLESS_BOSSES: readonly EnemyId[] = ['boss_bug', 'spaghetti', 'god_class', 'legacy_code', 'monolith', 'dist_monolith'];

/**
 * n 번째 스프린트 (1 부터). WAVES 뒤로는 끝없이 만들어 낸다 (같은 번호면 언제나 같은 웨이브: 결정론).
 * 야근 k 일차: 무리 셋, 마릿수가 늘고, 5일마다 보스.
 */
export function waveAt(n: number): WaveDef {
  const fixed = WAVES[n - 1];
  if (fixed) return fixed;
  const k = n - WAVES.length; // 1, 2, 3...
  const pick = (i: number): EnemyId => ENDLESS_POOL[(k * 7 + i * 3) % ENDLESS_POOL.length]!;
  const count = (base: number): number => base + Math.floor(k * 1.5);
  const groups: SpawnGroup[] = [
    { kind: pick(0), count: count(14), gap: 0.5 },
    { kind: pick(1), count: count(10), gap: 0.6, delay: 3 },
    { kind: pick(2), count: count(6), gap: 0.9, delay: 6 },
  ];
  if (k % 5 === 0) groups.push({ kind: ENDLESS_BOSSES[(k / 5 - 1) % ENDLESS_BOSSES.length]!, count: 1 + Math.floor(k / 25), gap: 5, delay: 10 });
  return { name: `야근 ${k}일차`, groups };
}

/** 야근 며칠째인지 (야근이 아니면 0). 시즌 4 부터 야근은 4막 뒤(DEPLOY_WAVE 다음)에 시작한다 */
export function overtimeDay(cleared: number, season = 4): number {
  return Math.max(0, cleared - (season >= 4 ? DEPLOY_WAVE : WIN_WAVE));
}

/** 몇 막인지 (야근은 null) */
export function actOf(n: number): string | null {
  if (n > WAVES.length) return null;
  let name: string | null = null;
  for (const a of ACTS) if (n >= a.from) name = a.name;
  return name;
}

/**
 * 난이도 곡선. 스프린트가 오를수록 버그 체력이 늘어난다: 1막은 완만하게, 2·3막은 가파르게, 야근부터는 더 가파르게.
 * (밸런스 테스트가 이 값으로 30 스프린트를 이길 수 있는지, 대충 지으면 2막에서 지는지, 야근이 결국 끝나는지 확인한다)
 */
export const DIFFICULTY = {
  /** 1~10 스프린트: 스프린트마다 */
  act1: 0.08,
  /** 11~30 스프린트: 스프린트마다 */
  later: 0.55,
  /** 31 스프린트부터 (n = 스프린트 − 30, 4막과 야근): × (1 + over1·n + over2·n²) */
  over1: 0.12,
  over2: 0.03,
};
/** @deprecated 0.1.x 이름. DIFFICULTY.act1 과 같다 */
export const HP_GROWTH = DIFFICULTY.act1;
export function hpScaleAt(wave: number): number {
  const w = Math.max(1, wave);
  const d = DIFFICULTY;
  // 31 스프린트부터 곡선이 가팔라진다. 4막(31~40)은 3.x 의 야근 1~10일차와 같은 곡선이다 (4.0.0 에서 WAVES 가 늘어도 곡선은 30 에 묶어 둔다)
  const base = 1 + d.act1 * (Math.min(w, 10) - 1) + d.later * Math.max(0, Math.min(w, WIN_WAVE) - 10);
  const over = Math.max(0, w - WIN_WAVE);
  return base * (1 + d.over1 * over + d.over2 * over * over);
}
/**
 * 스프린트마다 보스가 아닌 버그들의 체력 합계 (예산). 한 곡선으로 매끄럽게 오른다: 막이 바뀌어도 쉬워지지 않는다.
 * 웨이브가 시작될 때 그 웨이브의 마릿수·종류로 나눠 한 마리의 체력 배수를 정한다 (sim.ts startWave).
 * 그래서 오타 떼 웨이브든 기술 부채 웨이브든 같은 스프린트면 버텨야 하는 양이 같다. 보스는 따로 hpScaleAt 을 따른다.
 */
export const BUDGET = {
  /** 크기: 1 스프린트의 합계가 대략 이것 × growth */
  base: 150,
  /** 스프린트 번호의 몇 제곱 (처음에 빠르게) */
  power: 1.02,
  /** 스프린트마다 곱해지는 배수 (꾸준히) */
  growth: 1.075,
  /** 31 스프린트부터 (n = 스프린트 − 30): × (1 + over·n)² */
  over: 0.03,
};
export function hpBudgetAt(wave: number): number {
  const w = Math.max(1, wave);
  const over = Math.max(0, w - WIN_WAVE);
  return BUDGET.base * w ** BUDGET.power * BUDGET.growth ** w * (1 + BUDGET.over * over) ** 2;
}

/** 버그 한 마리가 쓰러질 때까지의 체력 (갈라져 나오는 것까지 합쳐서, 배수 1 기준) */
export function baseHpWithSplits(kind: EnemyId): number {
  const d = ENEMIES[kind];
  return d.hp * (1 + (d.revive ?? 0)) + (d.splits && !d.boss ? d.splits.count * baseHpWithSplits(d.splits.kind) : 0);
}

/** n 스프린트에서 보스가 아닌 버그의 체력 배수: 예산 ÷ (마릿수 × 기본 체력) */
export function normalHpScaleAt(wave: number): number {
  let raw = 0;
  for (const g of waveAt(wave).groups) if (!ENEMIES[g.kind].boss) raw += g.count * baseHpWithSplits(g.kind);
  return raw > 0 ? hpBudgetAt(wave) / raw : hpScaleAt(wave);
}

/**
 * 돈(SP) 곡선. 잡을 때 받는 SP = 버그의 bounty × kill × (1 + growth·(스프린트-1)), 보스는 × boss.
 * 웨이브를 막으면 bonusBase + bonusPerWave × 스프린트 (30 까지).
 * (밸런스 테스트가 이 값으로 보통 실력이 30 스프린트를 깨는지, 30 스프린트까지 다 올리지는 못하는지 확인한다)
 */
export const ECONOMY = {
  kill: 1,
  /** 1.1.0 까지 0.025 (30 스프린트에 ×1.7). 1.2.0 부터 늘지 않는다 */
  growth: 0,
  /** 보스를 잡을 때 받는 SP 배수 (1.1.0 까지 1) */
  boss: 0.5,
  /** 1.1.0 까지 20 + 6 × 스프린트 */
  bonusBase: 15,
  bonusPerWave: 3,
};
export function bountyScaleAt(wave: number): number {
  return ECONOMY.kill * (1 + ECONOMY.growth * Math.max(0, wave - 1));
}
/** 웨이브를 막으면 받는 보너스 */
export function waveBonusAt(wave: number): number {
  return Math.round(ECONOMY.bonusBase + ECONOMY.bonusPerWave * Math.min(wave, WIN_WAVE));
}
/** @deprecated waveBonusAt 을 쓴다 */
export const WAVE_BONUS = { base: 20, perWave: 6 };
