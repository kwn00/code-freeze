/**
 * 서버 연결. 세션 토큰을 받고(POST /api/session) WebSocket 으로 붙는다.
 * 끊기면 스스로 다시 붙는다: 이어받기 키(서버가 준 비밀 값)를 이 탭의 sessionStorage 에 두고, 다시 붙을 때 보낸다.
 * 서버가 보낸 값은 protocol.ts 의 모양대로 왔다고 믿지 않고, 화면에 쓰기 전에 main.ts 에서 확인한다.
 */
import { DEFAULT_DECK, DEFAULT_MAP, PROTOCOL_VERSION, deckIndexOf, type ClientMsg, type MapId, type ServerMsg, type TowerId } from '@code-freeze/shared';
import { REQUEST_CUT_MS, askFront, frontAnswer, retryWait, type Front } from './retry';

const RESUME_KEY = 'cf-resume';
/** 세션 요청에 이만큼 답이 없으면 앞단이 답하는지 본다 */
const PEEK_MS = 12_000;
/** 다시 붙지 않는 오류 (사용자가 새로고침하거나 다른 창에서 하는 중) */
const FATAL = new Set(['version_mismatch', 'replaced', 'server_full', 'bad_message', 'rate_limited']);

export type NetStatus = 'connecting' | 'online' | 'offline';

function storage(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

export class Net {
  private ws: WebSocket | null = null;
  private retry = 0;
  /** 마지막 실패가 서버가 답하지 않은 것이었나 */
  private silent = false;
  /** 마지막 시도에 서버의 앞단(Render)이 대신 답했으면 그 까닭: 통신은 되는데 서버가 자고 있다 (4.3.1) */
  front: Front | null = null;
  /** 앞단이 답한 뒤로, 우리 서버의 세션을 받고도 붙지 못한 횟수: 거듭되면 서버는 깨어 있고 통신(막힌 WebSocket 등) 탓이다 */
  private closes = 0;
  private stopped = false;
  private timer = 0;
  private name = '';
  onMessage: (m: ServerMsg) => void = () => {};
  /** waited: 'connecting' 일 때 붙지 못한 채 지난 시간 (ms. 마지막으로 붙어 있던 때 또는 연결을 시작한 때부터) */
  onStatus: (s: NetStatus, why?: string, waited?: number) => void = () => {};
  /** 붙지 못한 채 기다리기 시작한 때 (performance.now. 붙어 있으면 null) */
  private since: number | null = null;
  /** 다시 시도를 기다리는 중 (nudge 가 앞당긴다) */
  private waiting = false;

  get resumeKey(): string | null {
    return storage()?.getItem(RESUME_KEY) ?? null;
  }
  set resumeKey(v: string | null) {
    const s = storage();
    if (!s) return;
    try {
      if (v) s.setItem(RESUME_KEY, v);
      else s.removeItem(RESUME_KEY);
    } catch {
      /* 무시 */
    }
  }

  /** 새 판의 맵 (이어 하기에서는 보내지 않는다: 이어 하는 판의 맵 그대로) */
  private map: MapId = DEFAULT_MAP;
  /** 새 판의 package.json (3.0.0. 이어 하기에서는 보내지 않는다: 이어 하는 판의 것 그대로) */
  private deck: readonly TowerId[] = DEFAULT_DECK;

  /** was: 시작을 누르기 전부터 서버의 답을 기다리고 있었으면 언제부터, 앞단은 답했는지 (이어서 센다) */
  start(name: string, map: MapId = DEFAULT_MAP, deck: readonly TowerId[] = DEFAULT_DECK, was: { from: number; front: Front | null } | null = null): void {
    this.name = name;
    this.since = was?.from ?? null;
    this.front = was?.front ?? null;
    this.retry = 0;
    this.map = map;
    this.deck = [...deck];
    this.stopped = false;
    void this.open();
  }

  /**
   * 다음에 새 판을 만들 때의 맵. 이어 하기가 실패해 새 판이 될 때 쓴다.
   * main.ts 가 늘 맞춰 둔다: 연결을 기다리는 동안 타이틀에서 바꾼 맵, 다시 하기에서 고른 맵, 서버 상태가 알려 준 지금 판의 맵
   */
  useMap(map: MapId): void {
    this.map = map;
  }

  /** 다음에 새 판을 만들 때의 package.json (useMap 과 같은 때에 맞춰 둔다) */
  useDeck(deck: readonly TowerId[]): void {
    this.deck = [...deck];
  }

  /** 새 판: 맵과 package.json 을 함께 보낸다. 연결이 끊겨 이어 하기에 실패해 새 판을 만들 때도 이것으로 */
  restart(map: MapId, deck: readonly TowerId[]): void {
    this.useMap(map);
    this.useDeck(deck);
    this.send({ t: 'restart', map, deck: deckIndexOf(deck) });
  }

  send(m: ClientMsg): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
  }

  /** 붙지 못한 채 지난 시간 (붙어 있으면 0) */
  get waited(): number {
    return this.since === null ? 0 : performance.now() - this.since;
  }

  /**
   * 브라우저가 다시 온라인이 되었다: 다시 시도를 기다리는 중이면 바로 시도한다 (최대 10초를 기다리지 않게).
   * 시도하는 중이거나 붙어 있으면 아무것도 하지 않는다
   */
  nudge(): void {
    if (this.stopped || !this.waiting) return;
    window.clearTimeout(this.timer);
    this.waiting = false;
    void this.open();
  }

  /** 기다린 시간을 지금부터 다시 센다: 오프라인이거나 화면이 멈춰 있던 시간은 서버가 늦은 것이 아니다 (4.3.1) */
  recount(): void {
    if (this.since === null) return;
    this.since = performance.now();
    this.front = null;
    this.retry = 0;
  }

  private status(s: NetStatus, why?: string): void {
    if (s === 'online') this.since = null;
    else if (this.since === null) this.since = performance.now();
    this.onStatus(s, why, this.waited);
  }

  private async open(): Promise<void> {
    this.status('connecting');
    let token: string;
    /** 서버가 아예 답하지 않았다 (자고 있거나 다시 뜨는 중, 또는 통신 문제) */
    let silent = true;
    let front: Front | null = null;
    const cut = new AbortController();
    const timer = window.setTimeout(() => cut.abort(), REQUEST_CUT_MS);
    // 답이 늦으면 통신 탓을 하기 전에 (netmsg.ts DROP_MS) 앞단이 답하는지 본다
    const peek = window.setTimeout(() => void askFront().then((f) => (this.front = (open && f) || this.front)), PEEK_MS);
    let open = true;
    try {
      const res = await fetch('/api/session', { method: 'POST', signal: cut.signal });
      front = frontAnswer(res);
      silent = front !== null;
      if (!res.ok) throw new Error(`session ${res.status}`);
      const body = (await res.json()) as { token?: unknown };
      if (typeof body.token !== 'string') throw new Error('session');
      token = body.token;
    } catch {
      if (cut.signal.aborted) front = await askFront(); // 답 없이 멎었다: 서버가 늦은 것인지 통신이 끊긴 것인지
      return this.later(silent, front);
    } finally {
      open = false;
      window.clearTimeout(timer);
      window.clearTimeout(peek);
    }
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${location.host}/ws`);
    this.ws = ws;
    // 붙다가 멎으면 끊고 다시 (요청과 같다)
    const stuck = window.setTimeout(() => {
      if (this.ws !== ws) return;
      this.ws = null;
      ws.onmessage = null;
      ws.close();
      this.later(true);
    }, REQUEST_CUT_MS);
    ws.onopen = () => {
      const resume = this.resumeKey;
      const hello: ClientMsg = { t: 'hello', v: PROTOCOL_VERSION, token, name: this.name, ...(resume ? { resume } : { map: this.map, deck: deckIndexOf(this.deck) }) };
      ws.send(JSON.stringify(hello));
    };
    ws.onmessage = (ev) => {
      if (typeof ev.data !== 'string' || ev.data.length > 1_000_000) return;
      let m: ServerMsg;
      try {
        m = JSON.parse(ev.data) as ServerMsg;
      } catch {
        return;
      }
      if (m.t === 'welcome') {
        window.clearTimeout(stuck);
        this.retry = 0;
        this.front = null;
        this.closes = 0;
        this.resumeKey = typeof m.resume === 'string' ? m.resume : null;
        this.status('online');
      }
      if (m.t === 'error') {
        if (m.code === 'resume_failed') {
          this.resumeKey = null; // 다음 시도는 새 판으로
          this.retry = 0; // 서버는 깨어 있다: 바로 (서버가 자는 동안 사라진 판의 키를 들고 다시 온 사람)
        }
        if (FATAL.has(m.code)) {
          this.stopped = true;
          this.status('offline', m.message);
        }
      }
      this.onMessage(m);
    };
    ws.onclose = () => {
      window.clearTimeout(stuck);
      if (this.ws !== ws) return;
      this.ws = null;
      // 막 깬 서버가 한두 번 닫은 것(판이 사라진 이어 하기 등)으로 바로 통신 탓을 하지는 않는다
      if (++this.closes > 2) this.front = null;
      if (!this.stopped) this.later(false, this.front);
    };
  }

  private later(silent = false, front: Front | null = null): void {
    if (this.stopped) return;
    this.front = front;
    if (silent) this.closes = 0;
    this.status('connecting');
    // 깨는 동안 센 횟수로 거절당한 것까지 오래 기다리지 않게: 서버가 답하기 시작하면 처음부터 센다
    if (!silent && this.silent) this.retry = 0;
    this.silent = silent;
    const wait = retryWait(this.retry++, this.waited, silent, front);
    window.clearTimeout(this.timer);
    this.waiting = true;
    this.timer = window.setTimeout(() => {
      this.waiting = false;
      void this.open();
    }, wait);
  }
}
