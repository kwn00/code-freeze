/** 다음 스프린트 미리 보기 카드와 장애 보고서 (4.2.0), 맵 이름. 판을 돌리는 법은 harness.ts */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { Page } from 'playwright-core';
import { APP_VERSION, ENEMY_IDS, type EnemyId, type State } from '@code-freeze/shared';
import { SIZES, broken, clickCell, open, pick, play, put, settle, stageSize, until, type Session } from './harness';

const DONE = { 'cf-tips': 'audit,octopus' };
const isOpen = (page: Page): Promise<boolean> => page.locator('#next-card').isVisible();
const hint = (page: Page): Promise<string | null> => page.textContent('#build-hint');
/** n 스프린트를 막은 판 */
async function after(p: Session, n: number): Promise<State> {
  const s = p.game.state;
  s.wave = n;
  s.money = 1000;
  await p.sync();
  return s;
}

describe('다음 스프린트 미리 보기', { concurrency: 3 }, () => {
  test('안내 줄을 누르면 열리고 ✕ · Esc · 다시 누르기 · 맵 누르기로 닫힌다. 닫으려다 도구를 깔거나 판을 멈추지 않는다', async () => {
    for (const size of [[360, 740], [844, 390], [1280, 800]] as const) {
      const p = await play(size, { storage: DONE });
      const { page } = p;
      const s = await after(p, 19);
      assert.match((await hint(page))!, /^▸ 다음 스프린트: 👑 레거시 코드/);
      assert.equal(await page.textContent('#wave-sub'), 'Sprint 20 👑');
      await page.click('#btn-next');
      assert.ok(await isOpen(page));
      assert.match((await page.textContent('#next-card'))!, /Sprint 20 · .*레거시 코드.*체력 13,152 · 갑옷 10 · 닿으면 −10/s);
      await page.click('#btn-next');
      assert.equal(await isOpen(page), false, '다시 누르기');
      await page.click('#btn-next');
      await page.keyboard.press('Escape');
      assert.equal(await isOpen(page), false, 'Esc');
      await settle(100);
      assert.equal(p.game.paused, false, 'Esc 는 카드를 먼저 닫는다');
      await page.click('#btn-next');
      await clickCell(page, 0, 0);
      assert.equal(await isOpen(page), false, '맵 누르기');
      await page.click('#btn-next');
      const r = (await page.locator('#btn-next-close').boundingBox())!;
      for (let i = 0; i < 2; i++) {
        await page.mouse.click(r.x + r.width / 2, r.y + r.height / 2);
        await settle(120);
      }
      assert.equal(await isOpen(page), false, '✕');
      await settle(200);
      assert.equal(s.towers.length, 0, `${size.join('x')}: 깔리지 않았다`);
      // ✕ 에 초점을 두고 Space: 웨이브가 아니라 닫기
      await page.click('#btn-next');
      await page.focus('#btn-next-close');
      await page.keyboard.press('Space');
      assert.equal(await isOpen(page), false, 'Space');
      await settle(100);
      assert.equal(s.status, 'build');
      await p.close();
      assert.deepEqual(p.errors, []);
    }
  });

  test('웨이브 시작 · 도구 고르기 · 멈춤 · 끊김에 닫히고, 도구를 고른 동안과 웨이브 중에는 열리지 않는다. 안내 줄이 다른 글이어도 열린다', async () => {
    const p = await play([390, 844], { storage: DONE });
    const { page } = p;
    const s = await after(p, 11);
    put(s, [['log', 0], ['log', 0]]);
    await p.sync();
    assert.match((await hint(page))!, /합칠/, '보스가 아니면 짝이 먼저');
    await page.click('#btn-next');
    assert.ok(await isOpen(page), '글이 달라도 열린다');
    await page.keyboard.press('p');
    await page.waitForSelector('#screen-pause:not(.hidden)');
    assert.equal(await isOpen(page), false, '멈춤');
    await page.keyboard.press('p');
    await page.waitForSelector('#screen-pause', { state: 'hidden' });
    await pick(page, 0);
    await page.click('#btn-next');
    assert.equal(await isOpen(page), false, '도구를 고른 동안');
    await page.click('#tp-close');
    await page.click('#btn-next');
    assert.ok(await isOpen(page));
    await page.click('#btn-wave');
    await page.waitForSelector('#next-card', { state: 'hidden' });
    await page.click('#btn-next');
    assert.equal(await isOpen(page), false, '웨이브 중');
    s.status = 'build';
    s.queue = [];
    s.enemies = [];
    await p.sync();
    await page.click('#btn-next');
    assert.ok(await isOpen(page));
    await p.drop();
    await page.waitForSelector('#next-card', { state: 'hidden' });
    await p.close();
    assert.deepEqual(p.errors, []);
  });

  test('카드가 열린 동안 도박 안내의 시간이 흐르지 않고, 첫 두 스프린트에는 하는 법이 먼저다', async () => {
    const p = await play([390, 844], { clock: true });
    const { page } = p;
    assert.match((await hint(page))!, /빈칸을 누르면/);
    const s = await after(p, 1);
    assert.match((await hint(page))!, /빈칸을 누르면/);
    put(s, [['log', 0], ['test', 0], ['duck', 0], ['ai', 0], ['revert', 0], ['log', 1]]);
    await after(p, 2);
    assert.match((await hint(page))!, /다음 스프린트/);
    await page.waitForSelector('#coach:not(.hidden)');
    await page.click('#btn-next');
    await page.waitForSelector('#coach', { state: 'hidden' });
    await page.clock.fastForward(30_000);
    assert.equal(await page.evaluate(() => localStorage.getItem('cf-tips')), null);
    await page.click('#btn-next');
    await page.waitForSelector('#coach:not(.hidden)');
    await p.close();
    assert.deepEqual(p.errors, []);
  });

  test('모든 크기에서: 카드가 무대 안에 들고, 그림이 줄마다 제자리에 있고, 맵 크기는 그대로다 (버그가 가장 많은 39 와 보스 스프린트)', async () => {
    const p = await play([390, 844], { storage: DONE });
    const { page } = p;
    for (const n of [19, 38, 39]) {
      await after(p, n);
      for (const [width, height] of SIZES) {
        await page.setViewportSize({ width, height });
        assert.deepEqual(await broken(page), [], `${width}x${height}`);
        const was = await stageSize(page);
        await page.click('#btn-next');
        const bad = await page.evaluate(() => {
          const out: string[] = [];
          const card = document.getElementById('next-card')!.getBoundingClientRect();
          const st = document.getElementById('stage')!.getBoundingClientRect();
          if (card.left < st.left || card.right > st.right || card.top < st.top || card.bottom > st.bottom) out.push('카드가 무대 밖');
          for (const li of document.querySelectorAll('.next-card__row')) {
            const r = li.getBoundingClientRect();
            const a = li.querySelector('canvas')!.getBoundingClientRect();
            const b = li.querySelector('b')!.getBoundingClientRect();
            if (a.top < r.top - 1 || a.bottom > r.bottom + 1 || a.right > b.left + 1) out.push(`그림 자리: ${li.textContent}`);
            if (li.scrollWidth > li.clientWidth + 1) out.push(`글이 넘침: ${li.textContent}`);
          }
          const x = document.getElementById('btn-next-close')!.getBoundingClientRect();
          if (document.elementFromPoint(x.left + x.width / 2, x.top + x.height / 2)?.id !== 'btn-next-close') out.push('✕ 가 가려짐');
          return out;
        });
        assert.deepEqual(bad, [], `${width}x${height} ${n + 1}`);
        assert.equal(await stageSize(page), was);
        await page.keyboard.press('Escape');
      }
    }
    await p.close();
    assert.deepEqual(p.errors, []);
  });

  test('보스 스프린트의 안내 줄이 어느 크기에서도 잘리지 않는다', async () => {
    const p = await play([320, 568], { storage: DONE });
    for (const n of [5, 9, 10, 15, 18, 20, 24, 25, 28, 29, 30, 35, 40]) {
      await after(p, n - 1);
      assert.match((await hint(p.page))!, /👑/, `${n}`);
      for (const [width, height] of SIZES) {
        await p.page.setViewportSize({ width, height });
        await broken(p.page);
        const cut = await p.page.evaluate(() => {
          const e = document.getElementById('build-hint')!;
          return e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 4;
        });
        assert.equal(cut, false, `${n} 스프린트 ${width}x${height}: ${await hint(p.page)}`);
      }
    }
    await p.close();
  });
});

describe('결과와 타이틀', { concurrency: 3 }, () => {
  const enemy = (id: number, kind: EnemyId, hp: number, dist: number): State['enemies'][number] => ({ id, kind, hp, maxHp: 100, dist, slow: 1, burnDps: 0, burnLeft: 0, flash: 0, stunLeft: 0, stunImmune: 0, age: 0, knockImmune: 0 });

  test('지면 장애 보고서가 나오고, 흔한 폰 크기에서 다시 하기가 첫 화면에 있다. 퇴근하면 나오지 않는다', async () => {
    const p = await play([390, 844], { storage: DONE });
    const { page } = p;
    await after(p, 19);
    await page.click('#btn-wave');
    await until('웨이브', () => p.game.state.status === 'wave');
    const s = p.game.state;
    s.queue = [];
    s.lives = 7;
    s.loss = { from: 7, wave: {}, before: { null_ptr: 13 } };
    s.enemies = [enemy(1, 'legacy_code', 37.5, 1e4), enemy(2, 'god_class', 90, 3)];
    p.game.tick();
    await page.waitForSelector('#screen-result:not(.hidden)');
    assert.deepEqual(await page.locator('#result-loss li').allTextContents(), ['⛔ 👑 레거시 코드 −7 · 체력 38% 남기고 닿음', '⛔ 👑 God Class · 체력 90% 로 남아 있었어요', '🖥️ 시작할 때 이미 가용성 7 · 앞에서 NullPointerException −13']);
    assert.ok(ENEMY_IDS.includes('god_class'));
    for (const [width, height] of [[320, 568], [344, 740], [360, 740], [375, 667], [390, 844], [412, 915], [568, 320], [667, 375], [844, 390], [1280, 800]] as const) {
      await page.setViewportSize({ width, height });
      await broken(page);
      const at = await page.evaluate(() => {
        const r = document.getElementById('btn-retry')!.getBoundingClientRect();
        const body = document.querySelector('.panel--result')!;
        return { bottom: r.bottom, wide: body.scrollWidth > body.clientWidth + 1 };
      });
      assert.ok(at.bottom <= height, `${width}x${height}: 다시 하기 아래 끝 ${at.bottom}`);
      assert.equal(at.wide, false, `${width}x${height}: 옆으로 넘침`);
    }
    await page.click('#btn-retry');
    await page.waitForSelector('#screen-result', { state: 'hidden' });
    await until('새 판', () => p.game.state.wave === 0);
    p.game.handle({ t: 'retire' });
    p.game.tick();
    await page.waitForSelector('#screen-result:not(.hidden)');
    assert.equal(await page.locator('#result-loss').isVisible(), false);
    await p.close();
    assert.deepEqual(p.errors, []);
  });

  test('맵 이름 다섯이 어느 크기에서도 잘리지 않는다 (타이틀 · 결과, 어느 맵을 골라도)', async () => {
    const o = await open([390, 844]);
    const p = await play([390, 844]);
    p.game.handle({ t: 'retire' });
    p.game.tick();
    await p.page.waitForSelector('#screen-result:not(.hidden)');
    for (const [page, root] of [[o.page, '#map-pick'], [p.page, '#map-pick2']] as const)
      for (const [width, height] of SIZES) {
        await page.setViewportSize({ width, height });
        await broken(page);
        const cut = await page.evaluate((q) => {
          const btns = [...document.querySelectorAll<HTMLElement>(`${q} button`)];
          const bad: string[] = [];
          if (new Set(btns.map((b) => Math.round(b.getBoundingClientRect().top))).size > 1) bad.push('두 줄');
          for (const b of btns) {
            b.click();
            for (const e of document.querySelectorAll<HTMLElement>(`${q} .map-pick__name`)) {
              const r = document.createRange();
              r.selectNodeContents(e);
              if (r.getBoundingClientRect().width > e.parentElement!.getBoundingClientRect().width) bad.push(e.textContent!);
            }
          }
          return bad;
        }, root);
        assert.deepEqual(cut, [], `${root} ${width}x${height}`);
      }
    await o.close();
    await p.close();
  });

  test('처음 온 사람에게는 새 소식 창이 뜨지 않고, 예전 버전을 본 사람에게는 뜬다', async () => {
    const first = await open([360, 740], { storage: { 'cf-seen-version': null, 'cf-coach': null } });
    await settle();
    assert.equal(await first.page.locator('#screen-news').isVisible(), false);
    assert.equal(await first.page.evaluate(() => localStorage.getItem('cf-seen-version')), APP_VERSION, '다음 버전부터는 보인다');
    await first.page.click('#btn-version');
    assert.ok(await first.page.locator('#screen-news').isVisible(), '눌러서는 볼 수 있다');
    await first.close();
    const back = await open([360, 740], { storage: { 'cf-seen-version': '4.0.0' } });
    await back.page.waitForSelector('#screen-news:not(.hidden)');
    await back.close();
  });
});
