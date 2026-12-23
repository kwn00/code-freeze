/**
 * 순위표 오버레이 (Friday Deploy 와 같은 모양). 게임 상태와는 무관한 읽기 전용 화면이라 연결(WebSocket)을 건드리지 않는다.
 * 서버에서 온 값은 모양을 확인한 것만 쓰고, 문자열(닉네임)은 textContent 로만 넣는다 (innerHTML 금지).
 */
import {
  DEFAULT_MAP,
  LEADERBOARD_SIZE,
  MAP_IDS,
  MAPS,
  TOWERS,
  TOWER_IDS,
  isLegend,
  MAX_CLEARED,
  DEPLOY_WAVE,
  WIN_WAVE,
  overtimeDay,
  deckOfIndex,
  isBoardTowers,
  isCleanName,
  isDeckIndex,
  isMapId,
  type BoardEntry,
  type BoardTower,
  type LeaderboardEntry,
  type LeaderboardResponse,
  type MapId,
  type TowerId,
} from '@code-freeze/shared';
import { REQUEST_CUT_MS, WAKE_FOR_MS, WAKE_RETRY_MS, isSilent } from './retry';
import { towerColor } from './art';
import { mapThumb } from './maps';
import { bake } from './sprites';

/** 같은 순위표를 짧은 시간에 반복해서 받지 않게 (열고 닫기만으로 서버 한도에 걸리지 않도록) */
const CACHE_MS = 15_000;

/** 이번 탭에서 방금 순위표에 오른 기록 (그 줄을 강조한다. 그 판의 맵 순위표에서만) */
export interface MyPlace {
  map: MapId;
  rank: number;
  name: string;
  cleared: number;
  lives: number;
  kills: number;
}

function node<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

/** 클리어 시간: 1시간 넘으면 h:mm:ss, 아니면 m:ss */
export function clock(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = String(sec % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

function shortDate(at: number): string {
  const d = new Date(at);
  return Number.isNaN(d.getTime()) ? '' : `${d.getMonth() + 1}/${d.getDate()}`;
}

const isInt = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;

/** 서버가 보낸 한 줄이 순위표 모양인지 (틀리면 그 줄은 버린다) */
export function checkEntry(e: unknown): LeaderboardEntry | null {
  if (typeof e !== 'object' || e === null) return null;
  const o = e as Record<string, unknown>;
  if (!isInt(o.rank, 1, 10_000) || !isCleanName(o.name) || !isInt(o.cleared, 0, MAX_CLEARED) || !isInt(o.lives, 0, 1e6) || !isInt(o.kills, 0, 1e9)) return null;
  if (typeof o.won !== 'boolean' || typeof o.endedAt !== 'number' || !Number.isFinite(o.endedAt)) return null;
  return {
    rank: o.rank,
    name: o.name,
    cleared: o.cleared,
    lives: o.lives,
    kills: o.kills,
    won: o.won,
    endedAt: o.endedAt,
    ...(isBoardTowers(o.towers) ? { towers: o.towers } : {}),
    ...(typeof o.version === 'string' && /^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(o.version) ? { version: o.version } : {}),
    ...(isInt(o.time, 0, 10 * 24 * 3600) ? { time: o.time } : {}),
    ...(isDeckIndex(o.deck) ? { deck: [...o.deck] } : {}),
  };
}

/**
 * 이 기록의 도구 단계를 ★ 로 보일지 (3.0.0): 기록을 세운 버전의 메이저가 3 이상이거나, package.json 이 있으면 ★ (뽑고 합치는 시즌 3 부터.
 * package.json 은 시즌 3 기록에만 있다). 그 전의 기록(버전이 없는 것 포함)은 예전처럼 Lv 로 보인다
 */
export function usesStars(version: string | undefined, deck?: readonly number[]): boolean {
  if (deck !== undefined) return true;
  const m = /^(\d{1,4})\.\d{1,4}\.\d{1,4}$/.exec(version ?? '');
  return !!m && Number(m[1]) >= 3;
}

/** 순위표 한 줄의 도구 묶음: 같은 종류 · 단계를 하나로 */
export interface TowerGroup {
  kind: TowerId;
  /** 단계 (0 부터. ★-1) */
  level: number;
  n: number;
  /** 그림 옆 글: ★N (시즌 3 부터) 또는 숫자 (지난 시즌) */
  mark: string;
  /** 설명: 이름 · ★N 또는 Lv.N · 개수 */
  title: string;
}

/** 끝날 때 서 있던 도구들을 같은 종류 · 단계끼리 묶는다 (나온 순서대로. 서버는 종류 순, 단계 높은 것부터 보낸다) */
export function towerGroups(towers: readonly BoardTower[], stars: boolean): TowerGroup[] {
  const groups = new Map<string, TowerGroup>();
  for (const [kindIdx, level] of towers) {
    const kind = TOWER_IDS[kindIdx];
    if (!kind) continue;
    const key = `${kindIdx}:${level}`;
    const g = groups.get(key);
    if (g) g.n++;
    else groups.set(key, { kind, level, n: 1, mark: '', title: '' });
  }
  for (const g of groups.values()) {
    // 전설 도구 (4.0.0) 는 ★ 이 없다: 전설
    const legend = isLegend(g.kind);
    g.mark = legend ? '전설' : stars ? `★${g.level + 1}` : String(g.level + 1);
    g.title = `${TOWERS[g.kind].name} ${legend ? '전설' : stars ? `★${g.level + 1}` : `Lv.${g.level + 1}`}${g.n > 1 ? ` ×${g.n}` : ''}`;
  }
  return [...groups.values()];
}

/** 순위표 아래 풀이 (그 목록에 보이는 것만) */
export function legendText(o: { towers: boolean; stars: boolean; levels: boolean; deck: boolean }): string {
  const parts = ['막은 스프린트 → 남은 가용성 → 클리어 시간(⏱, 짧을수록 위) 순이에요'];
  if (o.towers) {
    if (o.stars && o.levels) parts.push('아이콘은 끝날 때 서 있던 도구예요 (★ 은 등급, 숫자는 지난 시즌의 단계)');
    else if (o.stars) parts.push('아이콘은 끝날 때 서 있던 도구, ★ 은 등급이에요');
    else parts.push('아이콘은 끝날 때 서 있던 타워, 숫자는 단계예요');
  }
  if (o.deck) parts.push('📦 은 그 판의 package.json 이에요');
  return parts.join(' · ');
}

/**
 * 순위표에서 방금 내가 세운 기록을 찾는다 (없으면 -1). 그 사이 다른 기록이 앞에 들어와 순위가 밀렸을 수 있으므로
 * 순위가 아니라 내용으로 찾고, 후보가 여럿이면 알려준 순위에 가장 가까운 것을 고른다.
 */
export function findMine(entries: readonly LeaderboardEntry[], m: MyPlace): number {
  const same = entries.filter((e) => e.name === m.name && e.cleared === m.cleared && e.lives === m.lives && e.kills === m.kills);
  same.sort((a, b) => Math.abs(a.rank - m.rank) - Math.abs(b.rank - m.rank));
  return same[0]?.rank ?? -1;
}

/**
 * 서버가 보낸 순위표 응답을 확인한다 (틀린 값은 버리거나 기본값으로). map: 요청한 맵.
 * 응답의 맵이 빠졌거나 이상하면 요청한 맵으로 둔다 (기본 맵으로 두면 다른 맵의 자리에 보관되어 섞인다)
 */
export function checkBoard(body: unknown, map: MapId): LeaderboardResponse {
  const raw = (typeof body === 'object' && body !== null ? body : {}) as Partial<LeaderboardResponse>;
  const season = isInt(raw.season, 0, 9999) ? raw.season : 0;
  const current = isInt(raw.current, 0, 9999) ? raw.current : season;
  return {
    season,
    map: isMapId(raw.map) ? raw.map : map,
    view: raw.view === 'all' ? 'all' : 'best',
    current,
    seasons: (Array.isArray(raw.seasons) ? raw.seasons : []).filter((n): n is number => isInt(n, 0, current)).slice(-50),
    persistent: raw.persistent === true,
    loading: raw.loading === true,
    entries: (Array.isArray(raw.entries) ? raw.entries : []).slice(0, LEADERBOARD_SIZE).map(checkEntry).filter((e): e is LeaderboardEntry => e !== null),
  };
}

/** 보관해 둔 순위표를 찾는 열쇠: 시즌 · 맵 · 보기마다 따로 */
/**
 * 순위표 한 줄의 막은 스프린트 글. 시즌 3 까지는 30 뒤가 곧 야근, 시즌 4 부터는 31~40 이 4막이고 야근은 41 부터다 (4.0.0)
 */
export function clearedLabel(e: Pick<BoardEntry, 'won' | 'cleared'>, season: number): string {
  if (!e.won) return `Sprint ${e.cleared}`;
  const ot = overtimeDay(e.cleared, season);
  if (season >= 4 && e.cleared >= DEPLOY_WAVE) return ot ? `🚀 새해 배포 · 야근 ${ot}일` : '🚀 새해 배포 성공';
  if (ot) return `🎉 프리즈 · 야근 ${ot}일`;
  return e.cleared > WIN_WAVE ? `🎉 프리즈 · 4막 ${e.cleared - WIN_WAVE}일` : '🎉 프리즈 성공';
}

export function boardKey(season: number, map: MapId, view: 'best' | 'all'): string {
  return `${season}:${map}:${view}`;
}

/** '모든 판' 에서 접어 두는 짧은 판: 프리즈를 못 하고 이만큼 이하의 스프린트에서 끝난 판 (다시 시작하며 생긴 기록이 대부분이다) */
export const SHORT_RUN = 2;

/** 짧은 판인지 (화면에서만 접는다. 기록은 서버에 그대로 있고 순위도 서버가 매긴 그대로다) */
export function isShortRun(e: Pick<LeaderboardEntry, 'won' | 'cleared'>): boolean {
  return !e.won && e.cleared <= SHORT_RUN;
}

/**
 * 보여 줄 줄 (3.2.0). '모든 판' 에서만 짧은 판을 접는다 (사람별 최고는 그대로). 방금 세운 내 기록(mineRank)은 짧아도 보인다.
 * hidden: 접은 줄 수 (펼치는 버튼에 쓴다)
 */
export function visibleEntries(entries: readonly LeaderboardEntry[], view: 'best' | 'all', showShort: boolean, mineRank = -1): { shown: LeaderboardEntry[]; hidden: number } {
  if (view !== 'all' || showShort) return { shown: [...entries], hidden: 0 };
  const shown = entries.filter((e) => !isShortRun(e) || e.rank === mineRank);
  return { shown, hidden: entries.length - shown.length };
}

/** 접기 버튼의 글 */
export function shortToggleText(hidden: number, showShort: boolean): string {
  return showShort ? `스프린트 ${SHORT_RUN} 이하에서 끝난 짧은 판 접기` : `스프린트 ${SHORT_RUN} 이하에서 끝난 짧은 판 ${hidden}개를 접어 뒀어요 · 펼치기`;
}

/** 이 순위표에서 강조할 내 기록의 순위 (-1 = 없음). 내 기록은 지금 시즌의, 그 판을 한 맵의 순위표에만 있다 */
export function mineRankOn(mine: MyPlace | null, data: Pick<LeaderboardResponse, 'season' | 'current' | 'map' | 'entries'>): number {
  if (!mine || data.season !== data.current || data.map !== mine.map) return -1;
  return findMine(data.entries, mine);
}

/** 기록이 하나도 없을 때의 글 (어느 시즌의 어느 맵인지 함께) */
export function emptyText(data: Pick<LeaderboardResponse, 'season' | 'current' | 'map' | 'loading'>, late = false): string {
  if (data.loading) return late ? '저장된 기록을 아직 불러오지 못했어요. 잠시 뒤 다시 열어 주세요.' : '저장된 기록을 불러오는 중이에요. 곧 나타나요.';
  const where = `시즌 ${data.season} · ${MAPS[data.map].name}`;
  return data.season === data.current ? `${where}에는 아직 기록이 없어요. 첫 번째 프리즈의 주인공이 되어 보세요!` : `${where}에는 기록이 없어요.`;
}

/** 순위 목록의 이름 (화면 읽기 프로그램용) */
export function listLabel(data: Pick<LeaderboardResponse, 'season' | 'current' | 'map'>): string {
  return `시즌 ${data.season} · ${MAPS[data.map].name} 순위표${data.season === data.current ? '' : ' (지난 시즌)'}`;
}

/** 타워 그림 (픽셀). 없으면 이모지 */
export type TowerIcon = (kind: TowerId) => HTMLCanvasElement | null;

/** 작은 도구 그림 (게임 안의 픽셀 그림, 없으면 이모지) */
function toolIcon(kind: TowerId, icon: TowerIcon): HTMLElement {
  const src = icon(kind);
  if (!src) return node('span', '', TOWERS[kind].icon);
  const c = document.createElement('canvas');
  c.width = src.width;
  c.height = src.height;
  c.className = 'row__sprite';
  c.getContext('2d')!.drawImage(src, 0, 0);
  return c;
}

/** 끝날 때 서 있던 도구들: 같은 종류·단계는 묶어서 [그림]★3 ×2 (지난 시즌은 [그림]3 ×2) */
function towerLine(towers: readonly BoardTower[], stars: boolean, icon: TowerIcon): HTMLElement {
  const line = node('span', 'row__items');
  const label: string[] = [];
  for (const g of towerGroups(towers, stars)) {
    const item = node('span', 'row__item');
    item.title = g.title;
    item.setAttribute('aria-hidden', 'true');
    item.append(toolIcon(g.kind, icon));
    const mark = node('b', stars ? 'row__star' : '', g.mark);
    if (stars) mark.style.color = towerColor(g.kind, g.level);
    item.append(mark);
    if (g.n > 1) item.append(node('small', '', `×${g.n}`));
    line.append(item);
    label.push(g.title);
  }
  line.setAttribute('aria-label', `${stars ? '도구' : '타워'}: ${label.join(', ')}`);
  return line;
}

/** 그 판의 package.json (3.0.0): 작은 그림 다섯 */
function deckLine(deck: readonly number[], icon: TowerIcon): HTMLElement {
  const kinds = deckOfIndex(deck);
  const line = node('span', 'row__deck');
  line.title = `package.json: ${kinds.map((k) => TOWERS[k].name).join(', ')}`;
  line.setAttribute('aria-label', line.title);
  const tag = node('small', '', '📦');
  tag.setAttribute('aria-hidden', 'true');
  line.append(tag);
  for (const k of kinds) {
    const ic = toolIcon(k, icon);
    ic.setAttribute('aria-hidden', 'true');
    line.append(ic);
  }
  return line;
}

/** 서버가 저장된 기록을 불러오는 동안 다시 받는 사이와 횟수 (켜진 뒤 몇 초면 끝난다) */
const LOADING_RETRY_MS = 3_000;
const LOADING_TRIES = 20;

/** 서버가 답할 때까지 (깨는 중이면 2초마다 다시. 순위표를 닫거나 다른 것을 고르면 signal 로 그만둔다) */
async function ask(url: string, signal: AbortSignal): Promise<Response> {
  const from = performance.now();
  for (;;) {
    let res: Response | null = null;
    const cut = new AbortController();
    const stop = (): void => cut.abort();
    const timer = window.setTimeout(stop, REQUEST_CUT_MS);
    signal.addEventListener('abort', stop);
    try {
      res = await fetch(url, { signal: cut.signal });
    } catch (err) {
      if (signal.aborted) throw err;
    } finally {
      window.clearTimeout(timer);
      signal.removeEventListener('abort', stop);
    }
    if (res && !isSilent(res)) return res;
    if (!navigator.onLine || performance.now() - from >= WAKE_FOR_MS) throw new Error('순위표를 불러오지 못했어요.');
    await new Promise((r) => setTimeout(r, WAKE_RETRY_MS));
    if (signal.aborted) throw new DOMException('closed', 'AbortError');
  }
}

export class Leaderboard {
  private readonly root = document.getElementById('screen-board') as HTMLElement;
  private readonly body = document.getElementById('board-body') as HTMLElement;
  private readonly note = document.getElementById('board-note') as HTMLElement;
  private readonly closeBtn = document.getElementById('btn-board-close') as HTMLButtonElement;
  private readonly tabs = document.getElementById('board-tabs') as HTMLElement;
  private readonly mapBox = document.getElementById('board-maps') as HTMLElement;
  private readonly mapBtns = new Map<MapId, HTMLButtonElement>();
  private mine: MyPlace | null = null;
  /** 보고 있는 맵 (순위표는 시즌·맵마다 따로다) */
  private map: MapId = DEFAULT_MAP;
  /** 시즌·맵·보기별로 받은 것 (짧게 보관) */
  private cache = new Map<string, { at: number; data: LeaderboardResponse }>();
  /** 보기: 사람별 최고 기록(기본) / 모든 판 */
  private view: 'best' | 'all' = 'best';
  /** '모든 판' 에서 짧은 판을 펼쳐 보는 중 (열 때마다 접은 채로) */
  private showShort = false;
  /** 마지막으로 그린 순위표 (짧은 판을 펼치고 접을 때 다시 받지 않고 그린다) */
  private shownData: LeaderboardResponse | null = null;
  /** 그린 것이 저장된 기록을 기다리다 그만둔 것인지 (다시 그릴 때도 같은 글이 나오게) */
  private shownLate = false;
  private readonly viewBtns = document.getElementById('board-views') as HTMLElement;
  /** 보고 있는 시즌 (null = 지금 시즌) */
  private season: number | null = null;
  /** 마지막으로 안 시즌 목록 (탭) */
  private seasons: number[] = [];
  private current = 0;
  private seq = 0;
  private abort: AbortController | null = null;
  private opener: HTMLElement | null = null;

  /** behind: 열려 있는 동안 포커스·읽기에서 빼 둘 뒤 화면 */
  constructor(
    private readonly behind: HTMLElement[],
    private readonly icon: TowerIcon = () => null,
  ) {
    this.closeBtn.addEventListener('click', () => this.close());
    // 맵 칩은 한 번만 만든다 (맵 목록은 바뀌지 않는다. 다시 만들지 않아야 누른 칩에서 포커스가 사라지지 않는다)
    for (const id of MAP_IDS) {
      const def = MAPS[id];
      const b = node('button', 'chip chip--map');
      b.type = 'button';
      b.title = def.name;
      const art = bake(mapThumb(id, 2));
      art.className = 'chip__art';
      art.setAttribute('aria-hidden', 'true');
      b.append(art, node('span', '', def.short));
      b.setAttribute('aria-label', def.name);
      b.addEventListener('click', () => {
        if (this.map === id) return;
        this.map = id;
        this.paintMaps(id);
        void this.load(false);
      });
      this.mapBox.append(b);
      this.mapBtns.set(id, b);
    }
    this.mapBox.classList.toggle('hidden', MAP_IDS.length < 2);
    this.root.addEventListener('click', (e) => {
      if (e.target === this.root) this.close(); // 패널 바깥을 눌러도 닫는다
    });
    this.root.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        this.close();
      }
    });
  }

  get isOpen(): boolean {
    return !this.root.classList.contains('hidden');
  }

  /** 방금 끝난 판이 순위표에 올랐으면 알려 둔다. 열 때 그 줄을 강조한다 */
  setMine(place: MyPlace | null): void {
    this.mine = place;
    // 새 기록이 올라갔으니 지금 시즌의 그 맵의 보관해 둔 목록은 낡았다
    if (place) for (const v of ['best', 'all'] as const) this.cache.delete(boardKey(this.current, place.map, v));
  }

  /** map: 처음 보여 줄 맵의 순위표 (방금 한 판의 맵, 또는 고른 맵) */
  open(map: MapId = DEFAULT_MAP): void {
    if (!this.isOpen) {
      this.opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      this.root.classList.remove('hidden');
      for (const b of this.behind) b.inert = true;
    }
    this.season = null; // 열 때는 지금 시즌의 사람별 최고 기록부터
    this.view = 'best';
    this.showShort = false;
    this.map = map;
    this.paintMaps(map);
    void this.load(false);
    this.closeBtn.focus({ preventScroll: true });
  }

  close(): void {
    if (!this.isOpen) return;
    this.abort?.abort();
    this.seq++;
    this.root.classList.add('hidden');
    for (const b of this.behind) b.inert = false;
    const back = this.opener;
    this.opener = null;
    if (back && back.isConnected && back.offsetParent !== null) back.focus({ preventScroll: true });
  }

  /**
   * 순위표를 받는다. 서버가 자고 있으면 깰 때까지 스스로 다시 본다 (4.2.1).
   * again: 서버가 저장된 기록을 아직 불러오는 중이라 다시 받는 횟수. 보던 것은 그대로 두고, 다 불러왔을 때만 바꿔 그린다
   */
  private async load(force: boolean, again = 0): Promise<void> {
    this.abort?.abort();
    const seq = ++this.seq;
    const map = this.map;
    const key = boardKey(this.season ?? this.current, map, this.view);
    const hit = this.cache.get(key);
    if (!force && hit && Date.now() - hit.at < CACHE_MS) return this.render(hit.data);
    this.abort = new AbortController();
    if (!again) {
      this.note.classList.add('hidden');
      this.body.setAttribute('aria-busy', 'true');
      if (this.body.contains(document.activeElement)) this.body.focus({ preventScroll: true }); // 누른 '다시 시도' 가 사라져도 Esc 로 닫히게
      this.body.replaceChildren(node('p', 'board__msg', '불러오는 중… 서버가 잠들어 있었다면 20초쯤 걸릴 수 있어요.'));
    }
    try {
      const q = new URLSearchParams({ map, view: this.view });
      if (this.season !== null) q.set('season', String(this.season));
      const res = await ask(`/api/leaderboard?${q}`, this.abort.signal);
      if (res.status === 429) throw new Error('잠시 뒤에 다시 열어 주세요 (요청이 너무 많아요).');
      if (!res.ok) throw new Error('순위표를 불러오지 못했어요.');
      const data = checkBoard(await res.json(), map);
      if (seq !== this.seq) return; // 그 사이 닫았다
      // 서버가 저장된 기록을 아직 불러오는 중이면 곧 바뀌므로 보관하지 않는다
      const k = boardKey(data.season, data.map, data.view);
      if (data.loading) this.cache.delete(k);
      else this.cache.set(k, { at: Date.now(), data });
      if (data.loading && again < LOADING_TRIES)
        window.setTimeout(() => {
          if (seq === this.seq) void this.load(true, again + 1);
        }, LOADING_RETRY_MS);
      const late = data.loading && again >= LOADING_TRIES;
      if (!again || !data.loading || late) this.render(data, late, again > 0);
    } catch (err) {
      if (seq !== this.seq) return;
      // 보던 것은 남기고, 더 기다리지 않는다는 것만 알린다
      if (again && this.shownData) return this.render(this.shownData, true, true);
      const msg = err instanceof Error && err.name !== 'AbortError' && err.message.endsWith('.') ? err.message : '순위표를 불러오지 못했어요.';
      const retry = node('button', 'btn board__retry', '↻ 다시 시도');
      retry.type = 'button';
      retry.addEventListener('click', () => void this.load(true));
      this.body.replaceChildren(node('p', 'board__msg board__msg--error', msg), retry);
      this.body.removeAttribute('aria-busy');
    }
  }

  /** 시즌 탭 (최신 시즌부터). 지금 시즌에는 '지금' */
  private renderTabs(data: LeaderboardResponse): void {
    this.current = data.current;
    const list = [...new Set([...data.seasons, data.current, data.season])].sort((a, b) => b - a);
    this.seasons = list;
    const btns = list.map((n) => {
      const b = node('button', `tab${n === data.season ? ' tab--on' : ''}`, n === data.current ? `시즌 ${n} · 지금` : `시즌 ${n}`);
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(n === data.season));
      b.tabIndex = n === data.season ? 0 : -1;
      b.addEventListener('click', () => this.select(n));
      b.addEventListener('keydown', (e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        const i = list.indexOf(n) + (e.key === 'ArrowRight' ? 1 : -1);
        const next = list[(i + list.length) % list.length]!;
        this.select(next);
      });
      return b;
    });
    this.tabs.replaceChildren(...btns);
    this.tabs.classList.toggle('hidden', list.length < 2);
  }

  /** 사람별 / 모든 판 */
  private renderViews(data: LeaderboardResponse): void {
    const btns = (['best', 'all'] as const).map((v) => {
      const b = node('button', `chip${v === data.view ? ' chip--on' : ''}`, v === 'best' ? '사람별 최고' : '모든 판');
      b.type = 'button';
      b.setAttribute('aria-pressed', String(v === data.view));
      b.addEventListener('click', () => {
        if (this.view === v) return;
        this.view = v;
        void this.load(false);
      });
      return b;
    });
    this.viewBtns.replaceChildren(...btns);
  }

  /** 맵 칩: 보고 있는 맵만 눌린 모양 */
  private paintMaps(map: MapId): void {
    for (const [id, b] of this.mapBtns) {
      b.classList.toggle('chip--on', id === map);
      b.setAttribute('aria-pressed', String(id === map));
    }
  }

  private select(season: number): void {
    this.season = season === this.current ? null : season;
    void this.load(false); // 누른 탭의 초점은 render 가 새 탭으로 옮긴다
  }

  /**
   * late: 저장된 기록을 기다리다 그만두었다 (DB 가 오래 답하지 않는다).
   * keep: 사람이 누른 것이 아니라 저절로 다시 그린다 (굴린 자리를 지킨다)
   */
  private render(data: LeaderboardResponse, late = false, keep = false): void {
    this.shownData = data;
    this.shownLate = late;
    // 탭 · 보기 · 펼치기 버튼은 새로 만든다: 초점이 거기 있었으면 새것으로 옮긴다 (잃으면 Esc 로 닫히지 않는다)
    const box = [this.tabs, this.viewBtns, this.body].find((e) => e !== document.activeElement && e.contains(document.activeElement));
    const top = keep ? this.body.scrollTop : 0;
    const mine = this.paint(data, late);
    this.body.scrollTop = top;
    if (!top) mine?.scrollIntoView({ block: 'nearest' });
    if (box) (box.querySelector<HTMLElement>('.tab--on, .chip--on, .board__short') ?? this.body).focus({ preventScroll: true });
  }

  /** 받은 순위표를 그린다. 방금 한 판의 줄이 있으면 돌려준다 */
  private paint(data: LeaderboardResponse, late: boolean): HTMLElement | null {
    this.body.removeAttribute('aria-busy');
    this.renderTabs(data);
    this.renderViews(data);
    this.map = data.map; // 눌린 칩과 보고 있는 맵이 늘 같게
    this.paintMaps(data.map);
    const note = data.season !== data.current
      ? `지난 시즌(시즌 ${data.season})의 기록이에요. 지금은 시즌 ${data.current} 이에요.`
      : !data.persistent
      ? '기록은 서버 메모리에 있어서 서버가 다시 시작되면 사라져요.'
      : data.loading
        ? late
          ? '저장된 기록을 아직 불러오지 못했어요. 잠시 뒤 다시 열면 목록과 순위가 달라질 수 있어요.'
          : '저장된 기록을 불러오는 중이에요. 다 불러오면 목록과 순위가 바뀌어요.'
        : '';
    this.note.classList.toggle('hidden', !note);
    this.note.textContent = note;
    if (data.entries.length === 0) {
      this.body.replaceChildren(node('p', 'board__msg', emptyText(data, late)));
      return null;
    }
    const mineRank = mineRankOn(this.mine, data);
    const { shown, hidden } = visibleEntries(data.entries, data.view, this.showShort, mineRank);
    const list = node('ol', 'rows');
    list.setAttribute('aria-label', listLabel(data));
    let mineRow: HTMLElement | null = null;
    const seen = { towers: false, stars: false, levels: false, deck: false };
    for (const e of shown) {
      const li = node('li', `row${e.won ? ' row--won' : ''}`);
      const rank = node('span', `row__rank${e.rank <= 3 ? ` row__rank--${e.rank}` : ''}`, String(e.rank));
      const name = node('span', 'row__names');
      name.append(e.name);
      const meta = node('span', 'row__meta');
      for (const t of [clearedLabel(e, data.season), `🖥️ ${e.lives}`, `⏱ ${e.time === undefined ? '—' : clock(e.time)}`, `🐞 ${e.kills}`, shortDate(e.endedAt)]) if (t) meta.append(node('span', '', t));
      // 기록을 세운 버전 (메이저.마이너): 같은 시즌 안에서도 밸런스가 바뀌었을 수 있다
      if (e.version) meta.append(node('span', 'row__ver', `v${e.version.split('.').slice(0, 2).join('.')}`));
      li.append(rank, name);
      if (e.deck) {
        seen.deck = true;
        li.append(deckLine(e.deck, this.icon));
      }
      if (e.towers && e.towers.length > 0) {
        const stars = usesStars(e.version, e.deck);
        seen.towers = true;
        seen[stars ? 'stars' : 'levels'] = true;
        li.append(towerLine(e.towers, stars, this.icon));
      }
      li.append(meta);
      if (e.rank === mineRank) {
        li.classList.add('row--mine');
        name.append(node('em', '', '내 기록'));
        mineRow = li;
      }
      list.append(li);
    }
    this.body.replaceChildren(shown.length ? list : node('p', 'board__msg', `스프린트 ${SHORT_RUN} 이하에서 끝난 짧은 판만 있어요.`));
    // 짧은 판을 접었으면(또는 펼쳐 보는 중이면) 펼치기 · 접기 버튼 (순위 번호는 서버가 매긴 그대로라 접은 자리는 건너뛴다)
    if (data.view === 'all' && (hidden > 0 || (this.showShort && data.entries.some(isShortRun)))) {
      const b = node('button', 'link board__short', shortToggleText(hidden, this.showShort));
      b.type = 'button';
      b.setAttribute('aria-expanded', String(this.showShort));
      b.addEventListener('click', () => {
        this.showShort = !this.showShort;
        if (this.shownData) this.render(this.shownData, this.shownLate);
      });
      this.body.append(b);
    }
    this.body.append(node('p', 'board__legend', legendText(seen)));
    return mineRow;
  }
}
