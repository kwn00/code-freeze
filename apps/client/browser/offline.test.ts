/**
 * 서비스 워커 (4.3.0. public/sw.js): 서버가 자고 있어도 한 번 와 본 브라우저에서는 타이틀이 뜬다.
 * 잘못되면 사용자의 브라우저에 남으므로, 자는 서버 · 느린 서버 · 새 버전 · 되돌린 버전 · 반쯤 올라간 배포를 흉내 내어 본다.
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { describe, test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { Page } from 'playwright-core';
import { APP_VERSION, LEADERBOARD_SEASON } from '@code-freeze/shared';
import { browser, settle, until } from './harness';

const DIST = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../dist');
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };
const CSP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

/** 지금 서버의 모습 */
interface Edge {
  /** awake 깨어 있음, 502 · 503 앞단이 대신 답함, 429 앞단이 깨우기를 미룸, hold 붙들고 답하지 않음 */
  mode: 'awake' | '502' | '503' | '429' | 'hold';
  /** 화면(/)의 답이 이만큼 늦는다 (ms) */
  slow: number;
  /** 화면에 넣을 표시 (버전마다 다르게) 와, 그 버전의 스크립트 이름 */
  mark: string;
  js: string | null;
  /** 우리 화면의 표시(X-App)를 붙인다 (4.2.1 까지의 서버에는 없다) */
  ours: boolean;
  /** 서버의 버전 */
  version: string;
  /** 화면(/)을 다른 주소로 보낸다 */
  moved: string | null;
  hits: string[];
}
async function edge(t: TestContext): Promise<{ e: Edge; base: string; wake: () => void }> {
  const e: Edge = { mode: 'awake', slow: 0, mark: 'v1', js: null, ours: true, version: APP_VERSION, moved: null, hits: [] };
  const held: (() => void)[] = [];
  const answer = (req: http.IncomingMessage, res: http.ServerResponse): void => {
    const url = new URL(req.url ?? '/', 'http://x').pathname;
    if (e.mode === '502' || e.mode === '503' || e.mode === '429') {
      res.writeHead(Number(e.mode), { 'Content-Type': 'text/html' });
      return void res.end(`<title>${e.mode}</title><h1>${e.mode}</h1>`);
    }
    if (e.mode === 'hold') return void held.push(() => answer(req, res));
    if (url === '/healthz' || url.startsWith('/api/')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return void res.end(JSON.stringify(url === '/api/mine' ? { season: LEADERBOARD_SEASON, name: new URL(req.url!, 'http://x').searchParams.get('name'), best: { main: 39 }, loading: false, version: e.version } : { ok: true, version: e.version }));
    }
    if (url === '/' && e.moved) {
      res.writeHead(302, { Location: e.moved });
      return void res.end();
    }
    const js = /src="(\/assets\/[^"]+\.js)"/.exec(readFileSync(path.join(DIST, 'index.html'), 'utf8'))![1]!;
    const file = path.join(DIST, url === e.js ? js : url === '/' ? 'index.html' : url);
    if (!existsSync(file) || !path.extname(file) || url === '/assets/gone.js') {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      return void res.end('{}');
    }
    const html = file.endsWith('index.html');
    const headers = { 'Content-Security-Policy': CSP, 'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'Cache-Control': /assets|fonts/.test(url) ? 'public, max-age=31536000, immutable' : 'no-cache', ...(html && e.ours ? { 'X-App': 'code-freeze' } : {}) };
    const body = html ? readFileSync(file, 'utf8').replace('<title>CODE FREEZE</title>', `<title>CODE FREEZE ${e.mark}</title>`).replace(js, e.js ?? js) : readFileSync(file);
    setTimeout(() => {
      res.writeHead(200, headers);
      res.end(body);
    }, html ? e.slow : 0);
  };
  const server = http.createServer((req, res) => {
    e.hits.push(new URL(req.url ?? '/', 'http://x').pathname);
    answer(req, res);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  // 실패해도 서버를 남기지 않는다 (남으면 검사가 끝나지 않는다)
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return {
    e,
    base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    wake: () => {
      e.mode = 'awake';
      for (const f of held.splice(0)) f();
    },
  };
}

/** 비동기 조건이 참이 될 때까지 (Playwright 의 waitForFunction 은 돌려준 Promise 를 기다리지 않고 참으로 친다) */
async function eventually(page: Page, ok: () => Promise<boolean>, ms = 6000): Promise<void> {
  for (const end = Date.now() + ms; !(await page.evaluate(ok)); ) {
    if (Date.now() > end) assert.fail(`기다려도 되지 않음: ${ok}`);
    await settle(30);
  }
}

/** 한 번 와 본 브라우저 (화면이 저장될 때까지) */
async function visited(t: TestContext, base: string): Promise<{ page: Page; errors: string[] }> {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  t.after(() => ctx.close());
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript((v) => {
    if (localStorage.getItem('cf-seen-version') === null) localStorage.setItem('cf-seen-version', v);
    localStorage.setItem('cf-coach', 'done');
    localStorage.setItem('cf-name', '손님');
  }, APP_VERSION);
  await page.goto(base);
  await eventually(page, async () => !!navigator.serviceWorker.controller && !!(await caches.match('/', { cacheName: 'cf-page' })));
  return { page, errors };
}
const title = (page: Page): Promise<string> => page.title();
const saved = (page: Page): Promise<string> => page.evaluate(async () => /<title>(.*)<\/title>/.exec((await (await caches.match('/', { cacheName: 'cf-page' }))?.text()) ?? '')?.[1] ?? '');

describe('서비스 워커', { concurrency: 4 }, () => {
  for (const mode of ['502', '503', '429', 'hold'] as const)
    test(`서버가 자고 있으면(${mode}) 저장해 둔 타이틀이 뜨고, 깨는 중이라고 알리다가 깨면 지운다`, async (t) => {
      const s = await edge(t);
      const { page, errors } = await visited(t, s.base);
      s.e.mode = mode;
      const at = Date.now();
      await page.goto(s.base, { waitUntil: 'commit' });
      await page.waitForSelector('#btn-start');
      assert.ok(Date.now() - at < (mode === 'hold' ? 6000 : 3000), `${Date.now() - at}ms`); // 실제로는 14초 · 바쁜 기계에서도 넉넉하게
      assert.equal(await title(page), 'CODE FREEZE v1');
      assert.ok(await page.evaluate(() => document.fonts.load('11px Galmuri11').then((f) => f.length > 0)), '글꼴도 저장해 두었다');
      await page.waitForFunction(() => document.getElementById('status-text')!.textContent!.includes('깨우는 중'));
      assert.equal(await page.textContent('#map-pick .map-pick__best'), '39', '내 최고도 남겨 둔 것으로');
      s.wake();
      await page.waitForFunction(() => document.getElementById('status-text')!.textContent === '');
      assert.deepEqual(errors, []);
    });

  test('앞단이 깨우기를 미루면(429) 서비스 워커는 더 뜸하게 다시 본다 (4.3.1)', async (t) => {
    const s = await edge(t);
    const { page } = await visited(t, s.base);
    const asked = async (mode: Edge['mode']): Promise<number> => {
      s.e.mode = mode;
      await page.goto(s.base, { waitUntil: 'commit' });
      s.e.hits.length = 0;
      await settle(7500);
      return s.e.hits.filter((p) => p === '/').length;
    };
    assert.equal(await asked('429'), 0); // 10초 뒤
    assert.ok((await asked('502')) >= 2); // 3초마다
    // 기다리다 여러 번 새로 고쳐도 하나만 돈다
    for (let k = 0; k < 3; k++) await page.goto(s.base, { waitUntil: 'commit' });
    const n = await asked('502');
    assert.ok(n >= 2 && n <= 3, `${n}번`);
  });

  test('깨어 있으면 늘 서버의 화면이다: 새 버전이 나오면 바로 새 화면, 저장한 것도 바뀐다', async (t) => {
    const s = await edge(t);
    const { page } = await visited(t, s.base);
    Object.assign(s.e, { mark: 'v2', js: '/assets/index-next.js' });
    await page.goto(s.base);
    assert.equal(await title(page), 'CODE FREEZE v2');
    await eventually(page, async () => !!(await caches.match('/assets/index-next.js', { cacheName: 'cf-page' })));
    // 바로 앞의 화면이 쓰던 파일까지만 남긴다 (끝없이 쌓이지 않는다)
    Object.assign(s.e, { mark: 'v3', js: '/assets/index-third.js' });
    await page.goto(s.base);
    await eventually(page, async () => (await (await caches.open('cf-page')).keys()).filter((r) => r.url.endsWith('.js')).map((r) => r.url.replace(/.*index-/, '')).sort().join() === 'next.js,third.js');
    s.e.mode = '502';
    await page.goto(s.base);
    assert.equal(await title(page), 'CODE FREEZE v3');
    await page.waitForSelector('#btn-start');
  });

  test('답이 느린 통신: 먼저 저장한 화면을 보이되, 늦게 온 새 화면을 저장해 다음에는 새것이다 (옛 화면에 갇히지 않는다)', async (t) => {
    const s = await edge(t);
    const { page } = await visited(t, s.base);
    Object.assign(s.e, { mark: 'v2', slow: 3500 });
    await page.goto(s.base);
    assert.equal(await title(page), 'CODE FREEZE v1');
    await eventually(page, async () => (await (await caches.match('/', { cacheName: 'cf-page' }))!.text()).includes('v2'));
    await page.goto(s.base);
    assert.equal(await title(page), 'CODE FREEZE v2');
  });

  test('502 로 들어온 뒤 서버가 깨면, 들어와 있는 동안 새 화면을 저장해 둔다', async (t) => {
    const s = await edge(t);
    const { page } = await visited(t, s.base);
    s.e.mode = '502';
    await page.goto(s.base);
    s.e.mark = 'v2';
    s.wake();
    await eventually(page, async () => (await (await caches.match('/', { cacheName: 'cf-page' }))!.text()).includes('v2'));
    assert.equal(await title(page), 'CODE FREEZE v1', '보고 있는 화면을 바꾸지는 않는다');
  });

  test('자는 동안 배포가 있었으면: 옛 화면이 먼저 뜨고, 서버가 깨면 시작하기 전에 한 번만 새 화면으로. 켜 둔 오늘의 빌드는 그대로', async (t) => {
    const s = await edge(t);
    const { page, errors } = await visited(t, s.base);
    s.e.mode = '502';
    await page.goto(s.base);
    assert.equal(await title(page), 'CODE FREEZE v1');
    await page.click('#btn-daily');
    let loads = 0;
    page.on('load', () => loads++);
    Object.assign(s.e, { mark: 'v2', version: '99.0.0' });
    s.wake();
    await page.waitForFunction(() => document.title === 'CODE FREEZE v2');
    await page.waitForFunction(() => document.getElementById('btn-daily')?.getAttribute('aria-pressed') === 'true');
    await settle(3000);
    assert.equal(loads, 1, '되풀이되지 않는다');
    assert.deepEqual(errors, []);
  });

  test('느린 통신에서 새 버전이면: 기다리는 사이에 저장한 새 화면으로 간다 (옛 화면으로 되돌아가지 않는다)', async (t) => {
    const s = await edge(t);
    const { page, errors } = await visited(t, s.base);
    Object.assign(s.e, { mark: 'v2', js: '/assets/index-next.js', version: '99.0.0', slow: 3200 });
    await page.goto(s.base);
    await page.waitForFunction(() => document.title === 'CODE FREEZE v2', null, { timeout: 12_000 });
    await page.waitForSelector('#btn-start:not([disabled])');
    assert.deepEqual(errors, []);
  });

  test('스스로 새로 고쳐도 적어 둔 닉네임과 골라 둔 것이 남는다. 순위표나 새 소식을 읽는 중에는 새로 고치지 않는다', async (t) => {
    const s = await edge(t);
    const { page } = await visited(t, s.base);
    s.e.mode = '502';
    await page.goto(s.base);
    await page.fill('#name-input', '새이름');
    await page.click('#btn-daily');
    await page.click('#map-pick button:not(.is-on)');
    await page.click('#btn-version');
    const picked = (): Promise<string> => page.evaluate(() => [...document.querySelectorAll('#map-pick .is-on, #deck-pick .is-on')].map((e) => e.textContent).join());
    const was = await picked();
    Object.assign(s.e, { mark: 'v2', version: '99.0.0' });
    s.e.hits.length = 0;
    s.wake();
    await until('새 서버가 답함', () => s.e.hits.includes('/api/mine'), 8000);
    await settle(800);
    assert.equal(await title(page), 'CODE FREEZE v1', '읽는 중');
    await page.click('#btn-news-close');
    await page.reload(); // 손으로 새로 고쳐도 새 화면이다
    await page.waitForFunction(() => document.title === 'CODE FREEZE v2');
    await settle(800);

    // 읽는 중이 아니면
    s.e.mode = '502';
    s.e.version = APP_VERSION;
    await page.evaluate(() => sessionStorage.clear());
    await page.goto(s.base);
    await page.fill('#name-input', '새이름');
    await page.click('#btn-daily');
    await page.click('#map-pick button:not(.is-on)');
    assert.equal(await picked(), was);
    Object.assign(s.e, { mark: 'v3', version: '99.0.0' });
    s.wake();
    await page.waitForFunction(() => document.title === 'CODE FREEZE v3');
    await page.waitForFunction(() => (document.getElementById('name-input') as HTMLInputElement | null)?.value === '새이름');
    assert.equal(await picked(), was);
  });

  test('닉네임을 적는 중에는 새로 고치지 않는다', async (t) => {
    const s = await edge(t);
    const { page } = await visited(t, s.base);
    s.e.mode = '502';
    await page.goto(s.base);
    await page.fill('#name-input', '적는 중');
    Object.assign(s.e, { mark: 'v2', version: '99.0.0' });
    s.e.hits.length = 0;
    s.wake();
    await until('새 서버가 답함', () => s.e.hits.includes('/api/mine'), 8000);
    await settle(1000);
    assert.equal(await page.inputValue('#name-input'), '적는 중');
    assert.equal(await title(page), 'CODE FREEZE v1');
  });

  test('주소를 옮기면 따라간다 (다른 곳으로도, 같은 곳의 다른 길로도)', async (t) => {
    const s = await edge(t);
    const other = await edge(t);
    other.e.mark = '새 집';
    const { page } = await visited(t, s.base);
    s.e.moved = `${other.base}/`;
    await page.goto(s.base);
    assert.equal(await title(page), 'CODE FREEZE 새 집');
    s.e.moved = '/healthz';
    await page.goto(s.base);
    assert.ok(page.url().endsWith('/healthz'));
  });

  test('브라우저의 저장소가 고장 나도 서버가 멀쩡하면 화면은 뜬다', async (t) => {
    const s = await edge(t);
    const { page } = await visited(t, s.base);
    const [sw] = page.context().serviceWorkers();
    await sw!.evaluate(() => void (caches.match = () => Promise.reject(new Error('고장'))));
    await page.goto(s.base);
    await page.waitForSelector('#btn-start:not([disabled])');
    assert.equal(await title(page), 'CODE FREEZE v1');
  });

  test('반쯤 올라간 배포(스크립트가 없음)는 저장하지 않는다: 자는 동안에는 앞의 온전한 화면이 뜬다', async (t) => {
    const s = await edge(t);
    const { page } = await visited(t, s.base);
    Object.assign(s.e, { mark: 'v2', js: '/assets/gone.js' });
    await page.goto(s.base);
    await settle(500);
    assert.equal(await saved(page), 'CODE FREEZE v1');
    s.e.mode = '502';
    await page.goto(s.base);
    await page.waitForSelector('#btn-start:not([disabled])');
    assert.equal(await title(page), 'CODE FREEZE v1');
  });

  test('되돌린 서버(X-App 없음): 그 화면을 그대로 보이고, 저장한 것을 지우고 물러난다', async (t) => {
    const s = await edge(t);
    const { page } = await visited(t, s.base);
    Object.assign(s.e, { mark: 'old', ours: false });
    // 예전 버전의 화면은 서비스 워커를 등록하지 않는다
    await page.route('**/sw.js', (r) => r.abort());
    await page.addInitScript(() => (navigator.serviceWorker.register = () => Promise.reject(new Error('없음'))));
    await page.goto(s.base);
    assert.equal(await title(page), 'CODE FREEZE old');
    await eventually(page, async () => !(await caches.has('cf-page')) && (await navigator.serviceWorker.getRegistrations()).length === 0);
    s.e.mode = '502';
    await page.goto(s.base);
    assert.equal(await title(page), '502');
  });

  test('화면(/)이 아닌 주소와 API 는 건드리지 않고, 처음 온 사람에게는 아무것도 달라지지 않는다', async (t) => {
    const s = await edge(t);
    const { page } = await visited(t, s.base);
    s.e.mode = '502';
    for (const p of ['/healthz', '/api/leaderboard']) {
      await page.goto(s.base + p);
      assert.equal(await title(page), '502', p);
    }
    const fresh = await browser.newContext();
    const first = await fresh.newPage();
    await first.goto(s.base);
    assert.equal(await title(first), '502');
    await fresh.close();
  });
});
