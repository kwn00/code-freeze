/**
 * 통신 규격 (WebSocket, JSON 텍스트).
 *
 * 서버 권위: 클라이언트는 "의도"(이 칸에 하나 깔아 줘, 이 둘을 합쳐 줘, 웨이브 시작해 줘)만 보낸다.
 * 무엇이 나올지(뽑기·합치기의 결과)는 서버가 정한다. 돈·가용성·버그·피해·결과는 전부 서버가 sim.ts 로 계산하고, 화면은 서버가 보낸 상태를 그리기만 한다.
 * 클라이언트에서 온 값은 parseClientMsg 로 모양·범위를 확인한 것만 쓴다.
 */
import { SPEEDS, type Speed } from './constants';
import { sanitizeName } from './names';
import { COLS, ENEMIES, ENEMY_IDS, ROWS, TOWERS, TOWER_IDS, isDeckIndex, isDeckTowerId, isMapId, type EnemyId, type MapId, type TowerId } from './content';
import { isPhased, type GameEvent, type State, type Status } from './sim';

// ── 클라이언트 → 서버 ──

export type ClientMsg =
  /**
   * map: 새 판의 맵 (2.1.0. 없으면 DEFAULT_MAP). deck: 새 판의 package.json, 도구 번호(TOWER_IDS) DECK_SIZE 개 (3.0.0. 없으면 DEFAULT_DECK).
   * 이어 하기(resume)에서는 둘 다 쓰지 않는다: 이어 하는 판의 것 그대로
   */
  | { t: 'hello'; v: number; token: string; name: string; resume?: string; map?: MapId; deck?: number[] }
  /** npm install (3.0.0): 칸을 주면 그 칸, 없으면 서버가 고르는 다음 자리 (sim.ts nextSpot). 무엇이 나올지는 서버가 정한다 */
  | { t: 'install'; col?: number; row?: number }
  /** git merge (3.0.0): id 에 other 를 합친다 (결과는 id 의 칸). 무엇이 나올지는 서버가 정한다 */
  | { t: 'merge'; id: number; other: number }
  /** npm audit fix --force (4.0.0): id 의 ★ 을 걸고 뽑는다. 붙을지 · 무엇이 될지는 서버가 정한다 */
  | { t: 'audit'; id: number }
  /** git merge --octopus (4.0.0): id · a · b 셋으로 이 덱의 전설 도구를 만든다 (결과는 id 의 칸). 조건은 서버가 다시 확인한다 */
  | { t: 'octopus'; id: number; a: number; b: number }
  /** git mv (3.0.0): 웨이브 사이에만 */
  | { t: 'move'; id: number; col: number; row: number }
  /** npm update (3.0.0): package.json 의 한 종류 전체를 강화 */
  | { t: 'update'; kind: TowerId }
  /** npm uninstall (3.0.0) */
  | { t: 'uninstall'; id: number }
  | { t: 'wave' }
  | { t: 'speed'; s: Speed }
  | { t: 'pause'; on: boolean }
  /** map·deck: 새 판의 맵·package.json (없으면 하던 판과 같은 것) */
  | { t: 'restart'; map?: MapId; deck?: number[] }
  | { t: 'retire' }
  | { t: 'ping' };

const isInt = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
const TOKEN_RE = /^[A-Za-z0-9_.-]{20,200}$/;
/** 이어받기 키: 서버가 CSPRNG 로 만든 24바이트의 base64url (32자) */
export const RESUME_KEY_RE = /^[A-Za-z0-9_-]{32}$/;

/** 모양이 맞지 않으면 null (서버는 null 을 받으면 그 메시지를 버리고 셈한다) */
export function parseClientMsg(raw: string): ClientMsg | null {
  let o: unknown;
  try {
    o = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof o !== 'object' || o === null || Array.isArray(o)) return null;
  const m = o as Record<string, unknown>;
  switch (m.t) {
    case 'hello':
      if (!isInt(m.v, 0, 1e6) || typeof m.token !== 'string' || !TOKEN_RE.test(m.token)) return null;
      if (m.resume !== undefined && (typeof m.resume !== 'string' || !RESUME_KEY_RE.test(m.resume))) return null;
      if (m.map !== undefined && !isMapId(m.map)) return null;
      if (m.deck !== undefined && !isDeckIndex(m.deck)) return null;
      return {
        t: 'hello',
        v: m.v,
        token: m.token,
        name: sanitizeName(m.name),
        ...(m.resume ? { resume: m.resume } : {}),
        ...(m.map !== undefined ? { map: m.map } : {}),
        ...(m.deck !== undefined ? { deck: [...m.deck] } : {}),
      };
    case 'install':
      if (m.col === undefined && m.row === undefined) return { t: 'install' };
      return isInt(m.col, 0, COLS - 1) && isInt(m.row, 0, ROWS - 1) ? { t: 'install', col: m.col, row: m.row } : null;
    case 'merge':
      return isInt(m.id, 1, 2 ** 31) && isInt(m.other, 1, 2 ** 31) && m.id !== m.other ? { t: 'merge', id: m.id, other: m.other } : null;
    case 'move':
      return isInt(m.id, 1, 2 ** 31) && isInt(m.col, 0, COLS - 1) && isInt(m.row, 0, ROWS - 1) ? { t: 'move', id: m.id, col: m.col, row: m.row } : null;
    case 'update':
      return isDeckTowerId(m.kind) ? { t: 'update', kind: m.kind } : null;
    case 'uninstall':
      return isInt(m.id, 1, 2 ** 31) ? { t: 'uninstall', id: m.id } : null;
    case 'audit':
      return isInt(m.id, 1, 2 ** 31) ? { t: 'audit', id: m.id } : null;
    case 'octopus':
      return isInt(m.id, 1, 2 ** 31) && isInt(m.a, 1, 2 ** 31) && isInt(m.b, 1, 2 ** 31) && new Set([m.id, m.a, m.b]).size === 3
        ? { t: 'octopus', id: m.id, a: m.a, b: m.b }
        : null;
    case 'speed':
      return (SPEEDS as readonly unknown[]).includes(m.s) ? { t: 'speed', s: m.s as Speed } : null;
    case 'pause':
      return typeof m.on === 'boolean' ? { t: 'pause', on: m.on } : null;
    case 'restart':
      if (m.map !== undefined && !isMapId(m.map)) return null;
      if (m.deck !== undefined && !isDeckIndex(m.deck)) return null;
      return { t: 'restart', ...(m.map !== undefined ? { map: m.map } : {}), ...(m.deck !== undefined ? { deck: [...m.deck] } : {}) };
    case 'wave':
    case 'retire':
    case 'ping':
      return { t: m.t };
    default:
      return null;
  }
}

// ── 서버 → 클라이언트 ──

/**
 * 버그 한 마리: [id, 종류 번호, 간 거리×100, 남은 체력 %(1~100, 올림), 상태 비트(1 둔화, 2 화상, 4 번쩍, 8 사라짐, 16 얼음)].
 * 체력은 막대를 그리는 데만 쓰므로 비율만 보낸다 (전송량을 줄인다. 0.2.0)
 */
export type EnemyRow = [number, number, number, number, number];
/** 도구 하나: [id, 종류 번호, 칸 x, 칸 y, ★-1] (3.0.0: 쓴 값·되돌릴 값은 없어졌다) */
export type TowerRow = [number, number, number, number, number];
/**
 * package.json 과 뽑기·강화 상태 (3.0.0). 도구는 번호(TOWER_IDS)로.
 * bag 은 이번 바퀴에 아직 나오지 않은 도구들 (작은 번호부터. 지금까지 깐 것에서 누구나 셀 수 있는 것이라 감출 것이 없다. 다음에 무엇이 나올지는 서버에도 정해져 있지 않다)
 */
export interface Kit {
  deck: number[];
  /** npm update 단계 (deck 과 같은 자리) */
  ups: number[];
  bag: number[];
  /** 지금까지 npm install 한 횟수 (다음 값은 installCost(installs)) */
  installs: number;
  /** 지금까지 npm audit fix --force 한 횟수 (값은 auditCost(installs, ★-1, audits). 4.0.0) */
  audits: number;
}
/** 탄 하나: [쏜 타워 종류 번호, x×100, y×100] */
export type ShotRow = [number, number, number];

export interface Snapshot {
  t: 'state';
  /** 판의 맵. 지난 상태와 같으면 빠진다 (새 연결의 첫 상태와 맵이 바뀐 뒤의 첫 상태에는 들어 있다. 같은 맵으로 다시 시작하면 빠진다. 2.1.0) */
  map?: MapId;
  money: number;
  lives: number;
  wave: number;
  status: Status;
  speed: Speed;
  paused: boolean;
  kills: number;
  enemies: EnemyRow[];
  /** 타워 목록. 지난 상태와 같으면 빠진다 (화면은 마지막으로 받은 것을 그대로 쓴다. 전송량을 줄인다) */
  towers?: TowerRow[];
  /** package.json 과 뽑기·강화 상태. 지난 상태와 같으면 빠진다 (3.0.0) */
  kit?: Kit;
  shots: ShotRow[];
  /** 지난 상태 뒤에 일어난 일 (효과·소리용) */
  events: GameEvent[];
}

/**
 * 장애 보고서 (4.2.0): 졌을 때 무엇이 얼마나 뚫었는지. 결과 메시지에만 싣고 기록(DB)에는 남기지 않는다.
 * 버그 종류는 번호(ENEMY_IDS), 체력은 % (1~100)
 */
export interface LossReport {
  /** 마지막 스프린트를 시작할 때의 가용성 */
  from: number;
  /**
   * 마지막 스프린트에서 많이 깎은 것부터 둘까지: [종류, 깎은 가용성, 횟수(고리 맵은 바퀴 수), 마지막 것이 남긴 체력 %].
   * 보스가 깎았으면 순서와 상관없이 하나는 든다 (남은 가용성만큼만 깎인 것으로 세므로, 판을 끝낸 보스가 뒤로 밀리기 쉽다)
   */
  leaks: [number, number, number, number][];
  /** 앞 스프린트들에서 가장 많이 깎은 것: [종류, 깎은 가용성] */
  before?: [number, number];
  /** 졌을 때 맵에 남아 있던 보스 (고리 맵에서는 위에 적힌 보스도 맵에 그대로 있다): [종류, 가장 많이 남은 체력 %, 마릿수] */
  boss?: [number, number, number];
  /** OOM 으로 졌을 때 맵에 많이 쌓인 것부터 둘까지: [종류, 마릿수] */
  crowd?: [number, number][];
}

export interface RunResult {
  /** 이 판의 맵 (순위는 이 맵의 순위표 기준. 2.1.0) */
  map: MapId;
  /** 프리즈 성공 (WIN_WAVE 스프린트를 막았다) */
  won: boolean;
  /** 어떻게 끝났나: prod 가 내려갔다 / 스스로 퇴근했다 / 고리 맵에서 버그가 한도를 넘었다 (4.0.0) */
  reason: 'lost' | 'retired' | 'oom';
  /** 막은 스프린트 수 */
  cleared: number;
  lives: number;
  kills: number;
  /** 모든 판 순위표에 올랐으면 몇 등인지 (없으면 null) */
  rank: number | null;
  /** 내 최고 기록이 되었으면 사람별 순위표에서 몇 등인지 (최고 기록이 아니거나 순위 밖이면 null. 2.0.0) */
  best?: number | null;
  /** 이 판 전까지 이 맵에서 내 최고 스프린트 (같은 닉네임. 없거나 아직 불러오지 못했으면 빠진다. 4.2.0) */
  prev?: number;
  /** 졌을 때만 (4.2.0) */
  loss?: LossReport;
}

/** 판이 끝날 때 서 있던 타워 하나: [종류 번호(TOWER_IDS), 단계(0부터)] */
export type BoardTower = [number, number];

export interface BoardEntry {
  name: string;
  cleared: number;
  lives: number;
  kills: number;
  won: boolean;
  endedAt: number;
  /** 판이 끝날 때 서 있던 타워들 (종류 순, 단계 높은 것부터). 이 값을 남기기 전의 기록에는 없다 */
  towers?: BoardTower[];
  /** 기록을 세운 게임 버전 (x.y.z) */
  version?: string;
  /** 클리어 시간: 막은 스프린트까지 걸린 게임 안 시간 (초, 정수). 1.2.1 전의 기록에는 없다 */
  time?: number;
  /** 그 판의 package.json: 도구 번호(TOWER_IDS) DECK_SIZE 개. 3.0.0 전의 기록에는 없다 */
  deck?: number[];
}

/** 순위표 한 줄 (응답) */
export interface LeaderboardEntry extends BoardEntry {
  rank: number;
}

/** GET /api/mine 의 응답 (4.3.0): 이 닉네임이 지금 시즌에 맵마다 막은 가장 높은 스프린트 */
export interface MineResponse {
  season: number;
  name: string;
  best: Partial<Record<MapId, number>>;
  /** 저장된 기록을 아직 다 불러오지 못했다 (곧 다시 물어본다) */
  loading: boolean;
  /** 서버의 버전: 저장해 둔 옛 화면(서비스 워커)으로 들어왔는지 타이틀에서 알아본다 */
  version: string;
}

/** GET /api/leaderboard 의 응답 */
export interface LeaderboardResponse {
  /** 보고 있는 시즌 */
  season: number;
  /** 보고 있는 맵 (순위표는 시즌·맵마다 따로다. 2.1.0) */
  map: MapId;
  /** 보기: 'best' = 사람(닉네임)마다 가장 좋은 기록 하나, 'all' = 모든 판 (2.0.0) */
  view: 'best' | 'all';
  /** 지금 시즌 (새 기록이 쌓이는 곳). 지난 시즌은 읽기만 한다 */
  current: number;
  /** 기록이 있는 시즌들 (오름차순, 지금 시즌은 늘 들어 있다) */
  seasons: number[];
  /** false 면 기록이 서버 메모리에만 있어서 서버가 다시 시작되면 사라진다 */
  persistent: boolean;
  /** true 면 저장된 기록을 아직 불러오지 못했다 (DB 가 깨어나는 중). 지금 목록은 일부일 수 있다 */
  loading: boolean;
  entries: LeaderboardEntry[];
}

/** 막은 스프린트 수의 상한 (야근은 끝이 없지만, 말이 안 되는 값은 버린다. 서버·화면이 함께 쓴다) */
export const MAX_CLEARED = 9999;

/** 순위표에 보여 주는 개수 */
export const LEADERBOARD_SIZE = 50;

/** 서버가 만든 타워 목록 모양인지 (저장·응답·화면에서 함께 쓴다) */
export function isBoardTowers(v: unknown): v is BoardTower[] {
  return (
    Array.isArray(v) &&
    v.length <= COLS * ROWS &&
    v.every(
      (t) =>
        Array.isArray(t) &&
        t.length === 2 &&
        Number.isInteger(t[0]) &&
        TOWER_IDS[t[0] as number] !== undefined &&
        Number.isInteger(t[1]) &&
        t[1] >= 0 &&
        t[1] < TOWERS[TOWER_IDS[t[0] as number]!].levels.length,
    )
  );
}

/** 판의 타워들 → 순위표에 남길 모양 (종류 순, 단계 높은 것부터) */
export function boardTowersOf(s: State): BoardTower[] {
  return s.towers
    .map((t): BoardTower => [TOWER_IDS.indexOf(t.kind), t.level])
    .sort((a, b) => a[0] - b[0] || b[1] - a[1]);
}

export type ServerMsg =
  | { t: 'welcome'; version: string; name: string; resumed: boolean; resume: string }
  | Snapshot
  | { t: 'result'; result: RunResult }
  | { t: 'error'; code: 'version_mismatch' | 'bad_token' | 'resume_failed' | 'replaced' | 'idle' | 'rate_limited' | 'server_full' | 'bad_message'; message: string }
  | { t: 'pong' };

/** 진 판의 장애 보고서 (지지 않았으면 undefined). 4.2.0 */
export function lossReportOf(s: State): LossReport | undefined {
  if (s.status !== 'lost' || !s.loss) return undefined;
  const pct = (v: number): number => Math.max(1, Math.min(100, Math.ceil(v * 100 - 1e-9)));
  const no = (k: EnemyId): number => ENEMY_IDS.indexOf(k);
  const isBoss = (l: readonly number[]): boolean => !!ENEMIES[ENEMY_IDS[l[0]!]!].boss;
  const kinds = Object.keys(s.loss.wave) as EnemyId[];
  const all = kinds
    .map((k): [number, number, number, number] => [no(k), s.loss!.wave[k]!.amount, s.loss!.wave[k]!.count, pct(s.loss!.wave[k]!.hp)])
    .sort((a, b) => b[1] - a[1] || Number(isBoss(b)) - Number(isBoss(a)) || a[0] - b[0]);
  const leaks = all.slice(0, 2);
  const late = all.slice(2).find(isBoss);
  if (late && !leaks.some(isBoss)) leaks[1] = late;
  const before = (Object.entries(s.loss.before) as [EnemyId, number][]).map(([k, v]): [number, number] => [no(k), v]).sort((a, b) => b[1] - a[1] || a[0] - b[0])[0];
  const alive = new Map<EnemyId, { n: number; hp: number }>();
  for (const e of s.enemies) {
    const a = alive.get(e.kind) ?? { n: 0, hp: 0 };
    alive.set(e.kind, { n: a.n + 1, hp: Math.max(a.hp, e.hp / e.maxHp) });
  }
  const boss = [...alive].filter(([k]) => ENEMIES[k].boss).sort((a, b) => b[1].hp - a[1].hp)[0];
  const crowd = [...alive].map(([k, a]): [number, number] => [no(k), a.n]).sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, 2);
  return {
    from: s.loss.from,
    leaks,
    ...(before ? { before } : {}),
    ...(boss ? { boss: [no(boss[0]), pct(boss[1].hp), boss[1].n] } : {}),
    ...(s.oom ? { crowd } : {}),
  };
}

/** 효과용 좌표는 소수 둘째 자리까지만 보낸다 (그리기에는 충분하고, 전송량이 크게 준다) */
function roundEvent(e: GameEvent): GameEvent {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(e)) out[k] = typeof v === 'number' && !Number.isInteger(v) ? Math.round(v * 100) / 100 : v;
  return out as GameEvent;
}

export function towerRowsOf(s: State): TowerRow[] {
  return s.towers.map((t) => [t.id, TOWER_IDS.indexOf(t.kind), t.col, t.row, t.level]);
}

/** 도구 목록 → 번호 (TOWER_IDS) */
export function deckIndexOf(deck: readonly TowerId[]): number[] {
  return deck.map((k) => TOWER_IDS.indexOf(k));
}

/** 번호 → 도구 목록 (isDeckIndex 로 확인한 값만 넣는다) */
export function deckOfIndex(ix: readonly number[]): TowerId[] {
  return ix.map((i) => TOWER_IDS[i]!);
}

export function kitOf(s: State): Kit {
  return { deck: deckIndexOf(s.deck), ups: [...s.ups], bag: deckIndexOf(s.bag).sort((a, b) => a - b), installs: s.installs, audits: s.audits };
}

export function snapshotOf(s: State, speed: Speed, paused: boolean, events: GameEvent[]): Snapshot {
  return {
    t: 'state',
    map: s.map,
    money: s.money,
    lives: s.lives,
    wave: s.wave,
    status: s.status,
    speed,
    paused,
    kills: s.kills,
    enemies: s.enemies.map((e) => [
      e.id,
      ENEMY_IDS.indexOf(e.kind),
      Math.round(e.dist * 100),
      Math.max(1, Math.min(100, Math.ceil((e.hp / e.maxHp) * 100))),
      (e.slow < 1 ? 1 : 0) | (e.burnLeft > 0 ? 2 : 0) | (e.flash > 0 ? 4 : 0) | (isPhased(e) ? 8 : 0) | (e.stunLeft > 0 ? 16 : 0),
    ]),
    towers: towerRowsOf(s),
    kit: kitOf(s),
    shots: s.shots.map((sh) => [TOWER_IDS.indexOf(sh.tower), Math.round(sh.x * 100), Math.round(sh.y * 100)]),
    events: events.map(roundEvent),
  };
}

/** 번호 → 종류 (서버에서 온 값을 확인할 때) */
export function enemyKindAt(i: number): EnemyId | undefined {
  return ENEMY_IDS[i];
}
export function towerKindAt(i: number): TowerId | undefined {
  return TOWER_IDS[i];
}
