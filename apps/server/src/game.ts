/**
 * 한 사람의 판 (서버 권위).
 *
 * - 규칙은 @code-freeze/shared 의 sim.ts 가 정한다. 여기서는 그것을 돌리고, 클라이언트의 "의도"를 sim 명령으로 바꾸고,
 *   상태를 보내고, 끝나면 결과를 리더보드에 남긴다.
 * - 시간은 서버의 틱(GameManager)으로만 흐른다. 클라이언트가 시간을 앞당기거나(빨리 감기 상한 ×5, MAX_SPEED) 돈·체력을 바꾸는 통로는 없다.
 * - 연결이 끊기면 판을 멈추고 RESUME_WINDOW_MS 동안 지켜 둔다. 이어받기 키(서버가 만든 비밀 값)로만 다시 붙을 수 있다.
 * - 화면(WebSocket)에 직접 기대지 않는다: 보내는 함수만 받는다 (단위 테스트에서 그대로 돌린다).
 */
import { randomBytes, randomInt } from 'node:crypto';
import {
  IDLE_LIMIT_MS,
  RESUME_WINDOW_MS,
  SNAPSHOT_HZ,
  TICK_HZ,
  WIN_WAVE,
  boardTowersOf,
  clearedOf,
  lossReportOf,
  recordedKills,
  recordedTime,
  isOver,
  retire,
  deckIndexOf,
  deckOfIndex,
  install,
  merge,
  audit,
  octopus,
  move,
  newGame,
  uninstall,
  update,
  snapshotOf,
  startWave,
  step,
  type BoardTower,
  type ClientMsg,
  type GameEvent,
  type MapId,
  type Rng,
  type RunResult,
  type ServerMsg,
  type Speed,
  type State,
  type TowerId,
} from '@code-freeze/shared';

/**
 * 실제 판의 무작위 (3.0.0): 운영체제 CSPRNG. 시드가 없어서 보이는 결과(뽑기·합치기)로 앞으로 나올 것을 맞혀 낼 수 없다.
 * 클라이언트는 무엇이 나올지 고르거나 미리 볼 수 없다 (뽑기·합치기 메시지에는 결과를 정하는 값이 없다)
 */
export const secureRng: Rng = (n) => randomInt(n);

/** 판이 끝날 때 리더보드에 남길 것 */
export interface RunReport {
  name: string;
  /** 판의 맵 (서버가 돌린 판의 맵. 클라이언트가 따로 보내지 않는다) */
  map: MapId;
  won: boolean;
  cleared: number;
  lives: number;
  kills: number;
  towers: BoardTower[];
  /** 그 판의 package.json (도구 번호. 3.0.0) */
  deck: number[];
  /** 클리어 시간 (게임 안 초, 정수) */
  time: number;
  /** 이 판에서 웨이브가 실제로 돈 서버 시간 (초). 빨리 감기 상한을 넘지 않았는지 보는 근거 */
  simSeconds: number;
  wallSeconds: number;
}

export type Send = (msg: ServerMsg) => void;
/** 결과를 남기고 순위와, 이 판 전까지의 내 최고 스프린트(prev)를 알려 준다 (순위표에 못 오르면 null) */
export type Recorder = (r: RunReport) => Promise<{ rank: number | null; best: number | null; prev?: number | null } | null>;

const TICKS_PER_SNAPSHOT = Math.round(TICK_HZ / SNAPSHOT_HZ);

export class Game {
  state: State;
  speed: Speed = 1;
  paused = false;
  /** 연결이 끊겨 멈춘 것 (사용자가 멈춘 것과 따로 센다) */
  away = false;
  readonly resumeKey = randomBytes(24).toString('base64url');
  private send: Send | null;
  private pending: GameEvent[] = [];
  private dirty = true;
  private tickCount = 0;
  private startedAt: number;
  lastActive: number;
  awaySince = 0;
  /** 결과를 이미 남겼는가 (한 판에 한 번) */
  private reported = false;

  constructor(
    readonly name: string,
    send: Send,
    private readonly record: Recorder,
    now = Date.now(),
    map?: MapId,
    deck?: readonly TowerId[],
    /** 무작위 (테스트에서만 바꾼다. 실제 판은 늘 secureRng) */
    private readonly rng: Rng = secureRng,
  ) {
    this.state = newGame(map, deck);
    this.send = send;
    this.startedAt = now;
    this.lastActive = now;
  }

  /** 클라이언트의 의도를 처리한다. 판이 끝났거나 멈춘 동안 받을 수 없는 것은 조용히 버린다 */
  handle(msg: ClientMsg, now = Date.now()): void {
    this.lastActive = now;
    const s = this.state;
    switch (msg.t) {
      case 'install':
        if (install(s, this.rng, msg.col, msg.row)) this.dirty = true;
        break;
      case 'merge':
        if (merge(s, this.rng, msg.id, msg.other)) this.dirty = true;
        break;
      case 'audit':
        if (audit(s, this.rng, msg.id)) this.dirty = true;
        break;
      case 'octopus':
        if (octopus(s, msg.id, msg.a, msg.b)) this.dirty = true;
        break;
      case 'move':
        if (move(s, msg.id, msg.col, msg.row)) this.dirty = true;
        break;
      case 'update':
        if (update(s, msg.kind)) this.dirty = true;
        break;
      case 'uninstall':
        if (uninstall(s, msg.id)) this.dirty = true;
        break;
      case 'wave':
        if (!this.paused && startWave(s)) this.dirty = true;
        break;
      case 'speed':
        this.speed = msg.s;
        this.dirty = true;
        break;
      case 'retire':
        // 스스로 끝내기 (퇴근): 지금까지 막은 스프린트로 기록을 남긴다
        if (retire(s)) this.dirty = true;
        break;
      case 'pause':
        if (isOver(s)) break;
        this.paused = msg.on;
        this.dirty = true;
        break;
      case 'restart':
        // 하던 판이 있으면 그만둔 것으로 기록을 남기고 새 판 (스프린트를 하나도 막지 못했으면 남지 않는다)
        this.finish(now, true);
        // 맵·package.json 을 고르지 않았으면 하던 판과 같은 것 (모양은 parseClientMsg 가 확인했다)
        this.state = newGame(msg.map ?? s.map, msg.deck ? deckOfIndex(msg.deck) : s.deck);
        this.speed = 1;
        this.paused = false;
        this.reported = false;
        this.pending = [];
        this.startedAt = now;
        this.dirty = true;
        break;
      case 'ping':
        this.send?.({ t: 'pong' });
        break;
      case 'hello':
        break;
    }
  }

  /** 서버 틱 한 번 (1/TICK_HZ 초). 빠르기만큼 sim 을 돌린다 */
  tick(now = Date.now()): void {
    const s = this.state;
    if (!this.paused && !this.away && s.status === 'wave') {
      for (let i = 0; i < this.speed && s.status === 'wave'; i++) {
        step(s);
        if (s.events.length) {
          this.pending.push(...s.events);
          s.events.length = 0;
        }
      }
      this.dirty = true;
    }
    // startWave 가 남긴 일도 함께 보낸다
    if (s.events.length) {
      this.pending.push(...s.events);
      s.events.length = 0;
      this.dirty = true;
    }
    this.tickCount++;
    if (this.dirty && this.send && (s.status !== 'wave' || this.tickCount % TICKS_PER_SNAPSHOT === 0)) this.flush();
    if (isOver(s) && !this.reported) this.finish(now);
  }

  /** 마지막으로 보낸 타워 목록 (같으면 다시 보내지 않는다). null 이면 다음에 반드시 보낸다 */
  private sentTowers: string | null = null;
  /** 마지막으로 보낸 맵 (같으면 다시 보내지 않는다). null 이면 다음에 반드시 보낸다 */
  private sentMap: MapId | null = null;
  /** 마지막으로 보낸 package.json·뽑기·강화 상태 (같으면 다시 보내지 않는다) */
  private sentKit: string | null = null;

  private flush(): void {
    const snap = snapshotOf(this.state, this.speed, this.paused || this.away, this.pending);
    const towers = JSON.stringify(snap.towers);
    if (towers === this.sentTowers) delete snap.towers;
    else this.sentTowers = towers;
    if (snap.map === this.sentMap) delete snap.map;
    else this.sentMap = snap.map ?? null;
    const kit = JSON.stringify(snap.kit);
    if (kit === this.sentKit) delete snap.kit;
    else this.sentKit = kit;
    this.send?.(snap);
    this.pending = [];
    this.dirty = false;
  }

  /**
   * 판의 기록을 남기고 결과를 보낸다 (한 판에 한 번). quiet 면 결과를 보내지 않는다 (다시 시작·닫힐 때).
   * 판이 끝나지 않았어도(다시 시작, 오래 끊김) 막은 스프린트까지로 남긴다: 오래 한 판이 사라지지 않게.
   */
  finish(now = Date.now(), quiet = false): void {
    if (this.reported) return;
    this.reported = true;
    const s = this.state;
    const cleared = clearedOf(s);
    const won = cleared >= WIN_WAVE;
    const kills = recordedKills(s);
    const report: RunReport = { name: this.name, map: s.map, won, cleared, lives: s.lives, kills, towers: boardTowersOf(s), deck: deckIndexOf(s.deck), time: Math.round(recordedTime(s)), simSeconds: s.time, wallSeconds: (now - this.startedAt) / 1000 };
    const reason = s.status === 'lost' ? (s.oom ? 'oom' : 'lost') : 'retired';
    const loss = lossReportOf(s);
    const state = this.state;
    this.record(report)
      .catch(() => null)
      .then((r) => {
        // 그사이 다시 시작했으면 옛 판의 결과는 보내지 않는다
        if (!quiet && this.state === state) this.send?.({ t: 'result', result: { map: s.map, won, reason, cleared, lives: s.lives, kills, rank: r?.rank ?? null, best: r?.best ?? null, ...(r?.prev ? { prev: r.prev } : {}), ...(loss ? { loss } : {}) } });
      });
  }

  /** 연결이 끊겼다: 멈추고 지켜 둔다 */
  detach(now = Date.now()): void {
    this.send = null;
    this.away = true;
    this.awaySince = now;
  }

  /** 다시 붙었다: 사용자 멈춤 상태로 돌려준다 (화면이 메뉴를 띄우고, 계속하기를 누르면 이어 간다) */
  attach(send: Send, now = Date.now()): void {
    this.send = send;
    if (this.away && this.state.status === 'wave') this.paused = true;
    this.away = false;
    this.lastActive = now;
    this.dirty = true;
    this.sentTowers = null; // 새 연결의 화면은 타워도 맵도 package.json 도 모른다
    this.sentMap = null;
    this.sentKit = null;
    this.flush();
  }

  /** 닫을 때가 됐는가 (오래 끊김 / 오래 조용함) */
  expired(now = Date.now()): 'away' | 'idle' | null {
    if (this.away && now - this.awaySince > RESUME_WINDOW_MS) return 'away';
    if (!this.away && now - this.lastActive > IDLE_LIMIT_MS) return 'idle';
    return null;
  }
}

/** 모든 판을 한 타이머로 돌린다 */
export class GameManager {
  private games = new Set<Game>();
  private byResume = new Map<string, Game>();
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly onExpire: (g: Game, why: 'away' | 'idle') => void = () => {}) {}

  get count(): number {
    return this.games.size;
  }

  add(g: Game): void {
    this.games.add(g);
    this.byResume.set(g.resumeKey, g);
    if (!this.timer) this.timer = setInterval(() => this.tickAll(), 1000 / TICK_HZ);
  }

  remove(g: Game): void {
    this.games.delete(g);
    this.byResume.delete(g.resumeKey);
    if (this.games.size === 0 && this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  byKey(key: string): Game | undefined {
    return this.byResume.get(key);
  }

  tickAll(now = Date.now()): void {
    for (const g of this.games) {
      try {
        g.tick(now);
      } catch (err) {
        // 한 판의 오류가 다른 판(프로세스)을 멈추지 않게
        console.error('[error] game tick', err instanceof Error ? err.message : err);
        this.remove(g);
        this.onExpire(g, 'idle'); // 소켓을 닫고 지켜 둔 자리도 비운다
        continue;
      }
      const why = g.expired(now);
      if (why) {
        g.finish(now, true); // 닫히는 판도 막은 스프린트까지 기록한다
        this.remove(g);
        this.onExpire(g, why);
      }
    }
  }

  /** 서버가 꺼질 때: 진행 중인 판들도 막은 스프린트까지 기록한다 (배포로 긴 판이 사라지지 않게) */
  finishAll(now = Date.now()): void {
    for (const g of this.games) g.finish(now, true);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
