/**
 * 브라우저 화면 검사의 공통 부분: `npm run build` 한 apps/client/dist 를 띄우고, WebSocket 을 가로채 서버의 Game(판)을 이 프로세스에서 바로 돌린다.
 *
 * - 서버를 띄우지 않는다. DB 도 운영 서버도 쓰지 않는다. ★ · SP 를 원하는 대로 놓을 수 있고, 화면이 보낸 의도는 진짜 판이 처리한다.
 * - `npm test` 에는 들어 있지 않다 (브라우저가 있어야 한다). `npm run test:browser` 로 돌린다.
 * - 브라우저: 기본은 Playwright 가 아는 Chromium, BROWSER_CHANNEL=chrome 이면 깔려 있는 Chrome (GitHub Actions).
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { after, before } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page, type WebSocketRoute } from 'playwright-core';
import { APP_VERSION, COLS, PROTOCOL_VERSION, ROWS, SNAPSHOT_HZ, TICK_HZ, TILE, deckOfIndex, parseClientMsg, type ServerMsg, type State, type TowerId } from '@code-freeze/shared';
import { Game, type Recorder } from '../../server/src/game';
import { issueSession } from '../../server/src/security';

const DIST = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../dist');
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };

export type Size = readonly [number, number];
/** 세로 폰 · 가로 폰 · 태블릿 · 데스크톱 (CSS 픽셀) */
export const SIZES: readonly (readonly [number, number])[] = [
  [320, 568],
  [344, 740],
  [360, 740],
  [375, 667],
  [390, 844],
  [412, 915],
  [430, 932],
  [540, 960],
  [568, 320],
  [640, 360],
  [667, 375],
  [740, 360],
  [844, 390],
  [932, 430],
  [768, 1024],
  [1024, 768],
  [1280, 800],
  [1920, 1080],
];

export let browser: Browser;
let server: http.Server;
let base = '';

before(async () => {
  assert.ok(existsSync(path.join(DIST, 'index.html')), 'apps/client/dist 가 없다: 먼저 npm run build');
  server = http.createServer((req, res) => {
    const file = path.join(DIST, path.normalize(new URL(req.url ?? '/', 'http://x').pathname));
    const real = file.startsWith(DIST + path.sep) && existsSync(file) && path.extname(file) ? file : path.join(DIST, 'index.html');
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(real)] ?? 'application/octet-stream' });
    res.end(readFileSync(real));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  browser = await chromium.launch(process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {});
});
after(async () => {
  await browser?.close();
  server?.close();
});

export interface Options {
  deck?: readonly TowerId[];
  /** 이 브라우저에 남아 있는 값 (기본: 새 소식은 봤고 첫 판 안내는 끝났다. null 이면 그 값 없이) */
  storage?: Record<string, string | null>;
  touch?: boolean;
  /** 왕복 시간 (ms). 답이 오기 전에 누르는 일을 흉내 낸다 */
  rtt?: number;
  /** 페이지의 시계를 손으로 돌린다 (page.clock) */
  clock?: boolean;
  /** 판이 끝나면 돌려줄 순위 (기본: 순위표에 오르지 못한 판) */
  record?: Recorder;
  /** n 번째(0부터) WebSocket 을 어떻게: 바로 끊거나, 붙들고 답하지 않는다 (기본: 판에 잇는다) */
  sockets?: (n: number) => 'ok' | 'close' | 'hold';
  /** 새 판의 hello 에 판 대신 돌려줄 답 (n: 0부터). undefined 면 판을 만든다 */
  hello?: (n: number) => ServerMsg | undefined;
}

export interface Session {
  page: Page;
  /** 서버의 판 (이어 하기에 실패하면 새 판). 상태를 고친 뒤에는 sync() */
  readonly game: Game;
  sync: () => Promise<void>;
  errors: string[];
  /** 연결을 끊는다. 다시 붙을 수 있을 때까지 붙지 못하고, lost 면 서버가 판을 잃어 이어 하지 못한다 */
  drop: (lost?: boolean) => Promise<void>;
  reconnect: () => void;
  close: () => Promise<void>;
}

/** 판이 상태를 꼭 한 번 보내게: 웨이브 중에는 몇 틱에 한 번만 보낸다 (진짜 서버는 틱이 늘 돈다) */
function flush(g: Game): void {
  for (let i = 0; i < TICK_HZ / SNAPSHOT_HZ; i++) g.tick();
}

/** 타이틀 화면까지 */
export async function open(size: Size, opts: Options = {}): Promise<Omit<Session, 'game'> & { game: () => Game | null; sessions: () => number; sleep: () => void }> {
  const ctx = await browser.newContext({ viewport: { width: size[0], height: size[1] }, hasTouch: opts.touch === true, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  if (opts.clock) await page.clock.install();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // tsx(esbuild)는 함수에 이름을 붙이는 __name 을 끼워 넣는다: 브라우저로 보낸 함수에서도 쓸 수 있게
  await page.addInitScript('globalThis.__name = (f) => f');
  await page.addInitScript(
    (items) => {
      for (const [k, v] of Object.entries(items)) if (v !== null && localStorage.getItem(k) === null) localStorage.setItem(k, v);
    },
    { 'cf-seen-version': APP_VERSION, 'cf-coach': 'done', ...(opts.deck ? { 'cf-deck': JSON.stringify(opts.deck) } : {}), ...opts.storage },
  );
  let game: Game | null = null;
  let socket: WebSocketRoute | null = null;
  let up = true;
  let sessions = 0;
  const half = (opts.rtt ?? 0) / 2;
  const later = (fn: () => void): void => void (half > 0 ? setTimeout(fn, half) : fn());
  await page.route('**/api/session', (r) => {
    sessions++;
    return up ? r.fulfill({ json: { token: issueSession().token, v: PROTOCOL_VERSION } }) : r.fulfill({ status: 503, body: '' });
  });
  let nth = 0;
  let greeted = 0;
  await page.routeWebSocket('**/ws', (ws) => {
    const how = opts.sockets?.(nth++) ?? 'ok';
    if (how === 'close') return void ws.close({ code: 1011 });
    if (how === 'hold') return void ws.onMessage(() => {});
    socket = ws;
    const send = (m: ServerMsg): void => later(() => ws.send(JSON.stringify(m)));
    ws.onMessage((data) =>
      later(() => {
        const m = parseClientMsg(String(data));
        if (!m) return void errors.push(`서버가 버리는 메시지: ${String(data)}`);
        if (m.t !== 'hello') game?.handle(m);
        else if (m.resume && game?.resumeKey === m.resume) {
          send({ t: 'welcome', version: APP_VERSION, name: game.name, resumed: true, resume: game.resumeKey });
          game.attach(send);
        } else if (m.resume) {
          // 서버(index.ts)처럼: 알리고 닫는다. 화면은 새 판으로 다시 붙는다
          send({ t: 'error', code: 'resume_failed', message: '이어 할 판이 없어요' });
          later(() => void ws.close({ code: 4012 }));
        } else if (opts.hello?.(greeted++)) {
          send(opts.hello(greeted - 1)!);
        } else {
          game = new Game(m.name, send, opts.record ?? (async () => null), Date.now(), m.map, m.deck ? deckOfIndex(m.deck) : undefined);
          send({ t: 'welcome', version: APP_VERSION, name: m.name, resumed: false, resume: game.resumeKey });
        }
        if (game) flush(game);
      }),
    );
  });
  await page.goto(base);
  await page.evaluate(() => document.fonts.load('11px Galmuri11'));
  return {
    page,
    errors,
    game: () => game,
    sessions: () => sessions,
    sync: async () => {
      // 화면이 상태를 받아 그릴 때까지: 돈에 표시를 남겨 확인한다
      const g = game!;
      g.state.money++;
      (g as unknown as { dirty: boolean }).dirty = true;
      flush(g);
      await page.waitForFunction((n) => document.getElementById('money')!.textContent === n, String(g.state.money));
    },
    drop: async (lost = false) => {
      up = false;
      if (lost) game = null;
      else game?.detach();
      await socket!.close({ code: 1012 });
      await page.waitForSelector('#net-text:not(.hidden)');
    },
    // 아직 붙지 않은 서버를 재운다 (앞단이 대신 503 으로 답한다). 깨우는 것은 reconnect
    sleep: () => void (up = false),
    reconnect: () => void (up = true),
    close: () => ctx.close(),
  };
}

/** 타이틀에서 시작을 눌러 판까지 */
export async function play(size: Size, opts: Options = {}): Promise<Session> {
  const o = await open(size, opts);
  await o.page.click('#btn-start');
  await o.page.waitForFunction(() => document.getElementById('money')!.textContent === '200');
  assert.ok(o.game(), '판이 시작됐다');
  return {
    ...o,
    get game() {
      return o.game()!;
    },
  };
}

/** 도구들을 맨 윗줄 길 밖 칸부터 세운다 (이 검사에서는 자리의 규칙을 보지 않는다) */
export function put(s: State, list: readonly (readonly [TowerId, number])[]): void {
  s.towers = list.map(([kind, level], i) => ({ id: s.nextId++, kind, col: i, row: 3, level, cd: 0, aim: 0 }));
}

/** 맵의 칸을 누른다 (render.ts resize 와 같은 배율) */
export async function clickCell(page: Page, col: number, row: number): Promise<void> {
  const [x, y] = await page.evaluate(
    ([cols, rows, tile, c, r]) => {
      const cv = document.getElementById('game') as HTMLCanvasElement;
      const box = cv.getBoundingClientRect();
      const dpr = cv.width / box.width;
      const fit = Math.min(cv.width / (cols! * tile!), cv.height / (rows! * tile!));
      const sc = Math.max(1, fit >= 3 ? Math.floor(fit) : Math.floor(fit * 4) / 4);
      const at = (n: number, size: number, i: number): number => (Math.floor((size - n * tile! * sc) / 2) + (i + 0.5) * tile! * sc) / dpr;
      return [box.left + at(cols!, cv.width, c!), box.top + at(rows!, cv.height, r!)] as const;
    },
    [COLS, ROWS, TILE, col, row],
  );
  await page.mouse.click(x!, y!);
}

/** 지금 보이는 독 · HUD 에서 화면 밖으로 나가거나, 겹치거나, 글이 잘린 것 */
export async function broken(page: Page): Promise<string[]> {
  // 크기가 바뀐 뒤 ResizeObserver 와 다시 그리기까지
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
  return page.evaluate(() => {
    const out: string[] = [];
    const shown = (e: HTMLElement): boolean => e.offsetParent !== null && getComputedStyle(e).visibility !== 'hidden';
    const name = (e: HTMLElement): string => e.id || `${e.className} "${(e.textContent ?? '').trim()}"`;
    const els = [...document.querySelectorAll<HTMLElement>('.hud button, .hud__stat, .dock button')].filter(shown);
    const app = document.getElementById('app')!;
    // 무대 위 안내 (첫 판 · 도박 · 전설): 무대 안에 있고, 맵을 반 넘게 가리지 않는다
    const coach = document.getElementById('coach')!;
    if (shown(coach)) {
      const r = coach.getBoundingClientRect();
      const st = document.getElementById('stage')!.getBoundingClientRect();
      if (r.left < st.left || r.right > st.right + 0.5 || r.top < st.top || r.height > st.height * 0.4) out.push(`안내가 무대를 벗어나거나 너무 큼: ${Math.round(r.width)}x${Math.round(r.height)} / ${Math.round(st.width)}x${Math.round(st.height)}`);
    }
    for (const e of els) {
      const r = e.getBoundingClientRect();
      if (r.left < -0.5 || r.top < -0.5 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5) out.push(`화면 밖: ${name(e)} (${Math.round(r.left)}~${Math.round(r.right)} / ${innerWidth})`);
      // 글: 버튼의 안쪽보다 넓으면 삐져나오거나 …으로 잘린 것
      const range = document.createRange();
      range.selectNodeContents(e);
      const t = range.getBoundingClientRect();
      if (t.width > r.width + 0.5 || t.left < r.left - 0.5 || t.right > r.right + 0.5) out.push(`글이 버튼보다 넓음: ${name(e)} (${Math.round(t.width)} > ${Math.round(r.width)})`);
      for (const c of e.querySelectorAll<HTMLElement>('small, span')) if (c.scrollWidth > c.clientWidth + 1 && getComputedStyle(c).display !== 'inline') out.push(`글이 잘림: ${name(e)} › "${c.textContent}"`);
    }
    for (const [i, a] of els.entries())
      for (const b of els.slice(i + 1)) {
        const x = a.getBoundingClientRect();
        const y = b.getBoundingClientRect();
        if (x.left < y.right - 0.5 && y.left < x.right - 0.5 && x.top < y.bottom - 0.5 && y.top < x.bottom - 0.5) out.push(`겹침: ${name(a)} × ${name(b)}`);
      }
    if (app.scrollWidth > app.clientWidth) out.push(`화면이 옆으로 넘침: ${app.scrollWidth} > ${app.clientWidth}`);
    for (const id of ['tp-name', 'tp-stats']) {
      const e = document.getElementById(id)!;
      if (shown(e) && e.scrollWidth > e.clientWidth + 1) out.push(`글이 잘림: ${id} "${e.textContent}" (${e.scrollWidth} > ${e.clientWidth})`);
    }
    return out;
  });
}

export const stageSize = (page: Page): Promise<string> => page.evaluate(() => `${document.getElementById('stage')!.clientWidth}x${document.getElementById('stage')!.clientHeight}`);

/** 도구를 고르고 패널이 뜰 때까지 */
export async function pick(page: Page, col: number): Promise<void> {
  await clickCell(page, col, 3);
  await page.waitForSelector('#tower-panel:not(.is-away)');
}

/** 서버의 판이 이 조건이 될 때까지 (화면이 보낸 것은 조금 뒤에 닿는다) */
export async function until(what: string, ok: () => boolean, ms = 4000): Promise<void> {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) assert.fail(`기다려도 되지 않음: ${what}`);
    await new Promise((r) => setTimeout(r, 15));
  }
}

/** 이만큼 지켜본다 (일어나지 않아야 하는 일을 볼 때) */
export const settle = (ms = 200): Promise<void> => new Promise((r) => setTimeout(r, ms));
