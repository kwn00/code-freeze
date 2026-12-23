/**
 * 리더보드. 기록은 판이 끝날 때 서버(game.ts)가 직접 남긴다. 클라이언트가 점수를 보내는 통로는 없다 (`/api/leaderboard` 는 읽기 전용).
 *
 * - 순위: 막은 스프린트 수 → 남은 가용성 → 클리어 시간 → 잡은 버그 수 → 먼저 세운 기록 (compareRuns).
 * - 보기 두 가지 (2.0.0): 'best' = 사람(닉네임)마다 가장 좋은 기록 하나 (기본), 'all' = 모든 판.
 *   닉네임은 계정이 아니라서 같은 이름이면 같은 사람으로 본다.
 * - 지금 시즌의 상위 기록은 메모리에 들고 답한다. DB 가 느리거나 죽어도 게임과 조회는 멈추지 않는다.
 *   저장은 뒤에서 하고, 실패하면 다시 시도한다.
 * - 순위표는 시즌·맵마다 따로다 (2.1.0). 2.1.0 전의 기록은 맵이 없고, 모두 main 맵(DEFAULT_MAP)에서 한 판이다.
 * - 기록은 지우지 않는다 (CLAUDE.md). 시즌(LEADERBOARD_SEASON = 메이저 버전)이 바뀌면 기본 순위표에서만 빠진다.
 */
import { randomUUID } from 'node:crypto';
import { APP_VERSION, DEFAULT_MAP, LEADERBOARD_SIZE, MAP_IDS, MAX_CLEARED, MAX_SPEED, OLD_WIN_WAVE, WIN_WAVE, isBoardTowers, isCleanName, isDeckIndex, isMapId, type BoardEntry, type LeaderboardEntry, type MapId } from '@code-freeze/shared';
import type { RunReport } from './game';

export interface RunRecord extends BoardEntry {
  id: string;
  season: number;
  version: string;
  /** 판의 맵 (저장소에 맵이 없는 2.1.0 전의 기록은 DEFAULT_MAP 으로 읽는다) */
  map: MapId;
}

export type BoardView = 'best' | 'all';

/**
 * 순위표 저장소 상태 (`/healthz`). DB 에 따로 묻지 않고 마지막 불러오기 · 저장 결과로만 정한다.
 * - memory: 기록이 서버 메모리에만 있다 (DATABASE_URL 이 없거나 저장소를 열지 못함). 재시작하면 사라진다
 * - connecting: DB 에서 처음 불러오는 중
 * - ok: 불러오기와 마지막 저장이 됐다
 * - retrying: 불러오기나 저장이 실패해 15초마다 다시 시도하는 중 (그동안 기록은 메모리에 쌓인다)
 */
export type StoreState = 'memory' | 'connecting' | 'ok' | 'retrying';
export const BOARD_VIEWS: readonly BoardView[] = ['best', 'all'];

export interface LeaderboardStore {
  readonly persistent: boolean;
  /** 그 시즌·맵의 상위 limit 개 (순위대로). view 'best' 면 닉네임마다 가장 좋은 기록 하나씩. map 이 없으면 DEFAULT_MAP */
  top(season: number, limit: number, view?: BoardView, map?: MapId): Promise<RunRecord[]>;
  /** 기록이 있는 시즌들 */
  seasons(): Promise<number[]>;
  save(r: RunRecord): Promise<void>;
  close(): Promise<void>;
}

/** 순위표에 보여 주는 개수 */
export const BOARD_SIZE = LEADERBOARD_SIZE;
/** 서버가 뜰 때 읽어 두는 사람별 최고 기록 수 */
const BEST_LOAD = 1000;
/** 저장을 다시 시도하는 간격 */
const RETRY_MS = 15_000;
/** 저장하지 못하고 쌓아 둘 수 있는 기록 수 (넘치면 오래된 것부터 버린다: 메모리를 지킨다) */
const MAX_PENDING = 500;

/**
 * 순위: 막은 스프린트 → 남은 가용성 → 클리어 시간(짧을수록 위, 시간이 없는 예전 기록은 뒤) → 잡은 버그 → 먼저 세운 기록
 * (store-postgres.ts 의 ORDER 와 같아야 한다)
 */
export function compareRuns(a: BoardEntry, b: BoardEntry): number {
  const ta = a.time ?? Infinity;
  const tb = b.time ?? Infinity;
  return b.cleared - a.cleared || b.lives - a.lives || (ta === tb ? 0 : ta < tb ? -1 : 1) || b.kills - a.kills || a.endedAt - b.endedAt;
}

/** 서버가 만든 기록인지 한 번 더 확인 (저장소에서 읽은 값에도 쓴다) */
export function isValidEntry(e: BoardEntry): boolean {
  return (
    isCleanName(e.name) &&
    Number.isInteger(e.cleared) &&
    e.cleared >= 1 &&
    e.cleared <= MAX_CLEARED &&
    Number.isInteger(e.lives) &&
    e.lives >= 0 &&
    Number.isInteger(e.kills) &&
    e.kills >= 0 &&
    // 프리즈 성공: 지금은 30 스프린트, 0.1.x 는 10 스프린트였다 (예전 기록도 읽을 수 있게)
    (e.won ? e.cleared >= OLD_WIN_WAVE : e.cleared < WIN_WAVE) &&
    Number.isFinite(e.endedAt) &&
    (e.towers === undefined || isBoardTowers(e.towers)) &&
    // package.json (3.0.0): 3.0.0 전의 기록에는 없다
    (e.deck === undefined || isDeckIndex(e.deck)) &&
    (e.time === undefined || (Number.isInteger(e.time) && e.time >= 0 && e.time <= 10 * 24 * 3600))
  );
}

export class MemoryStore implements LeaderboardStore {
  readonly persistent = false;
  private rows: RunRecord[] = [];
  async top(season: number, limit: number, view: BoardView = 'all', map: MapId = DEFAULT_MAP): Promise<RunRecord[]> {
    const rows = this.rows.filter((r) => r.season === season && r.map === map).sort(compareRuns);
    return (view === 'best' ? bestPerName(rows) : rows).slice(0, limit);
  }
  async save(r: RunRecord): Promise<void> {
    if (!this.rows.some((x) => x.id === r.id)) this.rows.push(r);
  }
  async seasons(): Promise<number[]> {
    return [...new Set(this.rows.map((r) => r.season))].sort((a, b) => a - b);
  }
  async close(): Promise<void> {}
}

/** 순위대로 정렬된 기록에서 닉네임마다 첫 번째(가장 좋은) 것만 남긴다 */
export function bestPerName(sorted: readonly RunRecord[]): RunRecord[] {
  const seen = new Set<string>();
  return sorted.filter((r) => !seen.has(r.name) && seen.add(r.name));
}

/** 판 하나를 남긴 결과: 모든 판 순위와, 내 최고 기록이 되었다면 사람별 순위 */
export interface RecordedRank {
  rank: number | null;
  best: number | null;
}

/** 지금 시즌의 맵 하나의 순위표 (메모리) */
interface Board {
  /** 모든 판 상위 BOARD_SIZE 개 */
  entries: RunRecord[];
  /** 닉네임별 최고 기록 (모든 닉네임. 사람 수만큼이라 작다) */
  bests: Map<string, RunRecord>;
}

export class Leaderboard {
  /** 지금 시즌의 맵별 순위표 */
  private readonly boards = new Map<MapId, Board>(MAP_IDS.map((m) => [m, { entries: [], bests: new Map() }]));
  private pending: RunRecord[] = [];
  private retry: NodeJS.Timeout | null = null;
  ready = false;
  /** 처음 불러오기가 한 번이라도 실패했다 (성공하면 ready 가 된다) */
  private loadFailed = false;
  /** 마지막 저장이 실패했고, 아직 남은 기록을 다 쓰지 못했다 */
  private saveFailing = false;

  constructor(
    private readonly store: LeaderboardStore,
    readonly season: number,
  ) {}

  get persistent(): boolean {
    return this.store.persistent;
  }

  /** 저장소 상태 (`/healthz`). DB 에 묻지 않는다 */
  get storeState(): StoreState {
    if (!this.store.persistent) return 'memory';
    if (this.saveFailing || (!this.ready && this.loadFailed)) return 'retrying';
    return this.ready ? 'ok' : 'connecting';
  }

  /** 아직 저장소에 쓰지 못한 기록 수 */
  get unsaved(): number {
    return this.pending.length;
  }

  private board(map: MapId): Board {
    return this.boards.get(map)!;
  }

  /** 저장소에서 지금 시즌의 맵별 상위 기록을 읽는다. 실패하면 잠시 뒤 다시 (그동안 새 기록은 메모리에 쌓인다) */
  async init(): Promise<void> {
    try {
      for (const map of MAP_IDS) {
        const b = this.board(map);
        const rows = (await this.store.top(this.season, BOARD_SIZE, 'all', map)).filter(isValidEntry);
        const ids = new Set(b.entries.map((e) => e.id));
        b.entries = [...b.entries, ...rows.filter((r) => !ids.has(r.id))].sort(compareRuns).slice(0, BOARD_SIZE);
        // 사람별 최고 기록은 순위표에 보이는 것보다 넓게 읽는다 (모든 판 상위 50 밖에 있는 사람도 사람별 순위에는 들 수 있다)
        for (const r of (await this.store.top(this.season, BEST_LOAD, 'best', map)).filter(isValidEntry)) this.keepBest(b, r);
      }
      this.ready = true;
    } catch (err) {
      this.loadFailed = true;
      console.error('[leaderboard] 불러오기 실패, 다시 시도합니다', err instanceof Error ? err.message : err);
      setTimeout(() => void this.init(), RETRY_MS).unref();
    }
  }

  private keepBest(b: Board, r: RunRecord): boolean {
    const cur = b.bests.get(r.name);
    if (cur && (cur.id === r.id || compareRuns(cur, r) <= 0)) return false;
    b.bests.set(r.name, r);
    return true;
  }

  /** 판을 남기고, 이 판을 더하기 전의 내 최고 스프린트(prev)를 함께 돌려준다 (4.2.0). 남기지 않은 판이면 null */
  recordWithPrev(r: RunReport, now = Date.now()): (RecordedRank & { prev: number | null }) | null {
    const prev = this.topCleared(r.name, r.map);
    const got = this.record(r, now);
    return got && { ...got, prev };
  }

  /** 이 맵에서 이 닉네임의 지금까지 최고 스프린트 (4.2.0. 없거나 아직 불러오지 못했으면 null). DB 에 묻지 않는다 */
  topCleared(name: string, map: MapId): number | null {
    return this.ready ? (this.board(map).bests.get(name)?.cleared ?? null) : null;
  }

  /** 이 닉네임이 맵마다 막은 가장 높은 스프린트 (4.3.0. 기록이 없는 맵은 빠진다) */
  bestsOf(name: string): Partial<Record<MapId, number>> {
    const out: Partial<Record<MapId, number>> = {};
    for (const map of MAP_IDS) {
      const n = this.topCleared(name, map);
      if (n !== null) out[map] = n;
    }
    return out;
  }

  private bestList(b: Board): RunRecord[] {
    return [...b.bests.values()].sort(compareRuns).slice(0, BOARD_SIZE);
  }

  /** 지금 시즌·맵의 순위표 응답 줄들 (순위를 붙여서). 저장소 id·시즌·맵은 내보내지 않는다 */
  top(view: BoardView = 'best', map: MapId = DEFAULT_MAP): LeaderboardEntry[] {
    const b = this.board(map);
    return toEntries(view === 'best' ? this.bestList(b) : b.entries);
  }

  private seasonCache: { at: number; list: number[] } | null = null;
  private seasonLoad: Promise<number[] | null> | null = null;
  private seasonFailAt = 0;
  /**
   * 기록이 있는 시즌들 (지금 시즌은 늘 들어 있다). 1분 동안 들고 있고, 한 번에 하나만 읽는다.
   * 저장소가 실패하면 30초 동안 다시 묻지 않고, 아는 것이 없으면 null (화면은 지금 시즌만 보여 준다)
   */
  async seasons(now = Date.now()): Promise<number[] | null> {
    const withCurrent = (list: number[]): number[] => [...new Set([...list, this.season])].filter((n) => Number.isInteger(n) && n >= 0 && n <= this.season).sort((a, b) => a - b);
    if (this.seasonCache && now - this.seasonCache.at < 60_000) return this.seasonCache.list;
    if (now - this.seasonFailAt < 30_000) return this.seasonCache?.list ?? null;
    this.seasonLoad ??= this.store
      .seasons()
      .then((list) => {
        this.seasonCache = { at: Date.now(), list: withCurrent(list) };
        return this.seasonCache.list;
      })
      .catch((err) => {
        console.error('[leaderboard] 시즌 목록을 읽지 못했습니다', err instanceof Error ? err.message : err);
        this.seasonFailAt = Date.now();
        return this.seasonCache?.list ?? null;
      })
      .finally(() => (this.seasonLoad = null));
    return this.seasonLoad;
  }

  private past = new Map<string, { at: number; entries: LeaderboardEntry[] } | Promise<LeaderboardEntry[]>>();
  /** 지난 시즌의 순위표: 저장소에서 한 번 읽어 10분 동안 들고 있는다 (같은 것을 동시에 물어도 한 번만 읽는다) */
  async pastTop(season: number, view: BoardView = 'best', map: MapId = DEFAULT_MAP, now = Date.now()): Promise<LeaderboardEntry[]> {
    const key = `${season}:${map}:${view}`;
    const hit = this.past.get(key);
    if (hit && !(hit instanceof Promise) && now - hit.at < 10 * 60_000) return hit.entries;
    if (hit instanceof Promise) return hit;
    const load = this.store
      .top(season, BOARD_SIZE, view, map)
      .then((rows) => {
        const valid = rows.filter(isValidEntry).sort(compareRuns);
        const entries = toEntries(view === 'best' ? bestPerName(valid) : valid);
        this.past.set(key, { at: Date.now(), entries });
        return entries;
      })
      .catch((err) => {
        this.past.delete(key);
        throw err;
      });
    this.past.set(key, load);
    return load;
  }

  /**
   * 판 하나를 남긴다. 스프린트를 하나도 막지 못한 판, 서버 시간으로 말이 안 되는 판(빨리 감기 상한 MAX_SPEED 를 넘는 판)은 남기지 않는다.
   * 모든 판 순위표에 들면 몇 등인지, 내 최고 기록이 되었다면 사람별 순위표에서 몇 등인지 돌려준다 (그 판의 맵 순위표에서).
   */
  record(r: RunReport, now = Date.now()): RecordedRank | null {
    if (r.cleared < 1 || !isMapId(r.map)) return null;
    if (r.simSeconds > r.wallSeconds * MAX_SPEED + 5) {
      console.warn('[leaderboard] 서버 시간보다 빠른 판을 버렸습니다', r.simSeconds, r.wallSeconds);
      return null;
    }
    const rec: RunRecord = {
      id: randomUUID(),
      season: this.season,
      version: APP_VERSION,
      map: r.map,
      name: r.name,
      cleared: r.cleared,
      lives: r.lives,
      kills: r.kills,
      won: r.won,
      endedAt: now,
      towers: r.towers,
      time: r.time,
      deck: r.deck,
    };
    if (!isValidEntry(rec)) return null;
    this.pending.push(rec);
    if (this.pending.length > MAX_PENDING) this.pending.splice(0, this.pending.length - MAX_PENDING);
    void this.flush();
    const b = this.board(rec.map);
    b.entries.push(rec);
    b.entries.sort(compareRuns);
    const rank = b.entries.indexOf(rec);
    b.entries = b.entries.slice(0, BOARD_SIZE);
    let best: number | null = null;
    if (this.keepBest(b, rec)) {
      const i = this.bestList(b).indexOf(rec);
      best = i >= 0 ? i + 1 : null;
    }
    return { rank: rank >= 0 && rank < BOARD_SIZE ? rank + 1 : null, best };
  }

  private running: Promise<void> | null = null;
  /** 저장 중이면 그 저장이 끝나기를 기다린다 (같은 저장을 두 번 돌리지 않는다) */
  flush(): Promise<void> {
    this.running ??= this.doFlush().finally(() => (this.running = null));
    return this.running;
  }
  private async doFlush(): Promise<void> {
    try {
      while (this.pending.length) {
        await this.store.save(this.pending[0]!);
        this.pending.shift();
      }
      this.saveFailing = false;
    } catch (err) {
      this.saveFailing = true;
      console.error('[leaderboard] 저장 실패, 다시 시도합니다', err instanceof Error ? err.message : err);
      if (!this.retry) {
        this.retry = setTimeout(() => {
          this.retry = null;
          void this.flush();
        }, RETRY_MS);
        this.retry.unref();
      }
    }
  }

  /** 종료할 때: 남은 기록을 마저 쓰고 저장소를 닫는다 */
  async close(): Promise<void> {
    if (this.retry) clearTimeout(this.retry);
    // 돌고 있는 저장을 기다린 뒤, 남은 것을 몇 번 더 시도한다 (index.ts 가 전체 시간에 상한을 둔다)
    for (let i = 0; i < 3 && (this.running || this.pending.length); i++) await this.flush();
    if (this.retry) clearTimeout(this.retry);
    await this.store.close();
  }
}

function toEntries(rows: readonly RunRecord[]): LeaderboardEntry[] {
  return rows.map(({ name, cleared, lives, kills, won, endedAt, towers, version, time, deck }, i) => ({
      rank: i + 1,
      name,
      cleared,
      lives,
      kills,
      won,
      endedAt,
      ...(towers ? { towers } : {}),
      ...(version ? { version } : {}),
      ...(time !== undefined ? { time } : {}),
      ...(deck ? { deck } : {}),
    }));
}
