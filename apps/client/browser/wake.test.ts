/** 잠든 서버에 들어왔을 때 (4.2.1. retry.ts · net.ts · leaderboard.ts): 서버가 켜지면 바로 붙고, 순위표도 스스로 나타난다 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { Page } from 'playwright-core';
import { open, settle, until } from './harness';

const BOARD = (loading: boolean, entries: unknown[]): string => JSON.stringify({ season: 4, map: 'main', view: 'best', current: 4, seasons: [4], persistent: true, loading, entries });
const ROW = { rank: 1, name: '버그헌터', cleared: 24, lives: 5, kills: 300, won: false, endedAt: 1, towers: [[0, 2]], version: '4.2.0' };

const shows = async (page: Page, sel: string, text: string): Promise<void> => void (await page.waitForFunction(([q, t]) => document.querySelector(q!)!.textContent!.includes(t!), [sel, text]));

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
});
