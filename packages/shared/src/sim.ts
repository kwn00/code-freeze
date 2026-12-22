/**
 * 시뮬레이션: 게임 규칙 전부. 화면(DOM)을 쓰지 않고, 같은 입력이면 같은 결과가 나온다 (단위 테스트에서 검사한다).
 * 시간은 고정 간격(STEP)으로만 흐른다. 화면은 state 를 읽어서 그리고, 바꿀 때는 아래 명령 함수만 부른다.
 */
import {
  COLS,
  DEFAULT_DECK,
  DEFAULT_MAP,
  ENEMIES,
  MAPS,
  MAX_STAR,
  ROWS,
  START_LIVES,
  START_MONEY,
  TOWERS,
  ECONOMY,
  ULIMIT,
  UPDATE,
  waveBonusAt,
  WIN_WAVE,
  DEPLOY_WAVE,
  bountyScaleAt,
  hpScaleAt,
  auditChance,
  auditCost,
  isLegend,
  LEGEND_LIMIT,
  OCTOPUS_MIN_LEVEL,
  RECIPES,
  recipeOf,
  type LegendId,
  installCost,
  isDeck,
  normalHpScaleAt,
  uninstallValue,
  updateCost,
  waveAt,
  type Cell,
  type EnemyId,
  type MapId,
  type TowerId,
} from './content';
import type { Rng } from './rng';

export const STEP = 1 / 30;
/** 화상이 이어지는 시간 (초) */
const BURN_TIME = 1.5;
/** 이만큼 걸어 들어와야 맵 안에 보이고, 그때부터 맞는다 (길은 맵 위 바깥 한 칸에서 시작) */
export const ENTER_DIST = 0.5;
/** 탄 속도 (칸/초) */
const SHOT_SPEED = 9;
/** 얼림 규칙: 얼림이 풀린 뒤 immune 초 동안은 다시 얼지 않는다 (2.0.0) */
export const STUN_RULES = { immune: 2.5 };
/** 보스 체력이 난이도 곡선을 따라가는 몫 */
export const BOSS_HP_SHARE = 0.5;
/** 맵에 있을 수 있는 버그 수 (넘치면 더 나오지 않는다: 서버 계산량과 전송량을 지킨다) */
export const MAX_ENEMIES = 400;
/** 정규표현식의 줄 굵기 (줄에서 이만큼 안이면 맞는다, 칸) */
const LINE_HALF_WIDTH = 0.45;
/** 로드 밸런서가 튕겨 갈 수 있는 거리 (칸) */
const CHAIN_JUMP = 1.8;
/**
 * 뒤로 밀기 규칙 (git revert, 2.2.0): 밀린 버그는 immune 초 동안 다시 밀리지 않는다.
 * 무거운 버그·보스는 heavy 배만큼만 밀린다.
 * 한 버그는 모두 합쳐 pushes 번, budget 칸까지만 밀린다 (여러 개를 엇갈려 지어도 영원히 묶어 두지 못하게: 웨이브는 언제나 끝난다).
 * pushes 는 2.3.0: 싼 revert 를 여러 개 쌓아 같은 버그(특히 덜 밀리는 보스)를 몇 번이고 다시 미는 것을 막는다.
 * 몇 개를 짓든 한 버그는 두 번만 밀리므로, 많이 짓기보다 올려서(한 번에 더 멀리) 쓰는 편이 낫다.
 * 입구에서 한 번 밀 거리의 절반도 안 들어온 버그는 밀지 않는다 (거의 못 밀고 횟수만 버리지 않게: knockable)
 */
export const KNOCK_RULES = { immune: 2.0, heavy: 0.5, budget: 3, pushes: 2 };
/**
 * 옆으로 밀치기 규칙 (git push --force, 2.2.0): 가시에 부딪히면 피해 × spike (갑옷 무시).
 * 낭떠러지로 떨어진 버그는 쓰러진 것으로 치고 SP 를 준다. splitOnFall 이 false 면 쓰러질 때 나오는 것(Merge Conflict 의 버그 등)이 나오지 않는다.
 * 타워와 버그가 길 방향으로 일직선이면(옆으로 inLine 칸 안) 옆이 아니라 길 쪽으로 밀쳐 벽에 부딪힌다
 */
export const SHOVE_RULES = { spike: 3, splitOnFall: false, inLine: 0.3 };

export interface Enemy {
  id: number;
  kind: EnemyId;
  hp: number;
  maxHp: number;
  /** 길 위에서 간 거리 (칸) */
  dist: number;
  /** 이번 틱의 속도 배수 (가장 센 둔화 하나만) */
  slow: number;
  burnDps: number;
  burnLeft: number;
  /** 맞은 직후 번쩍임 (초) */
  flash: number;
  /** 얼어 있는 남은 시간 (초) */
  stunLeft: number;
  /** 얼림이 풀린 뒤 다시 얼지 않는 남은 시간 (초). 프리즈를 여러 개 엇갈려 영원히 묶어 두지 못하게 */
  stunImmune: number;
  /** 나온 뒤 흐른 시간 (초): 깨지는 테스트의 사라짐, 보스의 낳기에 쓴다 */
  age: number;
  /** 뒤로 밀린 뒤 다시 밀리지 않는 남은 시간 (초). 2.2.0 */
  knockImmune: number;
  /** 지금까지 뒤로 밀린 거리의 합 (칸). KNOCK_RULES.budget 에 닿으면 더 밀리지 않는다. 없으면 0. 2.2.0 */
  knocked?: number;
  /** 지금까지 뒤로 밀린 횟수. KNOCK_RULES.pushes 에 닿으면 더 밀리지 않는다. 없으면 0. 2.3.0 */
  knocks?: number;
  /** 낭떠러지로 떨어졌다: 밀쳐진 방향 (쓰러짐을 처리할 때 'fall' 로 알린다). 2.2.0 */
  fell?: [number, number];
  /** 한 번 다시 일어났다 (좀비 프로세스). 4.0.0 */
  revived?: boolean;
  /** 지금까지 떼어 낸 수 (분산 모놀리스). 4.0.0 */
  shed?: number;
  /** 고리 맵에서 가용성을 깎은 바퀴 수 (뒤로 밀렸다가 다시 지나가도 한 바퀴는 한 번만). 4.0.0 */
  laps?: number;
}

export interface Tower {
  id: number;
  kind: TowerId;
  col: number;
  row: number;
  /** ★-1 (0 부터 MAX_STAR-1 까지). 순위표에는 "단계"로 남는다 */
  level: number;
  cd: number;
  /** 바라보는 방향 (화면용, 라디안) */
  aim: number;
}

export interface Shot {
  id: number;
  tower: TowerId;
  x: number;
  y: number;
  target: number;
  /** 대상이 사라지면 마지막 자리로 날아간다 */
  tx: number;
  ty: number;
  damage: number;
  splash: number;
  pierce: boolean;
}

/** 화면이 효과를 그리라고 남기는 일. 화면이 읽고 비운다 */
export type GameEvent =
  | { t: 'hit'; x: number; y: number; splash: number; tower: TowerId }
  | { t: 'beam'; x1: number; y1: number; x2: number; y2: number; tower: TowerId }
  | { t: 'stun'; x: number; y: number; r: number }
  /** id: 쓰러진 버그 (화면이 그 버그의 마지막 모습을 그리려고. 3.1.0) */
  | { t: 'kill'; x: number; y: number; id: number; kind: EnemyId; bounty: number }
  | { t: 'leak'; kind: EnemyId; amount: number }
  | { t: 'wave_start'; wave: number }
  /** 웨이브를 막았다: bonus 는 웨이브 보너스, payout 은 버그 바운티가 준 SP (3.0.0) */
  | { t: 'wave_clear'; wave: number; bonus: number; payout: number }
  /** npm install 로 깔렸다 (3.0.0) */
  | { t: 'install'; col: number; row: number; kind: TowerId }
  /** git merge: (col2, row2) 의 도구가 (col, row) 로 합쳐져 kind ★level+1 이 됐다 (3.0.0) */
  | { t: 'merge'; col: number; row: number; col2: number; row2: number; kind: TowerId; level: number }
  /** npm audit fix --force: (col, row) 의 도구가 kind ★level+1 이 됐다. ok: 붙었다(★+1) / 아니면 같은 ★ 의 다른 종류. 4.0.0 */
  | { t: 'audit'; col: number; row: number; kind: TowerId; level: number; ok: boolean }
  /** git merge --octopus: (col2, row2) · (col3, row3) 의 도구가 (col, row) 로 모여 전설 도구 kind 가 됐다. 4.0.0 */
  | { t: 'octopus'; col: number; row: number; col2: number; row2: number; col3: number; row3: number; kind: LegendId }
  | { t: 'boss'; kind: EnemyId }
  /** 뒤로 밀렸다 (git revert): 밀리기 전 자리 → 밀린 자리. 2.2.0 */
  | { t: 'knock'; x1: number; y1: number; x2: number; y2: number }
  /** 옆으로 밀치는 타워가 밀쳤다 (둘레 r 칸). 2.2.0 */
  | { t: 'shove'; x: number; y: number; r: number }
  /** 밀쳐져 부딪혔다: 벽(보통 땅·타워·길), 가시, 또는 낭떠러지에서 버텼다(무거운 버그). (dx, dy) 는 밀쳐진 방향. 2.2.0 */
  | { t: 'slam'; x: number; y: number; dx: number; dy: number; hazard: 'wall' | 'spike' | 'pit' }
  /** 낭떠러지로 떨어졌다 (쓰러진 것으로 친다). 2.2.0. id: 떨어진 버그 (3.1.0) */
  | { t: 'fall'; x: number; y: number; dx: number; dy: number; id: number; kind: EnemyId; bounty: number }
  /** 쓰러졌다가 다시 일어났다 (좀비 프로세스). 4.0.0 */
  | { t: 'revive'; x: number; y: number; id: number; kind: EnemyId }
  /** 보스가 한 조각을 떼어 냈다 (분산 모놀리스). (x, y) 는 보스 자리, kind 는 떼어 낸 것. 4.0.0 */
  | { t: 'shed'; x: number; y: number; kind: EnemyId }
  /** WIN_WAVE 스프린트를 막았다 (판은 4막으로 이어진다) */
  | { t: 'freeze_done'; wave: number }
  /** DEPLOY_WAVE 스프린트를 막았다: 4막 끝, 새해 배포 성공 (판은 야근으로 이어진다). 4.0.0 */
  | { t: 'deploy_done'; wave: number }
  | { t: 'lost' }
  /** 고리 맵에서 버그가 한도를 넘어 끝났다 (바로 뒤에 lost 가 온다). count: 그때 맵 위 버그 수. 4.0.0 */
  | { t: 'oom'; count: number }
  | { t: 'retired' };

/**
 * build: 짓는 중 / wave: 웨이브 중 / lost: prod 가 내려가 끝 / retired: 스스로 퇴근해서 끝.
 * 'won' 은 0.1.x 의 끝(10 스프린트)이었고 지금은 쓰지 않는다 (30 스프린트 뒤에도 4막과 야근이 이어진다)
 */
export type Status = 'build' | 'wave' | 'won' | 'lost' | 'retired';

interface Spawn {
  at: number;
  kind: EnemyId;
}

/** 장애 보고서(4.2.0)를 쓰려고 모아 두는 셈. 규칙은 이것을 읽지 않는다 */
export interface LossLog {
  /** 이 스프린트를 시작할 때의 가용성 */
  from: number;
  /** 이 스프린트에서 종류마다 깎은 가용성 · 횟수(고리 맵은 바퀴 수) · 마지막 것이 남긴 체력(0~1) */
  wave: Partial<Record<EnemyId, { amount: number; count: number; hp: number }>>;
  /** 앞 스프린트들에서 종류마다 깎은 가용성 */
  before: Partial<Record<EnemyId, number>>;
}

export interface State {
  /** 이 판의 맵 (판을 만들 때 정하고 바뀌지 않는다) */
  map: MapId;
  /** package.json: 이 판에서 쓰는 도구 DECK_SIZE 종 (판을 만들 때 정하고 바뀌지 않는다. 3.0.0) */
  deck: TowerId[];
  /** 주머니: 이번 바퀴에 아직 나오지 않은 도구. 순서는 없다 (깔 때 남은 것 중에서 무작위로 고른다). 비면 다음 설치 때 deck 으로 다시 채운다 */
  bag: TowerId[];
  /** 이 판에서 npm install 한 횟수 (installCost) */
  installs: number;
  /** 이 판에서 npm audit fix --force 한 횟수 (auditCost 가 한 번마다 비싸진다. 4.0.0) */
  audits: number;
  /** npm update 단계: deck 의 같은 자리 도구마다 0~UPDATE.costs.length */
  ups: number[];
  time: number;
  money: number;
  lives: number;
  /** 지금(또는 마지막으로) 진행한 웨이브 번호. 0 = 아직 시작 전 */
  wave: number;
  status: Status;
  /** 웨이브가 시작된 뒤 흐른 시간 */
  waveTime: number;
  queue: Spawn[];
  enemies: Enemy[];
  towers: Tower[];
  shots: Shot[];
  events: GameEvent[];
  kills: number;
  /** 지금 웨이브가 시작될 때의 kills. 웨이브 중에 끝나면(퇴근·장애·닫힘) 막지 못한 웨이브에서 잡은 것은 기록에 넣지 않는다 */
  killsAtWaveStart: number;
  /** 지금 웨이브가 시작될 때의 time (= 막은 스프린트까지 걸린 게임 안 시간) */
  timeAtWaveStart: number;
  /** 이번 웨이브의 보스가 아닌 버그 체력 배수 (content.ts normalHpScaleAt) */
  waveHpScale: number;
  nextId: number;
  /** 고리 맵에서 버그가 너무 많아져(OOM) 끝났다. 4.0.0 */
  oom?: boolean;
  /** 장애 보고서용 셈 (첫 스프린트를 시작하면 생긴다. 상태 메시지에는 싣지 않는다). 4.2.0 */
  loss?: LossLog;
}

// ── 길 ─────────────────────────────────────────

/** 맵 하나의 길 모양 (content.ts 의 MapDef 에서 한 번 계산해 둔다) */
export interface MapGeo {
  path: readonly Cell[];
  /** 꺾임점 사이 길이의 누적 (칸) */
  seg: readonly number[];
  /** 길의 전체 길이 (칸) */
  length: number;
  /** 길이 지나는 칸 ("col,row"). 여기에는 지을 수 없다. 맵 바로 바깥의 첫 점(들어오는 곳)도 든다 */
  tiles: ReadonlySet<string>;
  /** prod 서버가 놓인 칸 (길의 끝) */
  prod: Cell;
  /** 낭떠러지 칸 ("col,row"). 지을 수 없다 (2.2.0) */
  pits: ReadonlySet<string>;
  /** 가시 칸 ("col,row"). 지을 수 없다 (2.2.0) */
  spikes: ReadonlySet<string>;
  /** 고리 (4.0.0 while(true)): 고리가 시작되는 거리 start 와 한 바퀴 길이 len. 없으면 보통 맵 (prod 에서 끝난다) */
  loop: { start: number; len: number } | null;
}

const cellKeys = (cells: readonly Cell[] | undefined): ReadonlySet<string> => new Set((cells ?? []).map(([c, r]) => `${c},${r}`));

function makeGeo(def: { path: readonly Cell[]; pits?: readonly Cell[]; spikes?: readonly Cell[]; loop?: number }): MapGeo {
  const { path } = def;
  const seg: number[] = [0];
  const tiles = new Set<string>();
  for (let i = 1; i < path.length; i++) {
    const [ax, ay] = path[i - 1]!;
    const [bx, by] = path[i]!;
    seg.push(seg[i - 1]! + Math.abs(bx - ax) + Math.abs(by - ay));
    let x = ax;
    let y = ay;
    tiles.add(`${x},${y}`);
    while (x !== bx || y !== by) {
      x += Math.sign(bx - x);
      y += Math.sign(by - y);
      tiles.add(`${x},${y}`);
    }
  }
  const length = seg[seg.length - 1]!;
  let loop: MapGeo['loop'] = null;
  if (def.loop !== undefined) {
    const a = path[def.loop];
    const b = path[path.length - 1]!;
    if (!a || a[0] !== b[0] || a[1] !== b[1] || def.loop === 0) throw new Error('bad loop');
    loop = { start: seg[def.loop]!, len: length - seg[def.loop]! };
  }
  return { path, seg, length, tiles, prod: path[path.length - 1]!, pits: cellKeys(def.pits), spikes: cellKeys(def.spikes), loop };
}

const GEO = new Map<MapId, MapGeo>();
/** 맵의 길 모양. 처음 물을 때 계산해 둔다 */
export function mapGeo(map: MapId): MapGeo {
  let g = GEO.get(map);
  if (!g) {
    const def = MAPS[map];
    if (!def) throw new Error(`unknown map: ${map}`);
    g = makeGeo(def);
    GEO.set(map, g);
  }
  return g;
}

/**
 * 고리 맵 (4.0.0): 버그의 거리는 걸어 온 거리 그대로 계속 늘어난다 (가장 많이 돈 버그가 '가장 앞선' 버그).
 * 자리를 셀 때만 고리 위로 감는다. 보통 맵은 그대로 돌려준다
 */
function wrapDist(g: MapGeo, dist: number): number {
  if (!g.loop || dist <= g.loop.start) return dist;
  return g.loop.start + ((dist - g.loop.start) % g.loop.len);
}

/** 고리 맵에서 이 거리까지 돈 바퀴 수 (보통 맵은 0) */
export function lapsAt(g: MapGeo, dist: number): number {
  if (!g.loop || dist <= g.loop.start) return 0;
  return Math.floor((dist - g.loop.start) / g.loop.len);
}

/** 길 위 거리 → 칸 좌표 (칸의 가운데가 정수 + 0.5). 꺾임점이 몇 개뿐이라 앞에서부터 찾는다 (2.0.0 과 같은 계산) */
function pointOn(g: MapGeo, dist: number): [number, number] {
  const { path, seg, length } = g;
  const d = Math.max(0, Math.min(length, wrapDist(g, dist)));
  let i = 1;
  while (i < seg.length - 1 && seg[i]! < d) i++;
  const [ax, ay] = path[i - 1]!;
  const [bx, by] = path[i]!;
  const len = seg[i]! - seg[i - 1]!;
  const k = len === 0 ? 0 : (d - seg[i - 1]!) / len;
  return [ax + (bx - ax) * k + 0.5, ay + (by - ay) * k + 0.5];
}

/** 길 위 거리에서 걷는 방향 (가로나 세로의 단위 벡터). pointOn 과 같은 구간을 고른다 */
function dirOn(g: MapGeo, dist: number): [number, number] {
  const { path, seg, length } = g;
  const d = Math.max(0, Math.min(length, wrapDist(g, dist)));
  let i = 1;
  while (i < seg.length - 1 && seg[i]! < d) i++;
  const [ax, ay] = path[i - 1]!;
  const [bx, by] = path[i]!;
  return [Math.sign(bx - ax), Math.sign(by - ay)];
}

/** 길 위 거리 → 칸 좌표 (칸의 가운데가 정수 + 0.5) */
export function pathPoint(map: MapId, dist: number): [number, number] {
  return pointOn(mapGeo(map), dist);
}

// ── 만들기와 명령 ───────────────────────────────

/**
 * 새 판. deck 은 package.json (서로 다른 도구 DECK_SIZE 종. 3.0.0). 모양이 틀리면 멈춘다 (서버는 parseClientMsg 로 먼저 확인한다)
 */
export function newGame(map: MapId = DEFAULT_MAP, deck: readonly TowerId[] = DEFAULT_DECK): State {
  mapGeo(map); // 모르는 맵이면 여기서 멈춘다
  if (!isDeck(deck)) throw new Error('bad deck');
  return {
    map,
    deck: [...deck],
    bag: [],
    installs: 0,
    audits: 0,
    ups: deck.map(() => 0),
    time: 0,
    money: START_MONEY,
    lives: START_LIVES,
    wave: 0,
    status: 'build',
    waveTime: 0,
    queue: [],
    enemies: [],
    towers: [],
    shots: [],
    events: [],
    kills: 0,
    killsAtWaveStart: 0,
    timeAtWaveStart: 0,
    waveHpScale: 1,
    nextId: 1,
  };
}

export function towerAt(s: State, col: number, row: number): Tower | undefined {
  return s.towers.find((t) => t.col === col && t.row === row);
}

/** 이 칸에 도구를 놓을 수 있는가 (길·낭떠러지·가시·다른 도구가 아닌 맵 안의 칸. 돈·한도는 따로) */
export function canBuildAt(s: State, col: number, row: number): boolean {
  if (!Number.isInteger(col) || !Number.isInteger(row)) return false;
  if (col < 0 || row < 0 || col >= COLS || row >= ROWS) return false;
  const g = mapGeo(s.map);
  const key = `${col},${row}`;
  if (g.tiles.has(key) || g.pits.has(key) || g.spikes.has(key)) return false;
  return !towerAt(s, col, row);
}

/** 무작위 값 하나 (Rng 가 범위 밖의 값을 주면 멈춘다: 서버의 실수를 조용히 넘기지 않는다) */
function roll(rng: Rng, n: number): number {
  const v = rng(n);
  if (!Number.isInteger(v) || v < 0 || v >= n) throw new Error(`bad rng value ${v} for ${n}`);
  return v;
}

/** "다음 자리"를 고를 때 길 칸을 세는 반지름 (칸). 도구마다 사거리가 달라서 그 가운데쯤 */
const SPOT_RADIUS = 2.5;
const SPOTS = new Map<MapId, readonly Cell[]>();
/**
 * 서버가 고르는 설치 자리의 순서 (맵마다 한 번 계산): 반지름 SPOT_RADIUS 안의 길 칸이 많은 칸부터,
 * 같으면 prod 에 가까운 칸, 그다음 아래·왼쪽 칸부터. 정해진 규칙이라 화면이 미리 보여 줄 수 있다
 */
export function spotOrder(map: MapId): readonly Cell[] {
  let out = SPOTS.get(map);
  if (out) return out;
  const g = mapGeo(map);
  const path: Cell[] = [];
  for (const k of g.tiles) {
    const [c, r] = k.split(',').map(Number) as [number, number];
    if (c >= 0 && r >= 0 && c < COLS && r < ROWS) path.push([c, r]);
  }
  const cells: { cell: Cell; n: number; prod: number }[] = [];
  for (let r = 0; r < ROWS; r++)
    for (let c = 0; c < COLS; c++) {
      const key = `${c},${r}`;
      if (g.tiles.has(key) || g.pits.has(key) || g.spikes.has(key)) continue;
      let n = 0;
      for (const [pc, pr] of path) if ((pc - c) ** 2 + (pr - r) ** 2 <= SPOT_RADIUS * SPOT_RADIUS) n++;
      cells.push({ cell: [c, r], n, prod: (g.prod[0] - c) ** 2 + (g.prod[1] - r) ** 2 });
    }
  cells.sort((a, b) => b.n - a.n || a.prod - b.prod || b.cell[1] - a.cell[1] || a.cell[0] - b.cell[0]);
  out = cells.map((x) => x.cell);
  SPOTS.set(map, out);
  return out;
}

/** npm install 을 자리 없이 눌렀을 때 깔리는 칸 (빈칸이 없으면 null) */
export function nextSpot(s: State): Cell | null {
  for (const c of spotOrder(s.map)) if (canBuildAt(s, c[0], c[1])) return c;
  return null;
}

/** 지금 npm install 할 수 있는가 (판이 진행 중, 한도 아래, 돈) */
export function canInstall(s: State): boolean {
  return !isOver(s) && s.towers.length < ULIMIT && s.money >= installCost(s.installs);
}

/**
 * npm install: package.json 의 도구 하나를 ★1 로 깐다. 자리를 주면 그 칸, 없으면 nextSpot.
 * 주머니 방식: 한 바퀴(DECK_SIZE 번) 안에 모든 도구가 한 번씩 나온다. 무엇이 나올지는 미리 정해 두지 않고 깔 때 남은 것 중에서 고른다
 */
export function install(s: State, rng: Rng, col?: number, row?: number): Tower | null {
  if (!canInstall(s)) return null;
  const cell: Cell | null = col === undefined || row === undefined ? nextSpot(s) : canBuildAt(s, col, row) ? [col, row] : null;
  if (!cell) return null;
  if (s.bag.length === 0) s.bag = [...s.deck];
  const kind = s.bag.splice(roll(rng, s.bag.length), 1)[0]!;
  s.money -= installCost(s.installs);
  s.installs++;
  const t: Tower = { id: s.nextId++, kind, col: cell[0], row: cell[1], level: 0, cd: 0, aim: Math.PI / 2 };
  s.towers.push(t);
  s.events.push({ t: 'install', col: t.col, row: t.row, kind });
  return t;
}

/** 둘을 합칠 수 있는가: 다른 도구 둘, 같은 종류, 같은 ★, 가장 높은 ★ 이 아님 */
export function canMerge(a: Tower, b: Tower): boolean {
  return a.id !== b.id && a.kind === b.kind && a.level === b.level && a.level < MAX_STAR - 1 && !isLegend(a.kind);
}

/** t 와 합칠 수 있는 도구들 */
export function mergePartners(s: State, t: Tower): Tower[] {
  return s.towers.filter((x) => canMerge(t, x));
}

/**
 * git merge: 같은 도구 · 같은 ★ 둘 → ★ 하나 높은 도구 하나. 종류는 package.json 의 도구 중 무작위 (같은 종류도 나올 수 있다).
 * 결과는 id 의 칸에 서고 with 의 칸은 빈다. 웨이브 중에도 된다. 합친 도구는 쿨다운을 처음부터 기다린다 (합쳐서 바로 쏘지 못하게)
 */
export function merge(s: State, rng: Rng, id: number, withId: number): Tower | null {
  if (isOver(s)) return null;
  const a = s.towers.find((x) => x.id === id);
  const b = s.towers.find((x) => x.id === withId);
  if (!a || !b || !canMerge(a, b)) return null;
  const kind = s.deck[roll(rng, s.deck.length)]!;
  s.towers.splice(s.towers.indexOf(b), 1);
  a.kind = kind;
  a.level++;
  a.cd = TOWERS[kind].levels[a.level]!.cooldown;
  s.events.push({ t: 'merge', col: a.col, row: a.row, col2: b.col, row2: b.row, kind, level: a.level });
  return a;
}

/** npm audit fix --force 의 값 (이 판에서 한 도박 수까지 넣어서) */
export function auditCostOf(s: Pick<State, 'installs' | 'audits'>, t: Pick<Tower, 'level'>): number {
  return auditCost(s.installs, t.level, s.audits);
}

/** 이 도구에 도박할 수 있는가: 판이 진행 중, ★ 이 도박할 수 있는 단계, SP 가 넉넉하다 */
export function canAudit(s: State, t: Tower): boolean {
  return !isOver(s) && !isLegend(t.kind) && auditChance(t.level) !== null && s.money >= auditCostOf(s, t);
}

/**
 * npm audit fix --force (4.0.0): 도구 하나의 ★ 을 걸고 뽑는다. 웨이브 중에도 된다 (합치기처럼).
 * 붙으면 같은 종류 ★+1. 아니면 ★ 은 그대로, 종류만 package.json 의 다른 종류 가운데 하나로 바뀐다 (부서지거나 ★ 이 내려가지는 않는다).
 * 결과는 Rng(서버는 CSPRNG)로 그때그때 정한다. 어느 쪽이든 쿨다운은 처음부터 다시 (도박해서 바로 쏘지 못하게)
 */
export function audit(s: State, rng: Rng, id: number): Tower | null {
  const t = s.towers.find((x) => x.id === id);
  if (!t || !canAudit(s, t)) return null;
  s.money -= auditCostOf(s, t);
  s.audits++;
  const ok = roll(rng, 100) < auditChance(t.level)!;
  if (ok) t.level++;
  else {
    const others = s.deck.filter((k) => k !== t.kind);
    t.kind = others[roll(rng, others.length)]!;
  }
  t.cd = TOWERS[t.kind].levels[t.level]!.cooldown;
  s.events.push({ t: 'audit', col: t.col, row: t.row, kind: t.kind, level: t.level, ok });
  return t;
}

/** 판 위의 전설 도구 수 */
export function legendCount(s: Pick<State, 'towers'>): number {
  return s.towers.reduce((n, t) => n + (isLegend(t.kind) ? 1 : 0), 0);
}

/**
 * git merge --octopus 의 재료 셋 (4.0.0): t 가 조합법 재료라면, 나머지 두 재료로 쓸 도구를 고른다.
 * 재료마다 ★4 이상 가운데 가장 낮은 ★ (같으면 먼저 깐 것): 높은 ★ 은 남겨 두는 편이 낫다.
 * 셋이 다 모이지 않으면 null. 이 판의 package.json 에 든 조합법이어야 한다 (판 위 도구는 모두 package.json 의 종류다)
 */
export function octopusSet(s: Pick<State, 'towers' | 'deck'>, t: Tower): [Tower, Tower, Tower] | null {
  const legend = recipeOf(s.deck);
  if (!legend || t.level < OCTOPUS_MIN_LEVEL || !(RECIPES[legend] as readonly TowerId[]).includes(t.kind)) return null;
  const out: Tower[] = [t];
  for (const kind of RECIPES[legend]) {
    if (kind === t.kind) continue;
    let best: Tower | undefined;
    for (const x of s.towers) {
      if (x.kind !== kind || x.level < OCTOPUS_MIN_LEVEL) continue;
      if (!best || x.level < best.level || (x.level === best.level && x.id < best.id)) best = x;
    }
    if (!best) return null;
    out.push(best);
  }
  return out as [Tower, Tower, Tower];
}

/** 이 셋으로 전설 도구를 만들 수 있는가: 판이 진행 중, 서로 다른 셋, 모두 ★4 이상, 이 덱의 조합법 재료와 꼭 맞음, 판에 전설이 아직 한도 아래 */
export function canOctopus(s: State, a: Tower, b: Tower, c: Tower): boolean {
  if (isOver(s) || legendCount(s) >= LEGEND_LIMIT) return false;
  if (a.id === b.id || a.id === c.id || b.id === c.id) return false;
  if (a.level < OCTOPUS_MIN_LEVEL || b.level < OCTOPUS_MIN_LEVEL || c.level < OCTOPUS_MIN_LEVEL) return false;
  const legend = recipeOf(s.deck);
  if (!legend) return false;
  const need = RECIPES[legend] as readonly TowerId[];
  const kinds = new Set([a.kind, b.kind, c.kind]);
  return kinds.size === 3 && need.every((k) => kinds.has(k));
}

/**
 * git merge --octopus (4.0.0): 조합법 재료 셋 → 전설 도구 하나. 결과는 id 의 칸에 서고 나머지 두 칸은 빈다.
 * 뽑기가 없다 (결과가 정해져 있다). 웨이브 중에도 된다 (합치기처럼). 전설은 쿨다운을 처음부터 기다린다
 */
export function octopus(s: State, id: number, aId: number, bId: number): Tower | null {
  const t = s.towers.find((x) => x.id === id);
  const a = s.towers.find((x) => x.id === aId);
  const b = s.towers.find((x) => x.id === bId);
  if (!t || !a || !b || !canOctopus(s, t, a, b)) return null;
  const kind = recipeOf(s.deck)!;
  s.towers = s.towers.filter((x) => x !== a && x !== b);
  t.kind = kind;
  t.level = 0;
  t.cd = TOWERS[kind].levels[0]!.cooldown;
  s.events.push({ t: 'octopus', col: t.col, row: t.row, col2: a.col, row2: a.row, col3: b.col, row3: b.row, kind });
  return t;
}

/** git mv: 웨이브 사이에만, 빈칸으로, 공짜로 (웨이브 중에 옮기면 멈춤을 눌러 보스를 따라다닐 수 있다) */
export function move(s: State, id: number, col: number, row: number): boolean {
  if (s.status !== 'build') return false;
  const t = s.towers.find((x) => x.id === id);
  if (!t || !canBuildAt(s, col, row)) return false;
  t.col = col;
  t.row = row;
  return true;
}

/** npm update 단계 (package.json 에 없는 도구는 0) */
export function updateLevel(s: Pick<State, 'deck' | 'ups'>, kind: TowerId): number {
  const i = s.deck.indexOf(kind);
  return i < 0 ? 0 : (s.ups[i] ?? 0);
}

/** 이 종류의 힘 배수: npm update 한 단계마다 +UPDATE.bonus (피해·화상·커피·바운티에 곱한다) */
export function powerOf(s: Pick<State, 'deck' | 'ups'>, kind: TowerId): number {
  return 1 + UPDATE.bonus * updateLevel(s, kind);
}

/** npm update: package.json 의 한 종류 전체(앞으로 깔 것까지)를 강화한다 */
export function update(s: State, kind: TowerId): boolean {
  if (isOver(s)) return false;
  const i = s.deck.indexOf(kind);
  if (i < 0) return false;
  const cost = updateCost(s.ups[i]!);
  if (cost === null || s.money < cost) return false;
  s.money -= cost;
  s.ups[i]!++;
  return true;
}

/** 이 도구를 지우면 돌려받는 SP. 전설 도구는 없다 (4.0.0. 재료 셋의 값을 하나로 돌려받지 않게). 화면도 이 값을 보인다 (4.0.1) */
export function refundOf(t: Pick<Tower, 'kind' | 'level'>): number {
  return isLegend(t.kind) ? 0 : uninstallValue(t.level);
}

/** npm uninstall: 지우고 작은 값(refundOf)만 돌려받는다. 시즌 2 의 원가 되돌리기는 없다 (지우고 다시 뽑기가 공짜가 되지 않게) */
export function uninstall(s: State, id: number): boolean {
  if (isOver(s)) return false;
  const i = s.towers.findIndex((x) => x.id === id);
  if (i < 0) return false;
  s.money += refundOf(s.towers[i]!);
  s.towers.splice(i, 1);
  return true;
}

/** 판이 끝났는가 (더 바꿀 수 없다) */
export function isOver(s: State): boolean {
  return s.status === 'won' || s.status === 'lost' || s.status === 'retired';
}

/** 기록에 넣을 잡은 버그 수: 막은 스프린트까지만 (웨이브 중에 끝났으면 그 웨이브 시작 때까지) */
export function recordedKills(s: State): number {
  return s.status === 'wave' || s.status === 'lost' ? s.killsAtWaveStart : s.kills;
}

/**
 * 기록에 넣을 클리어 시간 (초): 막은 스프린트까지 웨이브가 돈 게임 안 시간의 합.
 * 빠르기·멈춤·짓는 시간과 상관없다 (게임 안 시간은 웨이브 중에만 흐른다). 웨이브 중에 끝났으면 그 웨이브는 빼고
 */
export function recordedTime(s: State): number {
  return s.status === 'wave' || s.status === 'lost' ? s.timeAtWaveStart : s.time;
}

/** 막은 스프린트 수 (순위표의 점수) */
export function clearedOf(s: State): number {
  return s.status === 'wave' || s.status === 'lost' ? s.wave - 1 : s.wave;
}

/** 스스로 끝내기 (퇴근). 웨이브 중이면 그 웨이브는 막지 못한 것으로 친다 */
export function retire(s: State): boolean {
  if (isOver(s)) return false;
  s.queue = [];
  s.shots = [];
  s.kills = recordedKills(s);
  s.time = recordedTime(s);
  s.wave = clearedOf(s);
  s.status = 'retired';
  s.events.push({ t: 'retired' });
  return true;
}

/** 다음 웨이브 시작. 짓는 중일 때만 (30 스프린트 뒤에도 끝없이) */
export function startWave(s: State): boolean {
  if (s.status !== 'build') return false;
  s.wave++;
  s.status = 'wave';
  s.killsAtWaveStart = s.kills;
  s.timeAtWaveStart = s.time;
  s.waveTime = 0;
  s.waveHpScale = normalHpScaleAt(s.wave);
  const before = { ...s.loss?.before };
  for (const [kind, w] of Object.entries(s.loss?.wave ?? {}) as [EnemyId, { amount: number }][]) before[kind] = (before[kind] ?? 0) + w.amount;
  s.loss = { from: s.lives, wave: {}, before };
  const def = waveAt(s.wave);
  for (const g of def.groups) {
    for (let i = 0; i < g.count; i++) s.queue.push({ at: (g.delay ?? 0) + i * g.gap, kind: g.kind });
  }
  s.queue.sort((a, b) => a.at - b.at);
  s.events.push({ t: 'wave_start', wave: s.wave });
  return true;
}

export function hpScale(wave: number): number {
  return hpScaleAt(wave);
}

/**
 * 이 스프린트에 나오는 버그 한 마리의 체력. 판(spawn)과 다음 스프린트 미리 보기(4.2.0)가 같은 식을 쓴다.
 * 보스는 체력이 절반 속도로 늘어난다 (늦은 막의 보스도 4단계를 다 올리지 않고 잡을 수 있게).
 * 보스가 아닌 버그는 그 웨이브의 체력 예산에 맞춘 배수 (normalScale: startWave 가 정한 waveHpScale)
 */
export function enemyHpAt(kind: EnemyId, wave: number, normalScale = normalHpScaleAt(wave)): number {
  const def = ENEMIES[kind];
  return Math.max(1, Math.round(def.hp * (def.boss ? 1 + (hpScale(wave) - 1) * BOSS_HP_SHARE : normalScale)));
}

/** 가용성을 깎고, 장애 보고서에 무엇이 깎았는지 적어 둔다 (4.2.0). 0 아래로는 내려가지 않으므로 실제로 깎인 만큼만 적는다 */
function loseLives(s: State, e: Enemy, leak: number): void {
  const was = s.lives;
  s.lives = Math.max(0, was - leak);
  if (!s.loss || s.lives === was) return;
  const w = (s.loss.wave[e.kind] ??= { amount: 0, count: 0, hp: 0 });
  w.amount += was - s.lives;
  w.count++;
  w.hp = e.hp / e.maxHp;
}

function spawn(s: State, kind: EnemyId, dist = 0): Enemy | null {
  if (s.enemies.length >= MAX_ENEMIES) return null;
  const hp = enemyHpAt(kind, s.wave, s.waveHpScale || hpScale(s.wave));
  const e: Enemy = { id: s.nextId++, kind, hp, maxHp: hp, dist, slow: 1, burnDps: 0, burnLeft: 0, flash: 0, stunLeft: 0, stunImmune: 0, age: 0, knockImmune: 0 };
  // 고리 맵 (4.0.0): 돌던 버그에게서 나온 버그는 이미 지난 바퀴를 다시 깎지 않는다
  const g = mapGeo(s.map);
  if (g.loop) e.laps = lapsAt(g, dist);
  s.enemies.push(e);
  if (ENEMIES[kind].boss) s.events.push({ t: 'boss', kind });
  return e;
}

// ── 한 틱 ──────────────────────────────────────

export function enemyPos(s: Pick<State, 'map'>, e: Enemy): [number, number] {
  return pathPoint(s.map, e.dist);
}

/** 깨지는 테스트가 지금 사라져 있는가 (겨냥되지 않는다. 둘레 공격은 맞는다) */
export function isPhased(e: Enemy): boolean {
  const ph = ENEMIES[e.kind].phase;
  if (!ph) return false;
  return e.age % (ph[0] + ph[1]) >= ph[0];
}

function damage(e: Enemy, amount: number, pierce: boolean): void {
  if (e.hp <= 0) return;
  const armor = pierce ? 0 : ENEMIES[e.kind].armor;
  e.hp -= Math.max(1, amount - armor);
  e.flash = 0.08;
}

/** 겨냥할 수 있는 버그인가 (맵에 들어왔고, 살아 있고, 사라져 있지 않다) */
function targetable(e: Enemy, reveal = false): boolean {
  return e.hp > 0 && e.dist >= ENTER_DIST && (reveal || !isPhased(e));
}

/** 아직 더 밀 수 있는 거리 (칸): 한 버그는 모두 합쳐 KNOCK_RULES.budget 칸까지만 밀린다 */
export function knockRoom(e: Enemy): number {
  return Math.max(0, KNOCK_RULES.budget - (e.knocked ?? 0));
}

/** 이 버그를 한 번에 미는 거리 (칸): 타워의 knock. 무거운 버그·보스는 KNOCK_RULES.heavy 배 */
function knockFull(e: Enemy, knock: number): number {
  return knock * (isHeavy(e) ? KNOCK_RULES.heavy : 1);
}

/**
 * 지금 뒤로 밀 수 있는가: 면역이 끝났고, 밀릴 횟수와 거리가 남았고, 맵 입구에서 한 번 밀 거리(knockFull)의 절반 이상 들어와 있다.
 * 입구 바로 앞의 버그는 뒤로 갈 곳이 거의 없어서 밀지 않고 맞히기만 한다 (2.3.0: 거의 못 밀고 두 번 중 한 번을 버리지 않게)
 */
function knockable(e: Enemy, knock: number): boolean {
  return e.knockImmune <= 0 && (e.knocks ?? 0) < KNOCK_RULES.pushes && knockRoom(e) > 1e-9 && e.dist - ENTER_DIST >= knockFull(e, knock) / 2;
}

/** 사거리 안에서 prod 에 가장 가까운(가장 멀리 간) 버그. knock(미는 거리)이 있으면 지금 밀 수 있는 버그(knockable)를 먼저 고른다 */
function pickTarget(s: State, g: MapGeo, x: number, y: number, range: number, knock = 0, reveal = false): Enemy | undefined {
  let best: Enemy | undefined;
  let bestFree: Enemy | undefined;
  for (const e of s.enemies) {
    if (!targetable(e, reveal)) continue;
    const [ex, ey] = pointOn(g, e.dist);
    if ((ex - x) ** 2 + (ey - y) ** 2 > range * range) continue;
    if (!best || e.dist > best.dist) best = e;
    if (knock > 0 && knockable(e, knock) && (!bestFree || e.dist > bestFree.dist)) bestFree = e;
  }
  return bestFree ?? best;
}

/** 무거운 버그 (낭떠러지로 떨어지지 않고, 덜 밀린다) */
export function isHeavy(e: Enemy): boolean {
  const def = ENEMIES[e.kind];
  return !!(def.boss || def.heavy);
}

/**
 * 버그 하나를 (x, y) 에 선 타워 반대쪽 옆으로 밀친다 (git push --force).
 * 밀쳐진 쪽 칸이 낭떠러지면 떨어지고(무거우면 버틴다), 가시면 크게 다치고, 그 밖(땅·타워·길·맵 밖)이면 벽에 부딪힌다.
 * 버그는 길에서 벗어나지 않는다: 부딪힌 뒤 그 자리에 그대로 있다 (떨어지면 사라진다)
 */
function shoveOne(s: State, g: MapGeo, e: Enemy, ex: number, ey: number, x: number, y: number, dmg: number): void {
  const [ux, uy] = dirOn(g, e.dist);
  const vx = ex - x;
  const vy = ey - y;
  const along = vx * ux + vy * uy;
  const nx = vx - along * ux;
  const ny = vy - along * uy;
  let dx: number;
  let dy: number;
  if (Math.hypot(nx, ny) >= SHOVE_RULES.inLine) {
    // 길에 수직으로, 타워 반대쪽
    dx = ux === 0 ? Math.sign(nx) : 0;
    dy = uy === 0 ? Math.sign(ny) : 0;
  } else {
    // 타워가 길 방향으로 일직선 위에 있다: 길 쪽으로 밀쳐 앞뒤 길에 부딪힌다 (움직이지는 않는다)
    dx = Math.sign(along) * ux;
    dy = Math.sign(along) * uy;
  }
  const key = `${Math.floor(ex) + dx},${Math.floor(ey) + dy}`;
  if (g.pits.has(key)) {
    if (!isHeavy(e)) {
      e.hp = 0;
      e.fell = [dx, dy];
      return;
    }
    damage(e, dmg, false);
    s.events.push({ t: 'slam', x: ex, y: ey, dx, dy, hazard: 'pit' });
  } else if (g.spikes.has(key)) {
    damage(e, dmg * SHOVE_RULES.spike, true);
    s.events.push({ t: 'slam', x: ex, y: ey, dx, dy, hazard: 'spike' });
  } else {
    damage(e, dmg, false);
    s.events.push({ t: 'slam', x: ex, y: ey, dx, dy, hazard: 'wall' });
  }
}

export function step(s: State): void {
  // 버그 위치는 틱마다 여러 번 묻는다: 맵의 길 모양은 한 번만 찾아 둔다
  const geo = mapGeo(s.map);
  /** 버그가 prod 에 닿는 거리. 고리 맵은 끝이 없다 (4.0.0) */
  const pathLen = geo.loop ? Infinity : geo.length;
  if (s.status !== 'wave') return;
  const dt = STEP;
  s.time += dt;
  s.waveTime += dt;

  // 나오기
  while (s.queue.length && s.queue[0]!.at <= s.waveTime) spawn(s, s.queue.shift()!.kind);

  // 커피 (3.0.0): 도구마다 이번 틱에 받는 가장 센 커피 하나 (여러 대가 겹치지 않는다)
  const haste = new Map<number, number>();
  for (const c of s.towers) {
    const cl = TOWERS[c.kind].levels[c.level]!;
    if (!cl.haste) continue;
    const h = cl.haste * powerOf(s, c.kind);
    for (const t of s.towers) {
      if (t === c) continue;
      if ((t.col - c.col) ** 2 + (t.row - c.row) ** 2 > cl.range * cl.range) continue;
      if (h > (haste.get(t.id) ?? 0)) haste.set(t.id, h);
    }
  }

  // 쿠버네티스 (4.0.0): 도구마다 받는 가장 센 피해 배수 하나 (자기 자신은 빼고). 옵저버빌리티: 맵 전체가 받는 피해 배수와, 사라진 것도 보이는지
  const amp = new Map<number, number>();
  let vuln = 0;
  let reveal = false;
  for (const c of s.towers) {
    const cl = TOWERS[c.kind].levels[c.level]!;
    if (cl.vuln && cl.vuln > vuln) vuln = cl.vuln;
    if (cl.reveal) reveal = true;
    if (!cl.amp) continue;
    for (const t of s.towers) {
      if (t === c) continue;
      if ((t.col - c.col) ** 2 + (t.row - c.row) ** 2 > cl.range * cl.range) continue;
      if (cl.amp > (amp.get(t.id) ?? 0)) amp.set(t.id, cl.amp);
    }
  }

  // 타워
  for (const e of s.enemies) e.slow = 1;
  for (const t of s.towers) {
    const def = TOWERS[t.kind];
    // 공격하지 않는 도구 (커피 머신·버그 바운티)
    if (def.attack === 'buff' || def.attack === 'bank') continue;
    const lv = def.levels[t.level]!;
    const x = t.col + 0.5;
    const y = t.row + 0.5;
    /** npm update 배수: 피해와 화상에 곱한다. 쿠버네티스 · 옵저버빌리티도 여기에 곱한다 (4.0.0) */
    const pw = powerOf(s, t.kind) * (1 + (amp.get(t.id) ?? 0)) * (1 + vuln);
    /** 쿨다운이 도는 빠르기 (커피) */
    const tdt = dt * (1 + (haste.get(t.id) ?? 0));
    if (def.attack === 'aura') {
      // 둔화는 늘 걸고, 피해·화상·얼림은 쿨다운마다
      t.cd -= tdt;
      const hitNow = t.cd <= 0;
      if (hitNow) t.cd += lv.cooldown;
      let hitAny = false;
      for (const e of s.enemies) {
        if (e.hp <= 0 || e.dist < ENTER_DIST) continue;
        const [ex, ey] = pointOn(geo, e.dist);
        if ((ex - x) ** 2 + (ey - y) ** 2 > lv.range * lv.range) continue;
        if (lv.slow) e.slow = Math.min(e.slow, lv.slow);
        if (hitNow) {
          hitAny = true;
          /** 제로 트러스트: 보스에게는 줄어든다 (4.0.0) */
          const cut = lv.bossCut !== undefined && ENEMIES[e.kind].boss ? lv.bossCut : 1;
          damage(e, lv.damage * pw * cut, !!lv.pierce);
          if (lv.burn && lv.burn * pw * cut >= e.burnDps) {
            e.burnDps = lv.burn * pw * cut;
            e.burnLeft = BURN_TIME;
          }
          // 얼어 있지 않고, 얼림 면역도 끝났을 때만 언다 (얼림이 풀리면 STUN_RULES.immune 초 동안 다시 얼지 않는다)
          if (lv.stun && e.stunLeft <= 0 && e.stunImmune <= 0) {
            e.stunLeft = ENEMIES[e.kind].boss ? lv.stun / 2 : lv.stun;
            e.stunImmune = e.stunLeft + STUN_RULES.immune;
          }
        }
      }
      if (hitNow && hitAny && lv.stun) s.events.push({ t: 'stun', x, y, r: lv.range });
      // 둘레에 아무도 없으면 얼림을 아껴 둔다 (들어오자마자 얼린다)
      if (hitNow && !hitAny && lv.stun) t.cd = 0;
      if (t.cd < 0) t.cd = 0;
      continue;
    }
    if (def.attack === 'shove') {
      // 쿨다운마다 둘레의 버그를 모두 밀친다. 둘레에 아무도 없으면 아껴 둔다 (들어오자마자 밀친다)
      t.cd -= tdt;
      if (t.cd > 1e-9) continue;
      let any = false;
      for (const e of s.enemies) {
        if (e.hp <= 0 || e.dist < ENTER_DIST) continue;
        const [ex, ey] = pointOn(geo, e.dist);
        if ((ex - x) ** 2 + (ey - y) ** 2 > lv.range * lv.range) continue;
        any = true;
        shoveOne(s, geo, e, ex, ey, x, y, lv.damage * pw);
      }
      if (!any) {
        t.cd = 0;
        continue;
      }
      t.cd += lv.cooldown;
      s.events.push({ t: 'shove', x, y, r: lv.range });
      continue;
    }
    t.cd -= tdt;
    if (t.cd > 1e-9) continue;
    const target = pickTarget(s, geo, x, y, lv.range, def.attack === 'knock' ? (lv.knock ?? 0) : 0, reveal);
    if (!target) {
      t.cd = 0;
      continue;
    }
    const [tx, ty] = pointOn(geo, target.dist);
    t.aim = Math.atan2(ty - y, tx - x);
    // 남은 몫을 이어 가서 평균 간격이 적힌 값과 같게
    t.cd += lv.cooldown;
    if (def.attack === 'beam') {
      damage(target, lv.damage * pw, !!lv.pierce);
      s.events.push({ t: 'beam', x1: x, y1: y, x2: tx, y2: ty, tower: t.kind });
      // 여럿을 맞히는 빔 (CI/CD 파이프라인, 4.0.0): 첫 대상 다음으로 앞선 버그들
      if (lv.targets && lv.targets > 1) {
        const more: Enemy[] = [];
        for (const e of s.enemies) {
          if (e === target || !targetable(e, reveal)) continue;
          const [ex, ey] = pointOn(geo, e.dist);
          if ((ex - x) ** 2 + (ey - y) ** 2 <= lv.range * lv.range) more.push(e);
        }
        more.sort((p, q) => q.dist - p.dist || p.id - q.id);
        for (const e of more.slice(0, lv.targets - 1)) {
          const [ex, ey] = pointOn(geo, e.dist);
          damage(e, lv.damage * pw, !!lv.pierce);
          s.events.push({ t: 'beam', x1: x, y1: y, x2: ex, y2: ey, tower: t.kind });
        }
      }
    } else if (def.attack === 'knock') {
      // 맞히고 길 뒤로 민다 (맵 입구보다 뒤로는 밀지 않고, 입구 바로 앞의 버그는 밀지 않는다). 밀린 버그는 KNOCK_RULES.immune 초 동안 다시 밀리지 않고,
      // 모두 합쳐 KNOCK_RULES.pushes 번, KNOCK_RULES.budget 칸까지만 밀린다 (어느 revert 가 밀었든 함께 센다)
      damage(target, lv.damage * pw, !!lv.pierce);
      s.events.push({ t: 'beam', x1: x, y1: y, x2: tx, y2: ty, tower: t.kind });
      if (target.hp > 0 && lv.knock && knockable(target, lv.knock)) {
        const back = Math.min(knockFull(target, lv.knock), knockRoom(target), target.dist - ENTER_DIST);
        target.knocked = (target.knocked ?? 0) + back;
        target.knocks = (target.knocks ?? 0) + 1;
        target.dist -= back;
        target.knockImmune = KNOCK_RULES.immune;
        const [kx, ky] = pointOn(geo, target.dist);
        s.events.push({ t: 'knock', x1: tx, y1: ty, x2: kx, y2: ky });
      }
    } else if (def.attack === 'line') {
      // 대상 쪽으로 사거리 끝까지: 그 줄 위의 모든 버그 (사라진 것은 빼고)
      const len = Math.hypot(tx - x, ty - y) || 1;
      const ux = (tx - x) / len;
      const uy = (ty - y) / len;
      for (const e of s.enemies) {
        if (!targetable(e, reveal)) continue;
        const [ex, ey] = pointOn(geo, e.dist);
        const along = (ex - x) * ux + (ey - y) * uy;
        if (along < 0 || along > lv.range) continue;
        const off = Math.abs((ex - x) * uy - (ey - y) * ux);
        if (off <= LINE_HALF_WIDTH) damage(e, lv.damage * pw, !!lv.pierce);
      }
      s.events.push({ t: 'beam', x1: x, y1: y, x2: x + ux * lv.range, y2: y + uy * lv.range, tower: t.kind });
    } else if (def.attack === 'chain') {
      // 맞히고, 아직 안 맞은 가장 가까운 버그로 튕긴다. 튕길 때마다 피해 ×0.8
      const hit = new Set<number>();
      let cur: Enemy = target;
      let from: [number, number] = [x, y];
      let dmg = lv.damage * pw;
      for (let j = 0; j <= (lv.chain ?? 0); j++) {
        const at = pointOn(geo, cur.dist);
        damage(cur, dmg, !!lv.pierce);
        hit.add(cur.id);
        s.events.push({ t: 'beam', x1: from[0], y1: from[1], x2: at[0], y2: at[1], tower: t.kind });
        let next: Enemy | undefined;
        let bestD = CHAIN_JUMP * CHAIN_JUMP;
        for (const e of s.enemies) {
          if (hit.has(e.id) || !targetable(e, reveal)) continue;
          const [ex, ey] = pointOn(geo, e.dist);
          const d = (ex - at[0]) ** 2 + (ey - at[1]) ** 2;
          if (d <= bestD) {
            bestD = d;
            next = e;
          }
        }
        if (!next) break;
        from = at;
        cur = next;
        dmg *= 0.8;
      }
    } else {
      s.shots.push({ id: s.nextId++, tower: t.kind, x, y, target: target.id, tx, ty, damage: lv.damage * pw, splash: lv.splash ?? 0, pierce: !!lv.pierce });
    }
  }

  // 탄
  const byId = new Map(s.enemies.map((e) => [e.id, e]));
  s.shots = s.shots.filter((sh) => {
    const tgt = byId.get(sh.target);
    if (tgt && tgt.hp > 0) [sh.tx, sh.ty] = pointOn(geo, tgt.dist);
    const dx = sh.tx - sh.x;
    const dy = sh.ty - sh.y;
    const d = Math.hypot(dx, dy);
    const move = SHOT_SPEED * dt;
    if (d > move) {
      sh.x += (dx / d) * move;
      sh.y += (dy / d) * move;
      return true;
    }
    // 닿음
    if (sh.splash > 0) {
      for (const e of s.enemies) {
        if (e.dist < ENTER_DIST) continue;
        const [ex, ey] = pointOn(geo, e.dist);
        if ((ex - sh.tx) ** 2 + (ey - sh.ty) ** 2 <= sh.splash * sh.splash) damage(e, sh.damage, sh.pierce);
      }
    } else if (tgt) {
      damage(tgt, sh.damage, sh.pierce);
    }
    s.events.push({ t: 'hit', x: sh.tx, y: sh.ty, splash: sh.splash, tower: sh.tower });
    return false;
  });

  // 버그: 화상, 회복, 낳기, 걷기, 쓰러짐, 새어 나감
  const born: [EnemyId, number][] = [];
  const bountyScale = bountyScaleAt(s.wave);
  s.enemies = s.enemies.filter((e) => {
    const def = ENEMIES[e.kind];
    e.age += dt;
    if (e.hp > 0 && e.burnLeft > 0) {
      e.hp -= e.burnDps * dt;
      e.burnLeft -= dt;
      if (e.burnLeft <= 0) e.burnDps = 0;
    }
    if (e.hp > 0 && def.regen) e.hp = Math.min(e.maxHp, e.hp + def.regen * (e.maxHp / def.hp) * dt);
    e.flash = Math.max(0, e.flash - dt);
    // 떼어 내기 (4.0.0): 체력이 정해진 비율 아래로 내려갈 때마다 한 조각씩, 한 칸 앞(prod 쪽)에. 한 번에 쓰러져도 남은 조각은 모두 나온다
    if (def.sheds && e.dist >= ENTER_DIST) {
      while ((e.shed ?? 0) < def.sheds.at.length && e.hp < e.maxHp * def.sheds.at[e.shed ?? 0]!) {
        e.shed = (e.shed ?? 0) + 1;
        born.push([def.sheds.kind, Math.max(e.dist, Math.min(e.dist + 1, pathLen - 1))]);
        const [x, y] = pointOn(geo, e.dist);
        s.events.push({ t: 'shed', x, y, kind: def.sheds.kind });
      }
    }
    if (e.hp <= 0 && def.revive && !e.revived && !e.fell) {
      // 다시 일어나기 (4.0.0): 한 번만. SP 와 잡은 수는 마지막으로 쓰러질 때 받는다. 화상·얼림은 털어 낸다
      e.revived = true;
      e.hp = Math.max(1, Math.round(e.maxHp * def.revive));
      e.burnDps = 0;
      e.burnLeft = 0;
      e.stunLeft = 0;
      const [x, y] = pointOn(geo, e.dist);
      s.events.push({ t: 'revive', x, y, id: e.id, kind: e.kind });
      return true;
    }
    if (e.hp <= 0) {
      const [x, y] = pointOn(geo, e.dist);
      const bounty = Math.max(1, Math.round(def.bounty * bountyScale * (def.boss ? ECONOMY.boss : 1)));
      s.money += bounty;
      s.kills++;
      if (e.fell) {
        // 낭떠러지로 떨어졌다: 쓰러진 것으로 친다
        s.events.push({ t: 'fall', x, y, dx: e.fell[0], dy: e.fell[1], id: e.id, kind: e.kind, bounty });
        if (!SHOVE_RULES.splitOnFall) return false;
      } else s.events.push({ t: 'kill', x, y, id: e.id, kind: e.kind, bounty });
      if (def.splits) for (let i = 0; i < def.splits.count; i++) born.push([def.splits.kind, Math.max(0, e.dist - i * 0.25)]);
      return false;
    }
    // 낳기: 걸어 다니며 정해진 간격마다 (맵에 들어온 뒤부터)
    if (def.spawns && e.dist >= ENTER_DIST && Math.floor((e.age - dt) / def.spawns.every) < Math.floor(e.age / def.spawns.every)) born.push([def.spawns.kind, Math.max(0, e.dist - 0.3)]);
    let speed = def.speed * e.slow;
    if (def.enrage && e.hp < e.maxHp / 2) speed *= def.enrage;
    if (e.stunImmune > 0) e.stunImmune = Math.max(0, e.stunImmune - dt);
    if (e.knockImmune > 0) e.knockImmune = Math.max(0, e.knockImmune - dt);
    if (e.stunLeft > 0) {
      e.stunLeft = Math.max(0, e.stunLeft - dt);
      speed = 0;
    }
    e.dist += speed * dt;
    if (e.dist >= pathLen) {
      loseLives(s, e, def.leak);
      s.events.push({ t: 'leak', kind: e.kind, amount: def.leak });
      return false;
    }
    // 고리 맵 (4.0.0): 한 바퀴를 돌 때마다 그 버그의 피해만큼. 버그는 사라지지 않고 계속 돈다
    if (geo.loop) {
      const laps = lapsAt(geo, e.dist);
      if (laps > (e.laps ?? 0)) {
        const amount = def.leak * (laps - (e.laps ?? 0));
        e.laps = laps;
        loseLives(s, e, amount);
        s.events.push({ t: 'leak', kind: e.kind, amount });
      }
    }
    return true;
  });
  for (const [kind, dist] of born) spawn(s, kind, dist);

  if (s.lives <= 0) {
    s.status = 'lost';
    s.queue = [];
    s.events.push({ t: 'lost' });
    return;
  }
  // 고리 맵 (4.0.0): 버그가 한도(ulimit -u)를 넘으면 OOM 으로 끝난다
  const oom = MAPS[s.map].oom;
  if (oom !== undefined && s.enemies.length > oom) {
    s.status = 'lost';
    s.oom = true;
    s.queue = [];
    s.events.push({ t: 'oom', count: s.enemies.length });
    s.events.push({ t: 'lost' });
    return;
  }
  if (s.queue.length === 0 && s.enemies.length === 0) {
    s.shots = [];
    const bonus = waveBonusAt(s.wave);
    // 버그 바운티 (3.0.0): 서 있는 바운티마다 ★ 에 따른 SP × npm update 배수
    let payout = 0;
    for (const t of s.towers) {
      const p = TOWERS[t.kind].levels[t.level]!.payout;
      if (p) payout += Math.round(p * powerOf(s, t.kind));
    }
    s.money += bonus + payout;
    s.status = 'build';
    s.events.push({ t: 'wave_clear', wave: s.wave, bonus, payout });
    if (s.wave === WIN_WAVE) s.events.push({ t: 'freeze_done', wave: s.wave });
    if (s.wave === DEPLOY_WAVE) s.events.push({ t: 'deploy_done', wave: s.wave });
  }
}
