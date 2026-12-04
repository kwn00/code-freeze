/**
 * 서버가 보낸 상태(Snapshot) → 화면이 그릴 상태.
 * 서버 상태는 웨이브 중에 초당 SNAPSHOT_HZ 번 온다. 그 사이는 버그의 "간 거리"를 앞뒤 두 상태 사이로 이어 그려 부드럽게 보이게 한다 (한 칸 늦게 그린다).
 * 이 파일은 DOM 을 쓰지 않는다. 서버에서 온 값은 여기서 모양과 범위를 확인한 것만 남긴다.
 */
import type { Gone } from './attackfx';
import {
  COLS,
  DEFAULT_DECK,
  DEFAULT_MAP,
  ENEMIES,
  MAX_STAR,
  ROWS,
  SNAPSHOT_HZ,
  SPEEDS,
  TOWERS,
  UPDATE,
  deckOfIndex,
  enemyKindAt,
  isDeckIndex,
  isMapId,
  isTowerId,
  mapGeo,
  towerKindAt,
  type Enemy,
  type GameEvent,
  type Kit,
  type MapId,
  type Shot,
  type Snapshot,
  type State,
  type Status,
  type Tower,
  type TowerId,
} from '@code-freeze/shared';

const STATUSES: readonly Status[] = ['build', 'wave', 'won', 'lost', 'retired'];
const INTERVAL = 1000 / SNAPSHOT_HZ;

const num = (v: unknown, min: number, max: number): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : null);
const int = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;

export interface ViewState extends State {
  speed: number;
  paused: boolean;
}

/** 서버에서 온 값이 상태 모양인지 확인한다. 틀리면 null (그 상태는 버린다). 타워 · package.json 은 따로 하나씩 확인한다 */
export function checkSnapshot(m: Snapshot): Snapshot | null {
  if (typeof m !== 'object' || m === null) return null;
  if (num(m.money, 0, 1e9) === null || num(m.lives, 0, 1e6) === null || num(m.wave, 0, 1000) === null || num(m.kills, 0, 1e9) === null) return null;
  if (!STATUSES.includes(m.status) || !(SPEEDS as readonly unknown[]).includes(m.speed) || typeof m.paused !== 'boolean') return null;
  if (!Array.isArray(m.enemies) || (m.towers !== undefined && !Array.isArray(m.towers)) || !Array.isArray(m.shots) || !Array.isArray(m.events)) return null;
  if (m.map !== undefined && !isMapId(m.map)) return null;
  if (m.enemies.length > 2000 || (m.towers?.length ?? 0) > COLS * ROWS || m.shots.length > 2000 || m.events.length > 5000) return null;
  return m;
}

/** 화면이 쓰는 package.json 상태 (도구 id 로) */
export interface KitView {
  deck: TowerId[];
  ups: number[];
  bag: TowerId[];
  installs: number;
}

/**
 * 서버가 보낸 package.json · 뽑기 · 강화 상태를 확인한다. 틀리면 null (화면은 마지막으로 받은 것을 그대로 쓴다).
 * deck: 서로 다른 도구 DECK_SIZE 개 / ups: deck 과 같은 길이, 0 ~ UPDATE.costs.length 의 정수 / bag: deck 에 든 서로 다른 도구 / installs: 0 이상의 정수
 */
export function checkKit(k: unknown): KitView | null {
  if (typeof k !== 'object' || k === null || Array.isArray(k)) return null;
  const o = k as Partial<Record<keyof Kit, unknown>>;
  if (!isDeckIndex(o.deck)) return null;
  const deck = o.deck;
  if (!Array.isArray(o.ups) || o.ups.length !== deck.length || !o.ups.every((u) => int(u, 0, UPDATE.costs.length))) return null;
  if (!Array.isArray(o.bag) || o.bag.length > deck.length || !o.bag.every((b) => int(b, 0, 1e3) && deck.includes(b)) || new Set(o.bag).size !== o.bag.length) return null;
  if (!int(o.installs, 0, 1e6)) return null;
  return { deck: deckOfIndex(deck), ups: [...(o.ups as number[])], bag: deckOfIndex(o.bag as number[]), installs: o.installs };
}

const cellOk = (c: unknown, r: unknown): boolean => int(c, 0, COLS - 1) && int(r, 0, ROWS - 1);

/**
 * 효과 · 소리 · 알림에 쓰기 전에 일 하나의 모양을 본다 (틀리면 버린다).
 * 3.0.0 에 생긴 것(install · merge · wave_clear 의 payout)은 칸 · 종류 · ★ 범위까지 확인한다
 */
export function checkEvent(e: unknown): GameEvent | null {
  if (typeof e !== 'object' || e === null || Array.isArray(e)) return null;
  const o = e as Record<string, unknown>;
  if (typeof o.t !== 'string') return null;
  switch (o.t) {
    case 'install':
      return cellOk(o.col, o.row) && isTowerId(o.kind) ? { t: 'install', col: o.col as number, row: o.row as number, kind: o.kind } : null;
    case 'merge':
      return cellOk(o.col, o.row) && cellOk(o.col2, o.row2) && isTowerId(o.kind) && int(o.level, 1, MAX_STAR - 1)
        ? { t: 'merge', col: o.col as number, row: o.row as number, col2: o.col2 as number, row2: o.row2 as number, kind: o.kind, level: o.level }
        : null;
    case 'wave_clear':
      return int(o.wave, 0, 1e4) && int(o.bonus, 0, 1e9) && (o.payout === undefined || int(o.payout, 0, 1e9))
        ? { t: 'wave_clear', wave: o.wave, bonus: o.bonus, payout: (o.payout as number | undefined) ?? 0 }
        : null;
    default:
      return o as unknown as GameEvent;
  }
}

/** 처음 상태가 오기 전 (또는 package.json 을 아직 못 받았을 때) 쓰는 값 */
function defaultKit(): KitView {
  return { deck: [...DEFAULT_DECK], ups: DEFAULT_DECK.map(() => 0), bag: [], installs: 0 };
}

/** 서버가 보낸 타워 한 줄: [id, 종류 번호, 칸 x, 칸 y, ★-1]. 틀리면 null */
export function towerOfRow(row: unknown): Tower | null {
  if (!Array.isArray(row)) return null;
  const [id, kindIdx, col, rowN, level] = row as unknown[];
  const kind = typeof kindIdx === 'number' ? towerKindAt(kindIdx) : undefined;
  if (!kind || !int(id, 0, 2 ** 31) || !cellOk(col, rowN) || !int(level, 0, TOWERS[kind].levels.length - 1)) return null;
  return { id, kind, col: col as number, row: rowN as number, level, cd: 0, aim: 0 };
}

export class View {
  private prev = new Map<number, number>();
  private cur: Snapshot | null = null;
  /** 판의 맵: 서버가 알려 준 마지막 값 (상태에 맵이 빠져 있으면 "지난번과 같다"는 뜻) */
  map: MapId;
  /** package.json · 뽑기 · 강화: 서버가 알려 준 마지막 값 (빠져 있으면 "지난번과 같다"는 뜻) */
  kit: KitView = defaultKit();
  /** 서버에서 package.json 을 받았는가 */
  hasKit = false;
  constructor(map: MapId = DEFAULT_MAP) {
    this.map = map;
  }
  private at = 0;
  readonly events: GameEvent[] = [];
  /**
   * 새 상태에서 빠진 버그의 지난 상태 (보간하지 않은 서버 값): 쓰러짐 · 떨어짐 일이 어느 버그였는지 짐작할 때 쓴다 (그리기에만).
   * 쓰러짐 · 떨어짐 일이 온 상태에서만 모으고, events 를 비울 때 함께 비운다
   */
  readonly gone = new Map<number, Gone>();

  push(m: Snapshot, now: number): void {
    // 이번 상태가 오기 직전에 그리던 거리를 출발점으로 (끊김 없이 이어진다)
    this.prev = new Map(this.cur ? this.enemies(now).map((e) => [e.id, e.dist]) : []);
    // 타워가 빠진 상태는 "지난번과 같다"는 뜻이다
    if (!m.towers) m = { ...m, towers: this.cur?.towers ?? [] };
    const old = this.cur;
    if (m.map && m.map !== this.map) {
      // 맵이 바뀌었다 (다른 맵으로 다시 시작): 이전 맵의 거리로 이어 그리지 않는다
      this.map = m.map;
      this.prev = new Map();
    } else if (old) this.noteGone(old, m);
    if (m.kit !== undefined) {
      const kit = checkKit(m.kit);
      if (kit) {
        this.kit = kit;
        this.hasKit = true;
      }
    }
    this.cur = m;
    this.at = now;
    for (const e of m.events) {
      const ok = checkEvent(e);
      if (ok) this.events.push(ok);
    }
  }

  /** 지난 상태 (old) 에 있다가 새 상태 (m) 에서 빠진 버그를 gone 에 적는다. 쓰러짐 · 떨어짐 일이 있을 때만 */
  private noteGone(old: Snapshot, m: Snapshot): void {
    if (!m.events.some((e) => typeof e === 'object' && e !== null && (e.t === 'kill' || e.t === 'fall'))) return;
    const alive = new Set<unknown>();
    for (const row of m.enemies) if (Array.isArray(row)) alive.add(row[0]);
    if (this.gone.size > 2000) this.gone.clear();
    const max = mapGeo(this.map).length * 100 + 100;
    for (const row of old.enemies) {
      if (!Array.isArray(row) || alive.has(row[0])) continue;
      const [id, kindIdx, dist100, , bits] = row;
      const kind = enemyKindAt(kindIdx);
      const d = num(dist100, 0, max);
      if (!kind || d === null || num(id, 0, 2 ** 31) === null) continue;
      this.gone.set(id, { kind, dist: d / 100, stun: ((bits ?? 0) & 16) !== 0 });
    }
  }

  get ready(): boolean {
    return this.cur !== null;
  }

  get snapshot(): Snapshot | null {
    return this.cur;
  }

  private enemies(now: number): Enemy[] {
    const m = this.cur;
    if (!m) return [];
    const k = Math.min(1, (now - this.at) / INTERVAL);
    const out: Enemy[] = [];
    for (const row of m.enemies) {
      if (!Array.isArray(row)) continue;
      const [id, kindIdx, dist100, hpPct, bits] = row;
      const kind = enemyKindAt(kindIdx);
      const d = num(dist100, 0, mapGeo(this.map).length * 100 + 100);
      if (!kind || d === null || num(id, 0, 2 ** 31) === null) continue;
      const to = d / 100;
      const from = this.prev.get(id) ?? to;
      out.push({
        id,
        kind,
        hp: num(hpPct, 0, 100) ?? 0,
        maxHp: 100,
        dist: from + (to - from) * k,
        slow: bits & 1 ? 0.5 : 1,
        burnDps: 0,
        burnLeft: bits & 2 ? 1 : 0,
        flash: bits & 4 ? 1 : 0,
        stunLeft: bits & 16 ? 1 : 0,
        stunImmune: 0,
        knockImmune: 0,
        // 사라져 있는 것은 화면에서 반투명하게 (isPhased 를 쓰지 않고 서버가 알려 준 대로)
        age: bits & 8 ? -1 : 0,
      });
    }
    return out;
  }

  /** 지금 그릴 상태 */
  state(now: number): ViewState | null {
    const m = this.cur;
    if (!m) return null;
    const towers: Tower[] = [];
    const seen = new Set<string>();
    for (const row of m.towers ?? []) {
      const t = towerOfRow(row);
      // 같은 칸에 둘이 오면 처음 것만 (그릴 때 겹치지 않게)
      if (!t || seen.has(`${t.col},${t.row}`)) continue;
      seen.add(`${t.col},${t.row}`);
      towers.push(t);
    }
    const shots: Shot[] = [];
    for (const row of m.shots) {
      if (!Array.isArray(row)) continue;
      const [kindIdx, x, y] = row;
      const tower = towerKindAt(kindIdx);
      if (!tower || num(x, -500, 2000) === null || num(y, -500, 2000) === null) continue;
      shots.push({ id: 0, tower, x: x / 100, y: y / 100, target: 0, tx: 0, ty: 0, damage: 0, splash: 0, pierce: false });
    }
    const kit = this.kit;
    return {
      map: this.map,
      deck: [...kit.deck],
      bag: [...kit.bag],
      installs: kit.installs,
      ups: [...kit.ups],
      time: 0,
      money: m.money,
      lives: m.lives,
      wave: m.wave,
      status: m.status,
      waveTime: 0,
      queue: [],
      enemies: this.enemies(now).filter((e) => ENEMIES[e.kind] !== undefined),
      towers,
      shots,
      events: [],
      kills: m.kills,
      killsAtWaveStart: 0,
      timeAtWaveStart: 0,
      waveHpScale: 1,
      nextId: 0,
      speed: m.speed,
      paused: m.paused,
    };
  }
}
