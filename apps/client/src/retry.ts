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
  if (!silent || waited >= WAKE_FOR_MS) return grow;
  return front === 'limited' ? LIMITED_RETRY_MS : Math.min(grow, WAKE_RETRY_MS);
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

/** 서버가 답할 때까지 묻는다: 깨는 중이면 2초마다 다시. forMs 동안 답이 없거나 오프라인이면 오류, 그만두려면 signal. 답하지 않을 때마다 onWait (앞단은 답했으면 그 까닭) */
export async function askServer(url: string, signal: AbortSignal, { forMs = WAKE_FOR_MS, onWait }: { forMs?: number; onWait?: (front: Front | null) => void } = {}): Promise<Response> {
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
    const front = res && frontAnswer(res);
    if (res && !front) return res;
    onWait?.(front);
    const waited = performance.now() - from;
    if (!navigator.onLine || waited >= forMs) throw new Error('서버가 답하지 않아요.');
    await new Promise((r) => setTimeout(r, waited >= WAKE_FOR_MS ? MAX_WAIT_MS : front === 'limited' ? LIMITED_RETRY_MS : WAKE_RETRY_MS));
    if (signal.aborted) throw new DOMException('closed', 'AbortError');
  }
}
