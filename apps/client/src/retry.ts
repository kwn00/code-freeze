/**
 * 서버가 답하지 않을 때 언제 다시 시도할지 (4.2.1). DOM 을 쓰지 않는다 (net.ts · leaderboard.ts 가 함께 쓴다).
 *
 * 잠든 무료 서버는 깨는 데 보통 15초쯤 걸린다. 다시 시도하는 사이를 2배씩 늘리기만 하면, 서버가 켜진 뒤에도 많게는 10초를 더 기다린다.
 * 그래서 서버가 아예 답하지 않는 동안(깨는 중이거나 다시 뜨는 중)에는 2초마다 본다. 서버가 답은 했는데 거절했으면(429 등) 예전처럼 사이를 늘린다.
 */

/** 깨는 중일 때 다시 시도하는 사이. 서버의 세션 발급 제한(IP 당 초당 0.5개)보다 잦지 않게 */
export const WAKE_RETRY_MS = 2_000;
/** 이만큼 답이 없으면 깨는 중이 아니라고 보고 사이를 늘린다 */
export const WAKE_FOR_MS = 90_000;
const MAX_WAIT_MS = 10_000;
/** 요청 하나가 이만큼 답이 없으면 그만두고 다시 (망이 바뀌어 멎은 요청을 붙들고 있지 않게. 깨는 중인 서버는 15초쯤 붙들었다가 답하기도 한다) */
export const REQUEST_CUT_MS = 30_000;

/** 다음 시도까지 기다릴 시간. n: 이어서 실패한 횟수(0부터), waited: 붙지 못한 채 지난 시간, silent: 서버가 아예 답하지 않았다 */
export function retryWait(n: number, waited: number, silent: boolean): number {
  const grow = Math.min(MAX_WAIT_MS, 500 * 2 ** Math.min(n, 10));
  return silent && waited < WAKE_FOR_MS ? Math.min(grow, WAKE_RETRY_MS) : grow;
}

/** 우리 서버가 아니라 앞단(Render · Cloudflare)이 대신 답한 오류(502 · 503 · 52x): 서버가 자고 있거나 다시 뜨는 중이다. 우리 서버의 오류는 늘 JSON 이다 */
export function isSilent(res: { status: number; headers: { get(name: string): string | null } }): boolean {
  return res.status >= 500 && !(res.headers.get('content-type') ?? '').includes('json');
}

/** 서버가 답할 때까지 묻는다: 깨는 중이면 2초마다 다시. 오래 답이 없거나 오프라인이면 오류, 그만두려면 signal */
export async function askServer(url: string, signal: AbortSignal): Promise<Response> {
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
    if (!navigator.onLine || performance.now() - from >= WAKE_FOR_MS) throw new Error('서버가 답하지 않아요.');
    await new Promise((r) => setTimeout(r, WAKE_RETRY_MS));
    if (signal.aborted) throw new DOMException('closed', 'AbortError');
  }
}
