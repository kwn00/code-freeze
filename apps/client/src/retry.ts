/**
 * 서버가 답하지 않을 때 언제 다시 시도할지 (4.2.1). DOM 을 쓰지 않는다 (net.ts · leaderboard.ts 가 함께 쓴다).
 *
 * 잠든 무료 서버는 깨는 데 보통 15초쯤 걸린다. 다시 시도하는 사이를 2배씩 늘리기만 하면, 서버가 켜진 뒤에도 많게는 10초를 더 기다린다.
 * 그래서 서버가 아예 답하지 않는 동안(깨는 중이거나 다시 뜨는 중)에는 2초마다 본다. 우리 서버가 거절했으면(JSON 429 등) 예전처럼 사이를 늘린다.
 */

/** 깨는 중일 때 다시 시도하는 사이. 서버의 세션 발급 제한(IP 당 초당 0.5개)보다 잦지 않게 */
export const WAKE_RETRY_MS = 2_000;
/** 이만큼 답이 없으면 깨는 중이 아니라고 보고 사이를 늘린다 */
export const WAKE_FOR_MS = 90_000;
const MAX_WAIT_MS = 10_000;
/** 앞단이 잠깐 깨우기를 미룰 때(429) 다시 시도하는 사이: 더 자주 물으면 미루는 시간이 길어질 수 있다 (4.3.1) */
export const LIMITED_RETRY_MS = 5_000;
/** 요청 하나가 이만큼 답이 없으면 그만두고 다시 (망이 바뀌어 멎은 요청을 붙들고 있지 않게. 깨는 중인 서버는 15초쯤 붙들었다가 답하기도 한다) */
export const REQUEST_CUT_MS = 30_000;

/** 다음 시도까지 기다릴 시간. n: 이어서 실패한 횟수(0부터), waited: 붙지 못한 채 지난 시간, silent: 서버가 아예 답하지 않았다, front: 앞단이 대신 답했으면 그 까닭 */
export function retryWait(n: number, waited: number, silent: boolean, front: Front | null = null): number {
  const grow = Math.min(MAX_WAIT_MS, 500 * 2 ** Math.min(n, 10));
  if (!silent) return grow;
  if (front === 'limited') return waited < WAKE_FOR_MS ? LIMITED_RETRY_MS : Math.max(LIMITED_RETRY_MS, grow);
  return waited < WAKE_FOR_MS ? Math.min(grow, WAKE_RETRY_MS) : grow;
}

/**
 * 우리 서버가 아니라 앞단(Render · Cloudflare)이 대신 답했나: 통신은 되는데 서버가 자고 있거나 다시 뜨는 중이다. 우리 서버의 오류는 늘 JSON 이다.
 * Render 는 서버가 자고 있어서 대신 답할 때 x-render-routing 에 hibernate-… 라고 적는다 (그때는 JSON 이어도 앞단의 답이다).
 * asleep: 502 · 503 · 52x. limited: 자는 서버에 요청이 몰렸다고 깨우기를 잠깐 미룬다 (429. 4.3.1: 운영에서 1분쯤 이어지는 것을 봤다)
 */
export type Front = 'asleep' | 'limited';
export function frontAnswer(res: { status: number; headers: { get(name: string): string | null } }): Front | null {
  const asleep = (res.headers.get('x-render-routing') ?? '').startsWith('hibernate');
  if (!asleep && (res.headers.get('content-type') ?? '').includes('json')) return null;
  return res.status === 429 ? 'limited' : res.status >= 500 ? 'asleep' : null;
}

/** 앞단이 답하는지 보는 데 이만큼까지 */
const FRONT_CUT_MS = 5_000;
/**
 * 요청이 답 없이 멎었을 때, 통신 탓인지 서버 탓인지 (4.3.1). 서버가 자고 있으면 앞단은 다른 요청을 붙들고만 있을 때가 있다
 * (운영에서 10분 넘게 그랬다). 그때도 화면을 찾는 요청(text/html)에는 바로 답한다: 답이 오면 통신은 되는 것이다.
 */
export async function askFront(): Promise<Front | null> {
  const cut = new AbortController();
  const timer = setTimeout(() => cut.abort(), FRONT_CUT_MS);
  try {
    return frontAnswer(await fetch('/', { cache: 'no-store', headers: { Accept: 'text/html' }, signal: cut.signal }));
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    cut.abort(); // 머리만 보면 된다: 안내 화면은 받지 않는다
  }
}

export interface AskOptions {
  /** 주면 서버가 답할 때까지 그만두지 않는다 (오프라인이어도). from: 언제부터 기다렸나. 밖에서 고치면 그때부터 다시 센다 */
  mark?: { from: number };
  /** 답하지 않을 때마다: 앞단은 답했으면 그 까닭 */
  onWait?: (front: Front | null) => void;
}

/** ms 를 기다린다. 다시 온라인이 되거나 그만두면 바로 끝난다 */
function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((done) => {
    const end = (): void => {
      window.clearTimeout(timer);
      window.removeEventListener('online', end);
      signal.removeEventListener('abort', end);
      done();
    };
    const timer = window.setTimeout(end, ms);
    window.addEventListener('online', end);
    signal.addEventListener('abort', end);
  });
}

/** 서버가 답할 때까지 묻는다: 깨는 중이면 2초마다 다시, 90초가 지나면 10초마다. mark 가 없으면 90초 동안 답이 없거나 오프라인일 때 오류. 그만두려면 signal */
export async function askServer(url: string, signal: AbortSignal, { mark, onWait }: AskOptions = {}): Promise<Response> {
  const clock = mark ?? { from: performance.now() };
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
    const front = res ? frontAnswer(res) : cut.signal.aborted ? await askFront() : null;
    if (res && !front) return res;
    if (signal.aborted) throw new DOMException('closed', 'AbortError');
    onWait?.(front);
    const waited = performance.now() - clock.from;
    if (!mark && (!navigator.onLine || waited >= WAKE_FOR_MS)) throw new Error('서버가 답하지 않아요.');
    await pause(waited >= WAKE_FOR_MS ? MAX_WAIT_MS : front === 'limited' ? LIMITED_RETRY_MS : WAKE_RETRY_MS, signal);
    if (signal.aborted) throw new DOMException('closed', 'AbortError');
  }
}
