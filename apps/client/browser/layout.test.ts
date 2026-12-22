/**
 * 실제 브라우저(Chromium)로 보는 화면 검사 (4.0.1). `npm run build` 한 apps/client/dist 를 띄우고, 여러 화면 크기에서
 * 독의 버튼이 화면 밖으로 나가거나 글이 잘리지 않는지, 도구를 골라도 맵 크기가 그대로인지 본다.
 *
 * - 서버를 띄우지 않는다: WebSocket 을 가로채 서버의 Game(판)을 이 프로세스에서 바로 돌린다. DB 도 운영 서버도 쓰지 않는다.
 *   그래서 ★ · SP 를 원하는 대로 놓을 수 있고, 화면이 보낸 의도는 진짜 판이 처리한다.
 * - `npm test` 에는 들어 있지 않다 (브라우저가 있어야 한다). `npm run test:browser` 로 돌린다.
 * - 브라우저: 기본은 Playwright 가 아는 Chromium, BROWSER_CHANNEL=chrome 이면 깔려 있는 Chrome (GitHub Actions).
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright-core';
import { APP_VERSION, COLS, LEGEND_IDS, PROTOCOL_VERSION, RECIPES, ROWS, TILE, isLegend, parseClientMsg, deckOfIndex, type LegendId, type ServerMsg, type State, type TowerId } from '@code-freeze/shared';
import { Game } from '../../server/src/game';
import { issueSession } from '../../server/src/security';

const DIST = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../dist');
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };

/** 세로 폰 · 가로 폰 · 태블릿 · 데스크톱 (CSS 픽셀) */
const SIZES: readonly (readonly [number, number])[] = [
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

let browser: Browser;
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

interface Session {
  page: Page;
  /** 서버의 판. 상태를 고친 뒤에는 sync() */
  game: Game;
  sync: () => Promise<void>;
  errors: string[];
}

/** 타이틀에서 시작을 눌러 판까지. deck 을 주면 그 package.json 으로 */
async function play(size: readonly [number, number], deck?: readonly TowerId[], storage: Record<string, string> = {}): Promise<Session> {
  const page = await browser.newPage({ viewport: { width: size[0], height: size[1] } });
  page.setDefaultTimeout(8000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // tsx(esbuild)는 함수에 이름을 붙이는 __name 을 끼워 넣는다: 브라우저로 보낸 함수에서도 쓸 수 있게
  await page.addInitScript('globalThis.__name = (f) => f');
  // 새 소식 · 첫 판 안내는 보지 않은 것으로 덮이지 않게
  await page.addInitScript(
    (items) => {
      for (const [k, v] of Object.entries(items)) if (localStorage.getItem(k) === null) localStorage.setItem(k, v);
    },
    { 'cf-seen-version': APP_VERSION, 'cf-coach': 'done', ...(deck ? { 'cf-deck': JSON.stringify(deck) } : {}), ...storage },
  );
  let game: Game | null = null;
  await page.route('**/api/session', (r) => r.fulfill({ json: { token: issueSession().token, v: PROTOCOL_VERSION } }));
  await page.routeWebSocket('**/ws', (ws) => {
    const send = (m: ServerMsg): void => ws.send(JSON.stringify(m));
    ws.onMessage((data) => {
      const m = parseClientMsg(String(data));
      if (!m) return void errors.push(`서버가 버리는 메시지: ${String(data)}`);
      if (m.t === 'hello') {
        game = new Game(m.name, send, async () => null, Date.now(), m.map, m.deck ? deckOfIndex(m.deck) : undefined);
        send({ t: 'welcome', version: APP_VERSION, name: m.name, resumed: false, resume: game.resumeKey });
      } else game?.handle(m);
      game?.tick();
    });
  });
  await page.goto(base);
  await page.evaluate(() => document.fonts.load('11px Galmuri11'));
  await page.click('#btn-start');
  await page.waitForFunction(() => document.getElementById('money')!.textContent === '200');
  const g = game as Game | null;
  assert.ok(g, '판이 시작됐다');
  const sync = async (): Promise<void> => {
    // 화면이 상태를 받아 그릴 때까지: 돈에 표시를 남겨 확인한다
    g.state.money++;
    (g as unknown as { dirty: boolean }).dirty = true;
    g.tick();
    await page.waitForFunction((n) => document.getElementById('money')!.textContent === n, String(g.state.money));
  };
  return { page, game: g, sync, errors };
}

/** 도구들을 맨 윗줄 길 밖 칸부터 세운다 (이 검사에서는 자리의 규칙을 보지 않는다) */
function put(s: State, list: readonly (readonly [TowerId, number])[]): void {
  s.towers = list.map(([kind, level], i) => ({ id: s.nextId++, kind, col: i, row: 3, level, cd: 0, aim: 0 }));
}

/** 맵의 칸을 누른다 (render.ts resize 와 같은 배율) */
async function clickCell(page: Page, col: number, row: number): Promise<void> {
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
async function broken(page: Page): Promise<string[]> {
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

const stageSize = (page: Page): Promise<string> => page.evaluate(() => `${document.getElementById('stage')!.clientWidth}x${document.getElementById('stage')!.clientHeight}`);

/** 조합법마다 package.json 하나 (12종을 모두 본다): 재료 셋과, 다른 조합법의 재료 둘 */
const DECKS: Record<LegendId, readonly TowerId[]> = {
  cicd: [...RECIPES.cicd, 'log', 'duck'],
  k8s: [...RECIPES.k8s, 'log', 'test'],
  observ: [...RECIPES.observ, 'test', 'ai'],
  zerotrust: [...RECIPES.zerotrust, 'log', 'test'],
};

// 조합법마다 따로 한 판이라 함께 돌린다
describe('독이 모든 화면 크기에 들어간다', { concurrency: true }, () => {
  for (const legend of LEGEND_IDS) {
    test(`아무것도 안 고름 · 도구 다섯 · 전설 (${legend})`, async () => {
      const { page, game, sync, errors } = await play([390, 844], DECKS[legend]);
      const s = game.state;
      s.money = 123_456;
      s.wave = 38;
      s.installs = 60;
      s.audits = 15;
      s.ups = s.ups.map(() => 5);
      const bad: string[] = [];
      const sizes = new Map<string, string>();
      /** 모든 크기에서 보고, 고른 것이 바뀌어도 맵 크기가 그대로인지도 본다 */
      const sweep = async (what: string): Promise<void> => {
        for (const [w, h] of SIZES) {
          await page.setViewportSize({ width: w, height: h });
          for (const b of await broken(page)) bad.push(`${w}x${h} ${what}: ${b}`);
          const now = await stageSize(page);
          const was = sizes.get(`${w}x${h}`) ?? now;
          sizes.set(`${w}x${h}`, was);
          if (was !== now) bad.push(`${w}x${h} ${what}: 맵 크기가 바뀜 ${was} → ${now}`);
        }
        await page.setViewportSize({ width: 390, height: 844 });
        await broken(page);
      };
      put(s, DECKS[legend].map((k) => [k, 4] as const));
      await sync();
      await sweep('고른 것 없음');
      for (const [i, kind] of DECKS[legend].entries()) {
        await clickCell(page, i, 3);
        await page.waitForSelector('#tower-panel:not(.is-away)');
        assert.equal(await page.locator('#tp-octopus').isVisible(), i < 3, `${kind}: 재료일 때만 조합 버튼`);
        await sweep(kind);
        await clickCell(page, i, 3);
        await page.waitForSelector('#tower-panel.is-away', { state: 'attached' });
      }
      // 재료가 모자랄 때(★4 필요 …)의 글은 더 길다
      put(s, [[DECKS[legend][0]!, 0]]);
      await sync();
      await clickCell(page, 0, 3);
      await page.waitForSelector('#tower-panel:not(.is-away)');
      await sweep('재료 모자람');
      await clickCell(page, 0, 3);
      put(s, [[legend, 0]]);
      await sync();
      await clickCell(page, 0, 3);
      await page.waitForSelector('#tower-panel:not(.is-away)');
      await sweep('전설');
      await page.close();
      assert.deepEqual(errors, []);
      assert.equal(bad.length, 0, `${bad.length}곳\n${bad.slice(0, 40).join('\n')}`);
    });
  }
});

test('전설 도구는 두 번 눌러야 지워지고, 돌려받는 SP 가 없다고 보인다', async () => {
  const { page, game, sync, errors } = await play([360, 740]);
  const s = game.state;
  put(s, [
    ['cicd', 0],
    ['log', 0],
  ]);
  await sync();
  await clickCell(page, 0, 3);
  await page.waitForSelector('#tower-panel:not(.is-away)');
  assert.ok(!(await page.textContent('#tp-un-sub'))!.includes('+'), '돌려받는 SP 를 보이지 않는다');
  const money = s.money;
  await page.click('#tp-uninstall');
  await page.waitForSelector('#tp-uninstall.is-armed');
  assert.ok(s.towers.some((t) => isLegend(t.kind)), '한 번으로는 지워지지 않는다');
  await page.click('#tp-uninstall');
  await page.waitForSelector('#tower-panel.is-away', { state: 'attached' });
  assert.ok(!s.towers.some((t) => isLegend(t.kind)), '두 번째에 지워진다');
  assert.equal(s.money, money);
  // 낮은 ★ 은 지금처럼 한 번에
  await clickCell(page, 1, 3);
  await page.click('#tp-uninstall');
  await page.waitForSelector('#tower-panel.is-away', { state: 'attached' });
  assert.equal(s.towers.length, 0);
  await page.close();
  assert.deepEqual(errors, []);
});

test('★4 부터 도박은 두 번 눌러야 걸린다 (버튼 · A 키). ★3 까지는 한 번에 (4.1.0)', async () => {
  const { page, game, sync, errors } = await play([360, 740]);
  const s = game.state;
  put(s, [
    ['log', 3],
    ['duck', 2],
  ]);
  s.money = 5000;
  await sync();
  await clickCell(page, 0, 3);
  await page.waitForSelector('#tower-panel:not(.is-away)');
  await page.click('#tp-audit');
  await page.waitForSelector('#tp-audit.is-armed');
  assert.equal(s.audits, 0, '한 번으로는 걸리지 않는다');
  assert.deepEqual(await broken(page), []);
  // 기다리면 풀린다
  await page.waitForSelector('#tp-audit:not(.is-armed)');
  await page.keyboard.press('a');
  await page.waitForSelector('#tp-audit.is-armed');
  // 지우기는 따로 묻는다: 도박을 한 번 눌러 둔 것이 지우기로 넘어가지 않는다
  await page.click('#tp-uninstall');
  await page.waitForSelector('#tp-uninstall.is-armed');
  assert.equal(s.towers.length, 2);
  await page.keyboard.press('a');
  await page.keyboard.press('a');
  await page.waitForSelector('#tp-audit:not(.is-armed)');
  assert.equal(s.audits, 1);
  await clickCell(page, 1, 3);
  await page.click('#tp-audit');
  assert.equal(s.audits, 2, '★3 은 한 번에');
  await page.close();
  assert.deepEqual(errors, []);
});

test('도박 · 전설 안내: 쓸모가 생기면 한 번 나오고, 끝난 것은 다음에 와도 다시 나오지 않는다 (4.1.0)', async () => {
  const { page, game, sync, errors } = await play([320, 568]);
  const s = game.state;
  const coach = page.locator('#coach');
  assert.equal(await coach.isVisible(), false);
  const kinds: TowerId[] = ['log', 'test', 'duck', 'ai', 'revert'];
  put(s, [...kinds.map((k) => [k, 0] as const), ['log', 1]]);
  s.money = 1000;
  await sync();
  await coach.waitFor();
  assert.match((await page.textContent('#coach-text'))!, /npm audit/);
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    assert.deepEqual(await broken(page), [], `${width}x${height}`);
  }
  // 웨이브 중에는 맵을 가리지 않고, 끝나면 이어서
  s.status = 'wave';
  s.queue = [{ at: 1e9, kind: 'bug' }];
  await sync();
  assert.equal(await coach.isVisible(), false);
  s.status = 'build';
  s.queue = [];
  await sync();
  await coach.waitFor();
  await page.click('#btn-coach-off');
  await coach.waitFor({ state: 'hidden' });
  // ★4 재료가 생기면 전설 안내, 셋이 모이면 독 위 안내 줄이 알려 준다
  put(s, [['test', 3]]);
  await sync();
  await coach.waitFor();
  assert.match((await page.textContent('#coach-text'))!, /CI\/CD/);
  put(s, [
    ['test', 3],
    ['ai', 3],
    ['revert', 3],
  ]);
  await sync();
  assert.match((await page.textContent('#build-hint'))!, /--octopus/);
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    assert.deepEqual(await broken(page), [], `${width}x${height}`);
    assert.ok(await page.evaluate(() => { const e = document.getElementById('build-hint')!; return e.scrollWidth <= e.clientWidth + 1; }), `안내 줄이 잘림 ${width}x${height}`);
  }
  await page.setViewportSize({ width: 320, height: 568 });
  await broken(page); // 크기가 바뀐 것이 그려진 뒤에 누른다
  await clickCell(page, 0, 3);
  await page.click('#tp-octopus');
  await coach.waitFor({ state: 'hidden' });
  const saved = await page.evaluate(() => localStorage.getItem('cf-tips'));
  assert.equal(saved, 'audit,octopus');
  await page.close();
  // 다음에 왔을 때: 같은 상황이어도 조용하다
  const again = await play([320, 568], undefined, { 'cf-tips': saved! });
  put(again.game.state, [...kinds.map((k) => [k, 0] as const), ['test', 3]]);
  again.game.state.money = 1000;
  await again.sync();
  await broken(again.page);
  assert.equal(await again.page.locator('#coach').isVisible(), false);
  await again.page.close();
  assert.deepEqual(errors, []);
});

test('도박 버튼은 노랑, 조합 버튼은 주황 (보통 버튼 색에 덮이지 않는다)', async () => {
  const { page, game, sync } = await play([1280, 800]);
  put(game.state, [
    ['test', 3],
    ['ai', 3],
    ['revert', 3],
  ]);
  game.state.money = 9999;
  await sync();
  await clickCell(page, 0, 3);
  await page.waitForSelector('#tower-panel:not(.is-away)');
  const colors = await page.evaluate(() => {
    const v = (n: string): string => {
      const e = document.createElement('i');
      e.style.color = `var(${n})`;
      document.body.append(e);
      const c = getComputedStyle(e).color;
      e.remove();
      return c;
    };
    const bg = (id: string): string => getComputedStyle(document.getElementById(id)!).backgroundColor;
    return { audit: bg('tp-audit') === v('--yellow'), octopus: bg('tp-octopus') === v('--orange'), move: bg('tp-move') };
  });
  assert.ok(colors.audit, '도박 = --yellow');
  assert.ok(colors.octopus, '조합 = --orange');
  await page.close();
});
