/** 타이틀: 도구를 고른 뒤 시작 버튼 (4.1.0). 판을 돌리는 법은 harness.ts */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { DECK_TOWER_IDS, TOWERS } from '@code-freeze/shared';
import { SIZES, open, play, settle, until } from './harness';

const PHONES = [[320, 568], [360, 740], [390, 844], [412, 915], [844, 390]] as const;

describe('타이틀', { concurrency: 3 }, () => {
  for (const deck of [undefined, ['log', 'test', 'duck', 'ai', 'firewall'] as const])
    test(`어떤 도구를 가리키고 고르든 시작 버튼의 자리가 그대로다 (${deck ? '조합법 없는 덱' : '기본 덱'})`, async () => {
      const { page, errors, close } = await open([390, 844], { deck });
      const y = (): Promise<number> => page.evaluate(() => Math.round(document.getElementById('btn-start')!.getBoundingClientRect().top + document.querySelector('#screen-title')!.scrollTop));
      for (const [width, height] of SIZES) {
        await page.setViewportSize({ width, height });
        await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
        const was = await y();
        for (const id of DECK_TOWER_IDS) {
          await page.evaluate((name) => (document.querySelector(`#deck-pick [aria-label="${name}"]`) as HTMLElement).focus({ preventScroll: true }), TOWERS[id].name);
          assert.equal(await y(), was, `${width}x${height} ${id}`);
        }
      }
      // 자주 쓰는 폰 크기에서는 첫 화면에 다 보인다 (4.0.1 처럼)
      if (deck)
        for (const [width, height] of [[344, 740], [375, 667], [390, 844], [412, 915]] as const) {
          await page.setViewportSize({ width, height });
          const bottom = await page.evaluate(() => document.getElementById('btn-start')!.getBoundingClientRect().bottom);
          assert.ok(bottom <= height, `${width}x${height}: 시작 버튼 아래 끝 ${bottom}`);
        }
      await close();
      assert.deepEqual(errors, []);
    });

  for (const touch of [false, true])
    test(`도구를 뺐다 넣은 뒤 시작을 한 번 누르면 시작된다 (${touch ? '터치' : '마우스'})`, async () => {
      for (const size of PHONES) {
        const { page, game, close } = await open(size, { touch });
        const press = (sel: string): Promise<void> => (touch ? page.tap(sel) : page.click(sel));
        for (let i = 0; i < 2; i++) await press(`#deck-pick [aria-label="${TOWERS.test.name}"]`);
        // 자리를 먼저 재고 그 자리를 누른다 (사람 손가락처럼. page.click 은 버튼을 따라간다)
        await page.locator('#btn-start').scrollIntoViewIfNeeded();
        const r = (await page.locator('#btn-start').boundingBox())!;
        if (touch) await page.touchscreen.tap(r.x + r.width / 2, r.y + r.height / 2);
        else await page.mouse.click(r.x + r.width / 2, r.y + r.height / 2, { delay: 60 });
        await page.waitForSelector('#screen-title', { state: 'hidden' });
        assert.ok(game(), size.join('x'));
        await close();
      }
    });

  test('결과 화면에서 package.json 을 고치러 온 뒤에도 시작이 한 번에 눌린다', async () => {
    for (const size of PHONES) {
      const { page, game, close } = await play(size, { touch: true });
      game.handle({ t: 'retire' });
      game.tick();
      await page.waitForSelector('#screen-result:not(.hidden)');
      await page.tap('#btn-deck');
      await page.locator('#btn-start').scrollIntoViewIfNeeded();
      const r = (await page.locator('#btn-start').boundingBox())!;
      await page.touchscreen.tap(r.x + r.width / 2, r.y + r.height / 2);
      await page.waitForSelector('#screen-title', { state: 'hidden' });
      await close();
    }
  });

  test('결과 화면에서 고친 package.json 은 연결이 끊겼다 붙어도 그대로다', async () => {
    const p = await play([390, 844]);
    p.game.handle({ t: 'retire' });
    p.game.tick();
    await p.page.waitForSelector('#screen-result:not(.hidden)');
    await p.page.click('#btn-deck');
    for (const id of ['log', 'bounty'] as const) await p.page.click(`#deck-pick [aria-label="${TOWERS[id].name}"]`);
    await p.page.click('#btn-title-back');
    // 진짜 서버는 끝난 판을 지켜 두지 않는다: 다시 붙으면 새 판이 된다
    await p.drop(true);
    p.reconnect();
    await p.page.waitForSelector('#net-text', { state: 'hidden' });
    await until('새 판', () => p.game.state.deck.includes('log'));
    await settle(200);
    await p.page.click('#btn-retry');
    await until('고친 덱으로', () => p.game.state.deck.includes('bounty') && !p.game.state.deck.includes('log'));
    await p.close();
    assert.deepEqual(p.errors, []);
  });
});
