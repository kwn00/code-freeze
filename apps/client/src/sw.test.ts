/** 서비스 워커(public/sw.js)가 자는 서버를 언제 다시 보는지. 가짜 시계로 돌린다 (진짜 브라우저로 보는 것은 browser/offline.test.ts) */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

type Answer = 200 | 429 | 502 | 'hold';
const HTML = '<script src="/assets/a.js"></script>';

/** 화면을 저장해 둔 브라우저. at(초)에 서버가 answer 로 답한다 */
function worker(answer: (at: number) => Answer) {
  let now = 0;
  let nth = 0;
  const timers: { at: number; nth: number; run: () => void }[] = [];
  const asks: number[] = [];
  const kept: number[] = [];
  const handlers: Record<string, (ev: unknown) => void> = {};
  const headers = (h: Record<string, string>) => ({ get: (k: string) => h[k.toLowerCase()] ?? null });
  const page = (): object => ({ ok: true, status: 200, headers: headers({ 'content-type': 'text/html', 'x-app': 'code-freeze' }), text: async () => HTML, clone: page });
  const cache = { match: async () => page(), put: async (url: string) => void (url === '/' && kept.push(now / 1000)), keys: async () => [] };
  const ctx = vm.createContext({
    URL,
    Date: { now: () => 1e12 + now },
    setTimeout: (run: () => void, ms: number) => void timers.push({ at: now + ms, nth: nth++, run }),
    caches: { match: async () => page(), open: async () => cache, delete: async () => true },
    self: { location: { origin: 'http://x' }, addEventListener: (k: string, f: (ev: unknown) => void) => (handlers[k] = f), registration: { unregister: async () => true } },
    fetch: async (url: string) => {
      if (url !== '/') return page();
      asks.push(now / 1000);
      const a = answer(now / 1000);
      if (a === 'hold') return new Promise(() => {});
      return a === 200 ? page() : { ok: false, status: a, headers: headers({}) };
    },
  });
  vm.runInContext(readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8'), ctx);
  const rest = (): Promise<void> => new Promise((r) => setImmediate(r));
  return {
    asks,
    kept,
    /** 화면을 연다 */
    visit: async (): Promise<void> => {
      handlers.fetch!({ request: { method: 'GET', mode: 'navigate', url: 'http://x/' }, respondWith: () => {}, waitUntil: () => {} });
      await rest();
    },
    /** at(초)까지 시계를 감는다 */
    until: async (at: number): Promise<void> => {
      for (;;) {
        await rest();
        const next = timers.filter((t) => t.at <= at * 1000).sort((a, b) => a.at - b.at || a.nth - b.nth)[0];
        if (!next) break;
        timers.splice(timers.indexOf(next), 1);
        now = next.at;
        next.run();
      }
      now = at * 1000;
    },
  };
}

test('자는 동안 3초마다 60초까지 다시 보고, 깨면 새 화면을 저장하고 끝낸다', async () => {
  const w = worker((at) => (at < 40 ? 502 : 200));
  await w.visit();
  await w.until(200);
  assert.deepEqual(w.asks, [0, 3, 6, 9, 12, 15, 18, 21, 24, 27, 30, 33, 36, 39, 42]);
  assert.deepEqual(w.kept, [42]);
  const never = worker(() => 502);
  await never.visit();
  await never.until(300);
  assert.equal(never.asks.at(-1), 60);
});

test('앞단이 깨우기를 미루면(429) 10초마다: 처음 답이든, 다시 보다가 받은 답이든', async () => {
  const w = worker((at) => (at < 15 || at >= 30 ? 429 : 502));
  await w.visit();
  await w.until(55);
  assert.deepEqual(w.asks, [0, 10, 20, 23, 26, 29, 32, 42, 52]);
});

test('기다리다 새로 고쳐도 하나만 돌고, 마지막으로 연 때부터 60초까지 본다. 끝난 뒤에는 다시 돈다', async () => {
  const w = worker(() => 502);
  await w.visit();
  for (const at of [10, 11, 12.5, 40]) {
    await w.until(at);
    await w.visit();
  }
  await w.until(300);
  assert.deepEqual(w.asks.filter((at) => ![0, 10, 11, 12.5, 40].includes(at)), Array.from({ length: 34 }, (_, k) => 3 * (k + 1)));
  await w.visit();
  await w.until(310);
  assert.deepEqual(w.asks.slice(-4), [300, 303, 306, 309]);
});

test('요청 하나가 끝내 답이 없어도 30초 뒤 이어서 본다', async () => {
  const w = worker((at) => (at === 3 ? 'hold' : at < 40 ? 502 : 200));
  await w.visit();
  await w.until(100);
  assert.deepEqual(w.asks, [0, 3, 36, 39, 42]);
  assert.deepEqual(w.kept, [42]);
});
