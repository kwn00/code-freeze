/** 맵마다 내 최고와 다음 목표, 오늘의 빌드 (4.3.0). 판을 돌리는 법은 harness.ts */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { Page } from 'playwright-core';
import { DAILY_GOAL, LEADERBOARD_SEASON, MAPS, dailyOf, kstDay, type MapId, type TowerId } from '@code-freeze/shared';
import { SIZES, broken, open, play, settle, until } from './harness';

const D = dailyOf(kstDay(Date.now()));
/** 내가 쓰던 구성: 오늘의 빌드와 다른 맵 · 덱 */
const MY_MAP: MapId = D.map === 'loop' ? 'main' : 'loop';
const MY_DECK: TowerId[] = ['log', 'duck', 'ai', 'lb', 'bounty'];
const MINE = { 'cf-name': '손님', 'cf-map': MY_MAP, 'cf-deck': JSON.stringify(MY_DECK), 'cf-tips': 'audit,octopus' };
const store = (page: Page, key: string): Promise<string | null> => page.evaluate((k) => localStorage.getItem(k), key);
const picked = (page: Page, root = '#map-pick'): Promise<string | null> => page.getAttribute(`${root} .is-on`, 'title');
const chosen = async (page: Page): Promise<string[]> => (await page.locator('#deck-pick .is-on').allTextContents()).map((s) => s.trim()).sort();
const bests = (page: Page, root = '#map-pick'): Promise<string[]> => page.locator(`${root} .map-pick__best`).allTextContents();
const answer = (best: object, loading = false, name = '손님'): object => ({ contentType: 'application/json', body: JSON.stringify({ season: LEADERBOARD_SEASON, name, best, loading }) });

describe('내 최고와 다음 목표', { concurrency: 3 }, () => {
  test('서버의 기록이 맵 그림 귀퉁이와 이름 옆에. 판이 끝나면 바로 바뀌고, 서버가 자는 동안에도 남겨 둔 것이 보인다', async () => {
    const p = await open([390, 844], { storage: { ...MINE, 'cf-map': 'main' } });
    const { page } = p;
    let asked = 0;
    await page.route('**/api/mine?*', (r) => r.fulfill(++asked === 1 ? answer({ main: 24 }, true) : answer({ main: 39, loop: 40 })));
    await page.reload();
    await page.waitForFunction(() => document.querySelector('#map-pick .map-pick__best.is-deploy')?.textContent === '40', null, { timeout: 6000 });
    assert.equal(asked, 2, '서버가 아직 불러오는 중이면 조금 뒤에 다시 묻는다');
    assert.deepEqual(await bests(page), ['39', '', '', '', '40']);
    assert.equal(await page.textContent('#map-info b'), 'main 브랜치 · 최고 39 · 다음 목표 🚀 40');
    assert.match((await page.getAttribute('#map-pick .is-on', 'aria-label'))!, /내 최고 39 스프린트/);
    await page.click('#map-pick button:nth-child(2)');
    assert.equal(await page.textContent('#map-info b'), '순환 참조 · 기록 없음 · 첫 목표 10');
    // 한 판: hotfix 12 스프린트
    await page.click('#map-pick button:nth-child(3)');
    await page.click('#btn-start');
    await until('판', () => p.game() !== null);
    p.game()!.state.wave = 12;
    p.game()!.handle({ t: 'retire' });
    p.game()!.tick();
    await page.waitForSelector('#screen-result:not(.hidden)');
    assert.deepEqual(await bests(page, '#map-pick2'), ['39', '', '12', '', '40']);
    // 다음에 왔을 때 서버가 자고 있어도
    await page.route('**/api/mine?*', (r) => r.fulfill({ status: 502, contentType: 'text/html', body: '' }));
    await page.reload();
    await page.waitForSelector('#map-pick .map-pick__best:not([hidden])', { state: 'attached' });
    assert.deepEqual(await bests(page), ['39', '', '12', '', '40']);
    await p.close();
    assert.deepEqual(p.errors, []);
  });

  test('닉네임을 바꿔 시작하면 그 이름의 기록으로 (앞 사람의 것이 남지 않는다). 처음 온 사람에게는 아무것도 붙지 않는다', async () => {
    const p = await open([390, 844], { storage: MINE });
    const { page } = p;
    await page.route('**/api/mine?*', (r) => {
      const name = new URL(r.request().url()).searchParams.get('name')!;
      return r.fulfill(answer(name === '손님' ? { main: 39 } : { hotfix: 7 }, false, name));
    });
    await page.reload();
    await page.waitForFunction(() => document.querySelector('#map-pick .map-pick__best')!.textContent === '39');
    await page.fill('#name-input', '친구');
    await page.click('#btn-start');
    await until('판', () => p.game() !== null);
    await page.waitForFunction(() => document.querySelectorAll('#map-pick2 .map-pick__best')[2]!.textContent === '7');
    assert.deepEqual(await bests(page, '#map-pick2'), ['', '', '7', '', '']);
    await p.close();
    const f = await open([360, 740], { storage: { 'cf-coach': null, 'cf-seen-version': null } });
    await settle(300);
    assert.equal(await f.page.locator('#map-pick .map-pick__best:not([hidden])').count(), 0);
    assert.equal(await f.page.textContent('#map-info b'), 'main 브랜치');
    assert.equal(await f.page.locator('#btn-daily').isVisible(), false);
    await f.close();
    assert.deepEqual([...p.errors, ...f.errors], []);
  });
});

describe('오늘의 빌드', { concurrency: 3 }, () => {
  test('누르면 오늘의 맵과 도구로, 다시 누르면 내가 쓰던 것으로. 켜 둔 채 판을 해도 내 구성을 덮어쓰지 않는다', async () => {
    const p = await open([390, 844], { storage: MINE });
    const { page } = p;
    const mine = await chosen(page);
    await page.click('#btn-daily');
    assert.equal(await page.getAttribute('#btn-daily', 'aria-pressed'), 'true');
    assert.ok((await picked(page))!.startsWith(MAPS[D.map].name));
    assert.notDeepEqual(await chosen(page), mine);
    assert.match((await page.textContent('#map-info span'))!, new RegExp(`${DAILY_GOAL} 스프린트 막기$`));
    await page.click('#btn-daily');
    assert.ok((await picked(page))!.startsWith(MAPS[MY_MAP].name));
    assert.deepEqual(await chosen(page), mine);

    await page.click('#btn-daily');
    await page.click('#btn-start');
    await until('판', () => p.game() !== null);
    assert.equal(p.game()!.state.map, D.map);
    assert.deepEqual([...p.game()!.state.deck].sort(), [...D.deck].sort());
    const kept = async (): Promise<void> => {
      assert.equal(await store(page, 'cf-map'), MY_MAP);
      assert.equal(await store(page, 'cf-deck'), JSON.stringify(MY_DECK));
    };
    await settle(200);
    await kept();
    // 새로 고쳐 이어 해도
    await page.reload();
    await page.waitForFunction(() => document.getElementById('screen-title')!.classList.contains('hidden') || !(document.getElementById('btn-start') as HTMLButtonElement).disabled);
    if (await page.locator('#screen-title').isVisible()) await page.click('#btn-start');
    await page.waitForFunction(() => document.getElementById('screen-title')!.classList.contains('hidden'));
    await settle(200);
    await kept();
    // 9 스프린트에서 끝: 아직 ✔ 는 아니다
    p.game()!.state.wave = 9;
    p.game()!.handle({ t: 'retire' });
    p.game()!.tick();
    await page.waitForSelector('#screen-result:not(.hidden)');
    assert.equal(await page.textContent('#result-daily'), '📅 오늘의 빌드 9');
    // 다시 하기도 오늘의 빌드로, 이번에는 해냈다
    await page.click('#btn-retry');
    await until('새 판', () => p.game()!.state.wave === 0);
    assert.deepEqual([...p.game()!.state.deck].sort(), [...D.deck].sort());
    p.game()!.state.wave = DAILY_GOAL;
    p.game()!.handle({ t: 'retire' });
    p.game()!.tick();
    await page.waitForSelector('#screen-result:not(.hidden)');
    assert.equal(await page.textContent('#result-daily'), `📅 오늘의 빌드 ${DAILY_GOAL} ✔`);
    await kept();
    // 결과에서 고치러 가도 켜져 있고, 끄면 내 것
    await page.click('#btn-deck');
    assert.equal(await page.textContent('#btn-daily'), '📅 오늘의 빌드 ✔');
    assert.match((await page.textContent('#map-info span'))!, new RegExp(`오늘 ${DAILY_GOAL}$`));
    await page.click('#btn-daily');
    assert.deepEqual(await chosen(page), mine);
    await p.close();
    assert.deepEqual(p.errors, []);
  });

  test('켠 뒤 맵이나 도구를 바꾸면 내 구성이 된다. 보통 판의 결과에는 붙지 않는다', async () => {
    const p = await open([390, 844], { storage: MINE });
    const { page } = p;
    await page.click('#btn-daily');
    await page.click(`#map-pick button:not(.is-on)`);
    assert.equal(await page.getAttribute('#btn-daily', 'aria-pressed'), 'false');
    await page.click('#btn-daily');
    await page.click('#deck-pick .is-on');
    assert.equal(await page.getAttribute('#btn-daily', 'aria-pressed'), 'false');
    await page.locator('#deck-pick button:not(.is-on)').last().click(); // 방금 뺀 것이 아닌 도구
    await page.click('#btn-start');
    await until('판', () => p.game() !== null);
    await settle(200);
    assert.deepEqual([...(JSON.parse((await store(page, 'cf-deck'))!) as string[])].sort(), [...p.game()!.state.deck].sort());
    p.game()!.state.wave = 25;
    p.game()!.handle({ t: 'retire' });
    p.game()!.tick();
    await page.waitForSelector('#screen-result:not(.hidden)');
    assert.equal(await page.locator('#result-daily').isVisible(), false);
    assert.equal(await store(page, 'cf-daily'), null);
    await p.close();
    assert.deepEqual(p.errors, []);
  });

  test('모든 크기에서: 딱지와 오늘의 빌드가 붙어도 시작 · 다시 하기 버튼의 자리와 맵 이름이 그대로다', async () => {
    const plain = await open([390, 844], { storage: { 'cf-coach': 'done' } });
    const full = await open([390, 844], { storage: MINE });
    await full.page.route('**/api/mine?*', (r) => r.fulfill(answer({ main: 139, circular: 9, hotfix: 30, devnull: 40, loop: 112 })));
    await full.page.reload();
    await full.page.waitForFunction(() => document.querySelector('#map-pick .map-pick__best')!.textContent === '139');
    await full.page.click('#btn-daily');
    const at = (page: Page): Promise<number> => page.evaluate(() => Math.round(document.getElementById('btn-start')!.getBoundingClientRect().bottom));
    for (const [width, height] of SIZES) {
      for (const q of [plain, full]) {
        await q.page.setViewportSize({ width, height });
        await broken(q.page);
      }
      const [a, b] = [await at(plain.page), await at(full.page)];
      assert.ok(b <= a || b <= height, `${width}x${height}: 시작 ${a} → ${b}`);
      const bad = await full.page.evaluate(() => {
        const out: string[] = [];
        const box = (e: Element): DOMRect => e.getBoundingClientRect();
        const text = (e: Element): DOMRect => {
          const r = document.createRange();
          r.selectNodeContents(e);
          return r.getBoundingClientRect();
        };
        const panel = box(document.querySelector('.panel--title')!);
        const day = text(document.getElementById('btn-daily')!);
        if (day.left < text(document.getElementById('map-label')!).right || day.right > panel.right) out.push('오늘의 빌드가 겹치거나 넘침');
        for (const b of document.querySelectorAll('#map-pick button')) {
          const m = box(b.querySelector('.map-pick__best')!);
          const n = b.querySelector('.map-pick__name')!;
          if (m.right > box(b).right + 0.5 || m.left < box(b).left || m.bottom > box(n).top) out.push(`딱지 자리: ${b.textContent}`);
          if (text(n).width > box(b).width) out.push(`이름 잘림: ${b.textContent}`);
        }
        return out;
      });
      assert.deepEqual(bad, [], `${width}x${height}`);
    }
    await plain.close();
    await full.close();
  });
});
