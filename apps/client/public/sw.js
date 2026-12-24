/**
 * 서비스 워커 (4.3.0): 서버가 자고 있어도 한 번 와 본 브라우저에서는 타이틀이 바로 뜨게 한다.
 *
 * 무료 서버는 15분 쉬면 잠든다. 그때 들어오면 Render 가 게임 대신 "Application loading" 이나 502 를 보여 주고, 게임이 뜨기까지 14초쯤 걸렸다.
 *
 * - 화면(/)은 늘 서버가 먼저다. 서버가 제때 답하면 그것을 보이고 저장한다. 자고 있거나(502 · 503 등) 답이 늦을 때만 저장해 둔 화면을 보인다.
 *   옮긴 주소로 보내는 답과 403(앞단의 확인 화면)은 그대로 보인다.
 * - 그렇게 보인 옛 화면은, 서버가 깬 뒤 버전이 다르면 타이틀에서 한 번 스스로 새로 고친다 (main.ts).
 * - 늦게 온 답도 버리지 않고 저장한다: 버리면 느린 통신에서는 새 버전이 나와도 옛 화면에 갇힌다.
 * - /api, /ws, /healthz 등 나머지는 건드리지 않는다. 판과 기록은 늘 서버의 것이다.
 *
 * 끄는 법: 이 파일을 지우는 것으로는 꺼지지 않는다 (이미 깔린 것은 남는다). 우리 화면의 답에 붙는 X-App 머리(apps/server/src/index.ts)를 빼면
 * 다음에 들어올 때 스스로 저장한 것을 지우고 물러난다. 4.2.1 이전으로 되돌린 서버도 이 머리가 없으므로 같다. main.ts 의 등록도 함께 뺀다.
 */
const CACHE = 'cf-page';
/** 서버가 깨어 있으면 0.5초쯤이면 답한다. 이만큼 답이 없으면 저장한 화면을 먼저 보인다 */
const WAIT_MS = 2500;
/** 자는 서버를 깨우며 다시 보는 사이와, 언제까지 보는지. 앞단이 요청이 몰렸다고 깨우기를 미루면(429) 더 뜸하게 (4.3.1) */
const WAKE_MS = 3000;
const LIMITED_MS = 10_000;
const WAKE_FOR_MS = 60_000;
/** 화면이 뜨는 데 드는 것 가운데 이름에 해시가 없는 것. 한 번 저장하면 다시 받지 않는다: 파일을 바꾸면 이름도 바꾼다 */
const EXTRA = ['/fonts/Galmuri11.woff2'];

/** 저장한 것. 저장소가 고장 났으면 없는 것으로 (여기서 던지면 서버가 멀쩡해도 화면이 뜨지 않는다) */
const find = (url) => caches.match(url, { cacheName: CACHE }).catch(() => undefined);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Render 는 화면을 찾는 요청(text/html)에는 자고 있다고 바로 답하고, 다른 요청은 깰 때까지 붙들어 둔다 */
const fetchPage = () => fetch('/', { cache: 'no-store', redirect: 'manual', headers: { Accept: 'text/html' } });
const isPage = (res) => res.ok && (res.headers.get('content-type') || '').includes('text/html');
/** 자고 있는 것이 아니라 사람이 보아야 하는 답: 다른 주소로 옮겼거나(브라우저가 따라간다), 앞단이 사람인지 확인한다 */
const mustShow = (res) => res.type === 'opaqueredirect' || res.status === 403;
const isOurs = (res) => res.headers.get('x-app') === 'code-freeze';

/** 그 화면이 쓰는 파일들 */
const filesOf = (html) => [...new Set([...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]))].concat(EXTRA);

/** 화면과 그 화면이 쓰는 파일을 모두 받은 뒤에만 바꿔 넣는다 (반쯤 바뀐 화면이 남지 않게) */
async function keep(res) {
  const html = await res.clone().text();
  const files = filesOf(html);
  const cache = await caches.open(CACHE);
  await Promise.all(
    files.map(async (url) => {
      if (await cache.match(url)) return;
      const got = await fetch(url);
      // 없는 파일에 화면(index.html)을 돌려주는 서버도 있다: 그것을 스크립트로 저장하지 않는다
      if (!got.ok || (got.headers.get('content-type') || '').includes('text/html')) throw new Error(`받지 못함: ${url}`);
      await cache.put(url, got);
    }),
  );
  // 바로 앞의 화면이 쓰던 파일은 남긴다: 지금 막 그 화면을 보이고 있을 수 있다 (지우면 스크립트 없는 화면이 된다)
  const old = filesOf((await (await cache.match('/'))?.text()) ?? '');
  await cache.put('/', res);
  for (const req of await cache.keys()) {
    const path = new URL(req.url).pathname;
    if (path !== '/' && !files.includes(path) && !old.includes(path)) await cache.delete(req);
  }
}

/** 물러난다: 저장한 것을 지우고 등록을 푼다 */
async function leave() {
  await caches.delete(CACHE);
  await self.registration.unregister();
}

const settle = (res) => (isOurs(res) ? keep(res) : leave());

/** 실패했거나, 망이 바뀌어 멎은 것을 붙들고 있지 않게: 이만큼 지나면 null */
const CUT_MS = 30_000;
const soon = (p) => Promise.race([p.catch(() => null), sleep(CUT_MS).then(() => null)]);
/** 언제까지 다시 보는지. 0 이면 보고 있지 않다 */
let wakeUntil = 0;
/**
 * 깰 때까지 다시 본다 (첫 요청에 502 가 나면 그 요청은 서버를 깨우지 못했을 수 있다). 깨면 새 화면을 저장한다.
 * 기다리다 새로 고쳐도 하나만 돈다: 시간만 늘린다 (4.3.1. 쌓이면 자는 서버에 요청이 몰린다)
 */
async function wake(limited) {
  const running = wakeUntil > 0;
  wakeUntil = Date.now() + WAKE_FOR_MS;
  if (running) return;
  try {
    for (let wait = limited ? LIMITED_MS : WAKE_MS; Date.now() < wakeUntil; ) {
      await sleep(wait);
      const res = await soon(fetchPage());
      if (res && isPage(res)) return await soon(settle(res));
      wait = res && res.status === 429 ? LIMITED_MS : WAKE_MS;
    }
  } finally {
    wakeUntil = 0;
  }
}

async function page(ev) {
  const saved = await find('/');
  // 저장한 것이 없으면 (지워졌거나 처음) 브라우저가 하던 대로 두고, 뒤에서 저장해 둔다
  if (!saved) {
    ev.waitUntil(wakeNow());
    return fetch(ev.request);
  }
  let limited = false;
  const answer = fetchPage().then(
    (res) => {
      if (mustShow(res)) return res;
      limited = res.status === 429;
      if (!isPage(res)) return null;
      ev.waitUntil(settle(res.clone()).catch(() => {}));
      return res;
    },
    () => null,
  );
  ev.waitUntil(answer.then((res) => (res ? undefined : wake(limited))));
  // 기다리는 사이에 새 화면을 저장했을 수 있다: 그것을 보인다
  return (await Promise.race([answer, sleep(WAIT_MS)])) || (await find('/')) || saved;
}

async function wakeNow() {
  const res = await fetchPage().catch(() => null);
  if (res && isPage(res)) await settle(res).catch(() => {});
}

self.addEventListener('install', (ev) => {
  self.skipWaiting();
  ev.waitUntil(wakeNow());
});
self.addEventListener('activate', (ev) => ev.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (ev) => {
  const req = ev.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (req.mode === 'navigate') {
    if (url.pathname === '/') ev.respondWith(page(ev));
    return;
  }
  if (url.pathname.startsWith('/assets/') || EXTRA.includes(url.pathname)) ev.respondWith(find(url.pathname).then((hit) => hit || fetch(req)));
});
