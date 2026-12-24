/** 잠든 서버에 들어왔을 때 (4.2.1. retry.ts · net.ts · leaderboard.ts): 서버가 켜지면 바로 붙고, 순위표도 스스로 나타난다 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { Page } from 'playwright-core';
import { LEADERBOARD_SEASON } from '@code-freeze/shared';
import { open, play, settle, until } from './harness';

const BOARD = (loading: boolean, entries: unknown[]): string => JSON.stringify({ season: 4, map: 'main', view: 'best', current: 4, seasons: [3, 4], persistent: true, loading, entries });
const ROW = { rank: 1, name: '버그헌터', cleared: 24, lives: 5, kills: 300, won: false, endedAt: 1, towers: [[0, 2]], version: '4.2.0' };

const shows = async (page: Page, sel: string, text: string): Promise<void> => void (await page.waitForFunction(([q, t]) => document.querySelector(q!)!.textContent!.includes(t!), [sel, text]));

/** 앞단이 깨우기를 미룰 때의 답 (운영에서 본 머리) */
const LIMITED = { status: 429, contentType: 'application/json', headers: { 'x-render-routing': 'hibernate-rate-limited' }, body: '{}' };
const ASLEEP = { status: 502, contentType: 'text/html', body: '<h1>502</h1>' };
const MINE = (name: string, best: Record<string, number>, loading = false) => ({ contentType: 'application/json', body: JSON.stringify({ season: LEADERBOARD_SEASON, name, best, loading }) });
const ME = { 'cf-name': '손님' };
/** 가짜 시계를 1초씩 감는다 (그사이의 답이 오가게) */
async function pass(page: Page, seconds: number): Promise<void> {
  for (let t = 0; t < seconds; t++) {
    await page.clock.fastForward(1000);
    await settle(12);
  }
}

/** 이제부터 타이틀의 글이 비는 횟수를 센다 */
const empties = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const w = window as unknown as { empties: number };
    w.empties = 0;
    const el = document.getElementById('status-text')!;
    new MutationObserver(() => void (el.textContent || w.empties++)).observe(el, { childList: true, characterData: true, subtree: true });
  });

/** 순위표가 그만 물을 때까지 가짜 시계를 감는다. 물은 횟수를 돌려준다 (실제로 흐른 시간도 더해지므로 바쁜 기계에서는 조금 적다) */
async function untilRetry(page: Page, asked: () => number, step: number): Promise<number> {
  for (let k = 1; k < 60; k++) {
    await until(`${k}번째`, () => asked() >= k);
    await settle(15);
    if (await page.locator('.board__retry').count()) return k;
    assert.match((await page.textContent('#board-body'))!, /불러오는 중… 서버가 잠들어/);
    await page.clock.fastForward(step);
  }
  return assert.fail('계속 묻는다');
}

describe('잠든 서버', { concurrency: 4 }, () => {
  test('시작을 누르고 기다리면, 서버가 켜진 뒤 2초쯤 안에 판에 들어간다', async () => {
    const o = await open([360, 740]);
    o.sleep();
    await o.page.click('#btn-start');
    await shows(o.page, '#status-text', '잠든 서버는 깨는 데 20초쯤');
    // 예전에는 0.5 · 1 · 2 · 4 · 8초 뒤에 다시 봤다: 8초에 켜지면 15초까지 기다렸다
    await settle(8000);
    assert.equal(o.game(), null);
    const at = Date.now();
    o.reconnect();
    await o.page.waitForFunction(() => document.getElementById('money')!.textContent === '200');
    assert.ok(Date.now() - at < 3200, `켜진 뒤 ${Date.now() - at}ms`);
    await o.close();
    assert.deepEqual(o.errors, []);
  });

  test('서버가 자는 동안 사라진 판의 키를 들고 다시 와도, 켜지면 곧바로 새 판이다', async () => {
    const o = await open([360, 740]);
    await o.page.evaluate(() => sessionStorage.setItem('cf-resume', 'gone-with-the-sleep-0123456789ab'));
    o.sleep();
    await o.page.click('#btn-start');
    await settle(5000);
    const at = Date.now();
    o.reconnect();
    await o.page.waitForFunction(() => document.getElementById('money')!.textContent === '200');
    assert.ok(Date.now() - at < 4000, `켜진 뒤 ${Date.now() - at}ms`);
    await o.close();
    assert.deepEqual(o.errors, []);
  });

  test('순위표: 앞단이 502 로 답하는 동안 기다리고, 저장된 기록을 불러오는 중이면 다 불러온 뒤 스스로 바뀐다', async () => {
    const o = await open([360, 740]);
    let n = 0;
    await o.page.route('**/api/leaderboard?*', (r) => {
      n++;
      if (n <= 2) return r.fulfill({ status: 502, contentType: 'text/html', body: '<h1>502</h1>' });
      return r.fulfill({ contentType: 'application/json', body: n === 3 ? BOARD(true, []) : BOARD(false, [ROW]) });
    });
    await o.page.click('#btn-board');
    await settle(1000);
    assert.match((await o.page.textContent('#board-body'))!, /불러오는 중… 서버가 잠들어/);
    await shows(o.page, '#board-body', '곧 나타나요');
    await o.page.waitForSelector('#board-body .row');
    assert.equal(n, 4);
    assert.equal(await o.page.locator('#board-note').isVisible(), false);
    // 다 불러왔으면 더 묻지 않는다
    await settle(3500);
    assert.equal(n, 4);
    await o.close();
    assert.deepEqual(o.errors, []);
  });

  test('순위표: 닫으면 그만 묻고, 우리 서버가 거절한 것(429 · JSON 503)은 바로 알려 준다', async () => {
    const o = await open([360, 740]);
    let n = 0;
    let how = { status: 502, contentType: 'text/html', body: '' };
    await o.page.route('**/api/leaderboard?*', (r) => (n++, r.fulfill(how)));
    await o.page.click('#btn-board');
    await until('한 번 물음', () => n === 1);
    await o.page.click('#btn-board-close');
    await settle(2600);
    assert.equal(n, 1);
    how = { status: 503, contentType: 'application/json', body: '{"error":"unavailable"}' };
    await o.page.click('#btn-board');
    await o.page.waitForSelector('.board__retry');
    how = { status: 429, contentType: 'application/json', body: '{"error":"rate_limited"}' };
    await o.page.click('.board__retry');
    await shows(o.page, '#board-body', '요청이 너무 많아요');
    assert.equal(n, 3);
    await o.close();
    assert.deepEqual(o.errors, []);
  });

  test('앞단이 깨우기를 미루면(429): 깨는 중이라고 알리며 5초마다 묻고, 시작을 누르면 한 가지로만 묻는다. 깨면 들어간다 (4.3.1)', async () => {
    const o = await open([360, 740], { clock: true });
    const { page } = o;
    let up = false;
    let mine = 0;
    let session = 0;
    await page.route('**/api/mine?*', (r) => (mine++, up ? r.fulfill({ contentType: 'application/json', body: '{}' }) : r.fulfill(LIMITED)));
    await page.route('**/healthz', (r) => (mine++, up ? r.fulfill({ contentType: 'application/json', body: '{"ok":true}' }) : r.fulfill(LIMITED)));
    await page.route('**/api/session', (r) => (session++, up ? r.fallback() : r.fulfill(LIMITED)));
    await page.reload();
    await until('한 번 물음', () => mine === 1);
    await pass(page, 3);
    await shows(page, '#status-text', '깨우는 중이에요');
    await pass(page, 57);
    assert.ok(mine >= 11 && mine <= 13, `1분에 ${mine}번`);
    await shows(page, '#status-text', '깨우는 중이에요');
    // 통신은 되고 있으니 Wi-Fi 탓을 하지 않는다. 그 뒤로도 계속 묻는다
    await pass(page, 60);
    await shows(page, '#status-text', '평소보다 늦게');
    const late = mine;
    await pass(page, 60);
    assert.ok(mine - late >= 5 && mine - late <= 7, `늦을 때 1분에 ${mine - late}번`);
    // 시작을 누르면 판에 들어가려는 것만 묻는다. 이미 늦은 것을 처음부터 다시 세지 않는다 (20초쯤이라고 하지 않는다)
    await page.fill('#name-input', '손님');
    await page.click('#btn-start');
    await until('세션 요청', () => session === 1);
    const before = mine;
    assert.match((await page.textContent('#status-text'))!, /평소보다 늦게.*다시 시도하는 중/);
    await pass(page, 80);
    assert.equal(mine, before);
    assert.ok(session >= 8 && session <= 11, `80초에 ${session}번`);
    assert.match((await page.textContent('#status-text'))!, /평소보다 늦게.*다시 시도하는 중/);
    up = true;
    await pass(page, 11);
    await page.waitForFunction(() => document.getElementById('money')!.textContent === '200');
    await until('들어간 뒤 내 최고를 물음', () => mine === before + 1);
    assert.equal(await page.textContent('#status-text'), '');
    await o.close();
    assert.deepEqual(o.errors, []);
  });

  test('앞단이 요청을 붙들고만 있어도 화면을 찾는 요청에 답하면 서버가 늦는 것이다. 그것에도 답이 없으면 통신을 확인해 보라고 (4.3.1)', async () => {
    for (const front of [true, false]) {
      const o = await open([360, 740], { clock: true, storage: ME });
      const { page } = o;
      let mine = 0;
      let session = 0;
      await page.reload();
      await page.route('**/api/mine?*', () => void mine++);
      await page.route('**/api/session', () => void session++);
      await page.route('**/', (r) => (r.request().isNavigationRequest() ? r.fallback() : front ? r.fulfill({ ...ASLEEP, status: 503, headers: { 'x-render-routing': 'hibernate-pending-wake' } }) : undefined));
      await page.reload();
      await until('물음', () => mine === 1);
      await pass(page, 40);
      await shows(page, '#status-text', '깨우는 중이에요');
      await pass(page, 60);
      const late = front ? /평소보다 늦게/ : /Wi-Fi/;
      assert.match((await page.textContent('#status-text'))!, late, `타이틀 ${front}`);
      await page.click('#btn-start');
      await until('세션 요청', () => session === 1);
      assert.match((await page.textContent('#status-text'))!, late, `시작 ${front}`);
      await pass(page, 50);
      assert.match((await page.textContent('#status-text'))!, late, `시작하고 50초 ${front}`);
      await o.close();
      assert.deepEqual(o.errors, []);
    }
  });

  test('타이틀에서 기다리다 잠깐 오프라인이 되어도 그만두지 않는다: 그렇다고 알리고, 돌아오면 바로 다시 묻는다 (4.3.1)', async () => {
    const o = await open([360, 740], { clock: true, storage: ME });
    const { page } = o;
    let n = 0;
    let up = false;
    await page.route('**/api/mine?*', (r) => (n++, r.fulfill(up ? MINE('손님', { main: 39 }) : ASLEEP)));
    await page.reload();
    await until('물음', () => n === 1);
    await pass(page, 100); // 이제 10초마다 묻는다
    await shows(page, '#status-text', '평소보다 늦게');
    // 브라우저가 알려 주는 대로 바로 (다음에 물을 때까지 기다리지 않는다)
    const soon = { timeout: 1500 };
    await page.context().setOffline(true);
    await page.waitForFunction(() => document.getElementById('status-text')!.textContent!.includes('인터넷에 연결되어 있지 않아요'), null, soon);
    await pass(page, 20);
    await shows(page, '#status-text', '인터넷에 연결되어 있지 않아요');
    const before = n;
    up = true;
    await page.context().setOffline(false);
    await page.waitForFunction(() => document.getElementById('status-text')!.textContent === '', null, soon);
    assert.equal(n, before + 1);
    assert.equal(await page.textContent('#map-pick .map-pick__best'), '39');
    await o.close();
    assert.deepEqual(o.errors, []);
  });

  test('오프라인이거나 화면이 멈춰 있던 시간은 서버가 늦은 것으로 세지 않는다: 돌아오면 깨는 중부터, 시작도 2초마다 (4.3.1)', async () => {
    for (const away of ['offline', 'frozen'] as const) {
      const o = await open([360, 740], { clock: true, storage: ME });
      const { page } = o;
      let n = 0;
      let hold = false;
      await page.route('**/api/mine?*', (r) => (n++, hold ? undefined : r.fulfill(ASLEEP)));
      await page.reload();
      await until('물음', () => n === 1);
      if (away === 'offline') {
        await page.context().setOffline(true);
        for (let t = 0; t < 21 * 6; t++) {
          await page.clock.fastForward(10_000);
          await settle(5);
        }
        // 오래 지나도 오프라인이라는 글은 남는다 (사라지면 된 것처럼 보인다)
        await shows(page, '#status-text', '인터넷에 연결되어 있지 않아요');
        hold = true;
        n = 0;
        await empties(page);
        await page.context().setOffline(false);
      } else {
        await pass(page, 5);
        await shows(page, '#status-text', '깨우는 중이에요');
        hold = true;
        n = 0;
        await empties(page);
        await page.clock.fastForward(21 * 60_000);
      }
      await until('다시 물음', () => n >= 1);
      await pass(page, 14);
      assert.match((await page.textContent('#status-text'))!, /깨우는 중이에요/, away);
      assert.equal(await page.evaluate(() => (window as unknown as { empties: number }).empties), 0, `${away}: 깨지 않았는데 글이 비었다`);
      o.sleep();
      await page.click('#btn-start');
      await pass(page, 10);
      const at = o.sessions();
      await pass(page, 10);
      assert.ok(o.sessions() - at >= 4, `${away}: 10초에 ${o.sessions() - at}번`);
      // 연결하는 중에 멈춰 있었어도
      await page.clock.fastForward(21 * 60_000);
      await pass(page, 6);
      assert.match((await page.textContent('#status-text'))!, /20초쯤/, away);
      await o.close();
      assert.deepEqual(o.errors, []);
    }
  });

  test('서버는 깼는데 WebSocket 이 거듭 막히면(회사망 등) 서버가 늦다고 하지 않고 통신을 확인해 보라고 한다 (4.3.1)', async () => {
    const o = await open([360, 740], { clock: true, storage: ME, sockets: () => 'close' });
    const { page } = o;
    o.sleep();
    await page.click('#btn-start');
    await pass(page, 80);
    await shows(page, '#status-text', '평소보다 늦게');
    o.reconnect();
    await pass(page, 40);
    await shows(page, '#status-text', 'Wi-Fi');
    await pass(page, 30);
    await shows(page, '#status-text', 'Wi-Fi');
    await o.close();
    assert.deepEqual(o.errors, []);
  });

  test('판을 하던 중 끊김: 앞단이 요청을 붙들어도, 다시 켜진 서버에 판이 없어도, Wi-Fi 탓이나 판을 지켜 둔다는 말을 하지 않는다 (4.3.1)', async () => {
    for (const held of [true, false]) {
      const o = await play([360, 740], { clock: true, storage: ME, rtt: 100 });
      const { page } = o;
      if (held) {
        await page.route('**/api/session', () => undefined);
        await page.route('**/', (r) => r.fulfill({ ...ASLEEP, status: 503 }));
      }
      await page.evaluate(() => {
        const said: string[] = ((window as unknown as { said: string[] }).said = []);
        const el = document.getElementById('net-text')!;
        new MutationObserver(() => said.at(-1) !== el.textContent && said.push(el.textContent!)).observe(el, { childList: true, characterData: true, subtree: true });
      });
      await o.drop(true);
      await pass(page, 35);
      if (!held) {
        o.reconnect();
        await pass(page, 4);
        await page.waitForSelector('#net-text', { state: 'hidden' });
      }
      const said = await page.evaluate(() => (window as unknown as { said: string[] }).said);
      assert.equal(said.length, 2, said.join(' → '));
      assert.match(said[0]!, /다시 연결하는 중/);
      assert.match(said[1]!, /서버가 다시 켜지는 중/);
      await o.close();
      assert.deepEqual(o.errors, []);
    }
  });

  test('들어가지 못하면(가득 참) 바꾼 닉네임의 내 최고는 그때 묻고, 거절한 까닭은 덮지 않는다 (4.3.1)', async () => {
    const o = await open([360, 740], { storage: ME, hello: () => ({ t: 'error', code: 'server_full', message: '서버가 가득 찼어요' }) });
    const { page } = o;
    const names: string[] = [];
    await page.route('**/api/mine?*', (r) => {
      const name = new URL(r.request().url()).searchParams.get('name')!;
      names.push(name);
      return r.fulfill(MINE(name, { main: name === '손님' ? 11 : 39 }));
    });
    await page.reload();
    await page.waitForFunction(() => document.querySelector('#map-pick .map-pick__best')?.textContent === '11');
    await page.fill('#name-input', '버그헌터');
    await page.click('#btn-start');
    await page.waitForFunction(() => document.querySelector('#map-pick .map-pick__best')?.textContent === '39');
    await settle(1800);
    assert.equal(await page.textContent('#status-text'), '서버가 가득 찼어요');
    assert.deepEqual(names, ['손님', '버그헌터']);
    await o.close();
    assert.deepEqual(o.errors, []);
  });

  test('판을 하던 중에 끊기면 다시 들어가려는 것만 묻고, 앞단이 답하면 통신 탓을 하지 않는다. 붙으면 내 최고를 다시 묻는다 (4.3.1)', async () => {
    const o = await open([360, 740], { clock: true, storage: ME });
    const { page } = o;
    let mine = 0;
    let down = false;
    await page.route('**/api/mine?*', (r) => (mine++, r.fulfill(down ? LIMITED : MINE('손님', {}, true))));
    await page.reload();
    await page.click('#btn-start');
    await page.waitForFunction(() => document.getElementById('money')!.textContent === '200');
    await until('저장된 기록을 불러오는 중', () => mine >= 1);
    await settle(100);
    down = true;
    await o.drop();
    mine = 0;
    await pass(page, 40);
    assert.equal(mine, 0);
    assert.match((await page.textContent('#net-text'))!, /서버가 다시 켜지는 중/);
    down = false;
    o.reconnect();
    await pass(page, 4);
    await page.waitForSelector('#net-text', { state: 'hidden' });
    await until('다시 물음', () => mine >= 1);
    await o.close();
    assert.deepEqual(o.errors, []);
  });

  test('순위표: 앞단이 429 로 미루면 거절당한 것이 아니라 깨는 중으로 보고, 오래면 서버가 늦다고 한다 (4.3.1)', async () => {
    const o = await open([360, 740], { clock: true });
    const { page } = o;
    let n = 0;
    let up = false;
    await page.route('**/api/leaderboard?*', (r) => (n++, up ? r.fulfill({ contentType: 'application/json', body: BOARD(false, [ROW]) }) : r.fulfill({ status: 429, contentType: 'text/html', body: '' })));
    await page.click('#btn-board');
    const tries = await untilRetry(page, () => n, 5_050);
    assert.ok(tries >= 14 && tries <= 19, `90초에 ${tries}번`);
    await shows(page, '#board-body', '평소보다 늦게 깨어나고');
    up = true;
    await page.click('.board__retry');
    await page.waitForSelector('#board-body .row');
    await o.close();
    assert.deepEqual(o.errors, []);
  });

  test('깬 뒤 첫 WebSocket 이 한 번 실패해도 10초를 더 기다리지 않는다', async () => {
    const o = await open([360, 740], { sockets: (n) => (n === 0 ? 'close' : 'ok') });
    o.sleep();
    await o.page.click('#btn-start');
    await settle(8000); // 그사이 여러 번 실패를 셌다
    const at = Date.now();
    o.reconnect();
    await o.page.waitForFunction(() => document.getElementById('money')!.textContent === '200');
    assert.ok(Date.now() - at < 4000, `켜진 뒤 ${Date.now() - at}ms`);
    await o.close();
    assert.deepEqual(o.errors, []);
  });

  test('멎은 요청은 30초 뒤 그만두고 다시: 세션 요청, WebSocket', async () => {
    const o = await open([360, 740], { clock: true, sockets: (n) => (n === 0 ? 'hold' : 'ok') });
    let asked = 0;
    await o.page.route('**/api/session', (r) => (asked++ === 0 ? undefined : r.fallback())); // 첫 요청에는 끝내 답하지 않는다
    await o.page.click('#btn-start');
    await until('첫 요청', () => asked === 1);
    await o.page.clock.fastForward(29_000);
    assert.equal(asked, 1);
    await o.page.clock.fastForward(2_000);
    await until('둘째 요청', () => asked === 2);
    // 둘째는 답을 받았지만 WebSocket 이 멎었다
    await settle(200);
    await o.page.clock.fastForward(31_000);
    await until('셋째 요청', () => asked === 3);
    await o.page.waitForFunction(() => document.getElementById('money')!.textContent === '200');
    // 붙은 뒤에는 끊지 않는다 (하던 판이 30초마다 끊기면 안 된다)
    await o.page.clock.fastForward(35_000);
    await settle(100);
    await o.page.clock.fastForward(3_000);
    await settle(100);
    assert.equal(asked, 3);
    assert.equal(await o.page.locator('#net-text').isVisible(), false);
    await o.close();
    assert.deepEqual(o.errors, []);
  });

  test('순위표가 스스로 바뀌어도 초점과 굴린 자리를 지키고 Esc 로 닫힌다. 끝내 못 불러오면 그만 묻는다', async () => {
    const o = await open([360, 740], { clock: true });
    const { page } = o;
    const rows = Array.from({ length: 40 }, (_, k) => ({ ...ROW, rank: k + 1, name: `개발자${k}`, cleared: k < 30 ? 24 : 2 }));
    let n = 0;
    let loading = (k: number): boolean => k < 3;
    await page.route('**/api/leaderboard?*', (r) => r.fulfill({ contentType: 'application/json', body: BOARD(loading(++n), rows).replace('"view":"best"', `"view":"${new URL(r.request().url()).searchParams.get('view')}"`) }));
    const poll = async (k: number): Promise<void> => {
      await page.clock.fastForward(3_100);
      await until(`${k}번째`, () => n === k);
      await settle(60);
    };
    const focused = (): Promise<string> => page.evaluate(() => `${document.activeElement!.className}|${document.activeElement!.id}`);
    for (const box of ['#board-tabs .tab--on', '#board-views .chip--on']) {
      n = 0;
      await page.evaluate(() => document.getElementById('btn-board')!.click());
      await page.waitForSelector('#board-body .row');
      await page.focus(box);
      await page.evaluate(() => (document.getElementById('board-body')!.scrollTop = 300));
      await poll(2);
      await poll(3);
      assert.equal(await page.locator('#board-note').isVisible(), false, '다 불러왔다');
      assert.match(await focused(), /--on/, box);
      assert.equal(await page.evaluate(() => document.getElementById('board-body')!.scrollTop), 300);
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('#screen-board').isVisible(), false, `${box}: Esc`);
      await page.clock.fastForward(31_000); // 보관해 둔 것이 낡게
    }
    // 불러오는 중에 닫으면 더 묻지 않는다
    loading = () => true;
    n = 0;
    await page.click('#btn-board');
    await until('물음', () => n === 1);
    await settle(60);
    await page.click('#btn-board-close');
    await page.clock.fastForward(10_000);
    assert.equal(n, 1);
    // DB 가 오래 죽어 있으면 1분쯤 뒤에 그만둔다. 짧은 판을 펼쳐도 같은 글
    n = 0;
    await page.click('#btn-board');
    await until('물음', () => n === 1);
    await page.click('#board-views .chip:not(.chip--on)');
    await until('보기 바꿈', () => n === 2);
    await settle(60);
    for (let k = 3; k <= 22; k++) await poll(k);
    await shows(page, '#board-note', '아직 불러오지 못했어요');
    await page.clock.fastForward(20_000);
    assert.equal(n, 22);
    await page.click('.board__short');
    await shows(page, '#board-note', '아직 불러오지 못했어요');
    assert.match(await focused(), /board__short/);
    await o.close();
    assert.deepEqual(o.errors, []);
  });

  test('순위표: 90초 동안 답이 없거나 요청이 멎으면 다시 시도 버튼을, 눌러도 Esc 로 닫힌다', async () => {
    const o = await open([360, 740], { clock: true });
    const { page } = o;
    let n = 0;
    let hang = false;
    await page.route('**/api/leaderboard?*', (r) => (n++, hang ? undefined : r.fulfill({ status: 502, contentType: 'text/html', body: '' })));
    await page.click('#btn-board');
    const tries = await untilRetry(page, () => n, 2_050);
    assert.ok(tries >= 35 && tries <= 45, `90초에 ${tries}번`);
    hang = true;
    n = 0;
    await page.click('.board__retry');
    for (let k = 1; k <= 3; k++) {
      await until(`멎은 ${k}번째`, () => n === k);
      await page.clock.fastForward(30_100);
      await settle(30);
      await page.clock.fastForward(2_050);
    }
    await page.waitForSelector('.board__retry');
    await page.focus('.board__retry');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.board__retry', { state: 'detached' });
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#screen-board').isVisible(), false);
    await o.close();
    assert.deepEqual(o.errors, []);
  });

  test('순위표: 자는 서버를 기다리다 다른 것을 골라도, 초점을 옛 탭으로 도로 가져가지 않는다', async () => {
    const o = await open([360, 740]);
    const { page } = o;
    let silent = false;
    await page.route('**/api/leaderboard?*', (r) => (silent ? r.fulfill({ status: 502, contentType: 'text/html', body: '' }) : r.fulfill({ contentType: 'application/json', body: BOARD(false, [ROW]) })));
    await page.click('#btn-board');
    await page.waitForSelector('#board-body .row');
    silent = true;
    await page.click('#board-tabs .tab:not(.tab--on)');
    await page.click('#board-maps .chip--map:not(.chip--on)');
    await settle(2600);
    assert.match(await page.evaluate(() => document.activeElement!.className), /chip--map/);
    await o.close();
    assert.deepEqual(o.errors, []);
  });
});
