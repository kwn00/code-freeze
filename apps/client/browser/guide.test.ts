/** 무대 위 안내: 첫 판 안내(3.2.0)와 도박 · 전설 안내(4.1.0). 판을 돌리는 법은 harness.ts */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { TowerId } from '@code-freeze/shared';
import { SIZES, broken, pick, play, put, settle, until, type Session } from './harness';

/** 짝 없는 도구 여섯 (★2 하나): 도박 안내가 나오는 판 */
const LONE: readonly (readonly [TowerId, number])[] = [['log', 0], ['test', 0], ['duck', 0], ['ai', 0], ['revert', 0], ['log', 1]];
const visible = (p: Session): Promise<boolean> => p.page.locator('#coach').isVisible();
const text = async (p: Session): Promise<string> => ((await visible(p)) ? ((await p.page.textContent('#coach-text')) ?? '') : '');
const tips = (p: Session): Promise<string | null> => p.page.evaluate(() => localStorage.getItem('cf-tips'));
const shows = (p: Session, re: RegExp): Promise<unknown> =>
  p.page.waitForFunction((src) => !document.getElementById('coach')!.classList.contains('hidden') && new RegExp(src).test(document.getElementById('coach-text')!.textContent!), re.source);
const gone = (p: Session): Promise<unknown> => p.page.waitForSelector('#coach', { state: 'hidden' });
/** 도박 안내가 뜬 판 */
async function auditTip(p: Session): Promise<void> {
  put(p.game.state, LONE);
  p.game.state.money = 1000;
  await p.sync();
  await shows(p, /npm audit/);
  await settle(300); // 커지며 나타나는 동안(0.25초)은 ✕ 가 움직인다
}

describe('안내', { concurrency: 3 }, () => {
  test('첫 판 안내: 깔기 → 합치기 → ★ → git push. 도박 · 전설 안내보다 먼저 나오고, ✕ 를 누르면 다시 나오지 않는다', async () => {
    const p = await play([320, 568], { storage: { 'cf-coach': 'todo' } });
    const s = p.game.state;
    await shows(p, /빈칸을 누르면 npm install/);
    assert.deepEqual(await broken(p.page), []);
    put(s, [['log', 0], ['log', 0]]);
    await p.sync();
    await shows(p, /같은 도구 · 같은 ★ 둘/);
    // ★4 재료가 있어도 첫 판 안내가 먼저
    s.money = 5000;
    put(s, [...LONE, ['test', 3]]);
    await p.sync();
    await shows(p, /★ 이 오를수록 세져요/);
    assert.equal(await tips(p), null);
    await p.page.click('#btn-coach-off');
    await gone(p);
    assert.equal(await p.page.evaluate(() => localStorage.getItem('cf-coach')), 'done');
    // 끈 뒤에는 한숨 쉬고 다음 안내
    await shows(p, /조합법/);
    await p.close();
    assert.deepEqual(p.errors, []);

    const q = await play([320, 568], { storage: { 'cf-coach': 'todo' }, clock: true });
    put(q.game.state, [['log', 0], ['duck', 0]]);
    await q.sync();
    await shows(q, /git push/);
    // 첫 판 안내에 가려진 동안 도박 · 전설 안내의 시간이 흐르지 않는다
    q.game.state.money = 1000;
    put(q.game.state, LONE.map(([k]) => [k, 0] as const));
    q.game.state.towers.push({ ...q.game.state.towers[1]!, id: 999, col: 7, level: 3 });
    await q.sync();
    for (let i = 0; i < 2; i++) {
      await q.page.clock.fastForward(20_000);
      await q.sync();
    }
    assert.equal(await tips(q), null);
    // 끊긴 동안은 끊김 글에 자리를 내주고, 다시 붙으면 이어서
    const shown = await text(q);
    assert.ok(shown);
    await q.drop();
    await gone(q);
    q.reconnect();
    await q.page.clock.fastForward(12_000);
    await q.page.waitForFunction((t) => !document.getElementById('coach')!.classList.contains('hidden') && document.getElementById('coach-text')!.textContent === t, shown);
    await q.close();
    assert.deepEqual(q.errors, []);
  });

  test('도박 · 전설 안내: 쓸모가 생기면 한 번 나오고, 모든 크기에서 무대 안에 들고, 끝난 것은 다음에 와도 다시 나오지 않는다', async () => {
    const p = await play([320, 568]);
    const s = p.game.state;
    assert.equal(await visible(p), false);
    // 합칠 짝이 있으면 도박을 권하지 않는다
    s.money = 1000;
    put(s, [...LONE, ['log', 1]]);
    await p.sync();
    await settle();
    assert.equal(await visible(p), false);
    await auditTip(p);
    for (const [width, height] of SIZES) {
      await p.page.setViewportSize({ width, height });
      assert.deepEqual(await broken(p.page), [], `${width}x${height}`);
      assert.match(await text(p), /npm audit/, `${width}x${height}`);
    }
    await p.page.setViewportSize({ width: 320, height: 568 });
    // 웨이브 중에는 맵을 가리지 않고, 끝나면 이어서
    s.status = 'wave';
    s.queue = [{ at: 1e9, kind: 'bug' }];
    await p.sync();
    await gone(p);
    s.status = 'build';
    s.queue = [];
    await p.sync();
    await shows(p, /npm audit/);
    await p.page.click('#btn-coach-off');
    await gone(p);
    put(s, [['test', 3]]);
    await p.sync();
    await shows(p, /조합법: 🧪 🤖 ⏪ .*★4.*CI\/CD/);
    for (const [width, height] of SIZES) {
      await p.page.setViewportSize({ width, height });
      assert.deepEqual(await broken(p.page), [], `${width}x${height}`);
      assert.match(await text(p), /조합법/, `${width}x${height}`);
    }
    await p.page.setViewportSize({ width: 320, height: 568 });
    await broken(p.page);
    put(s, [['test', 3], ['ai', 3], ['revert', 3]]);
    await p.sync();
    await pick(p.page, 0);
    await p.page.click('#tp-octopus');
    await until('전설', () => s.towers.length === 1);
    await gone(p);
    const saved = await tips(p);
    assert.equal(saved, 'audit,octopus');
    await p.close();
    assert.deepEqual(p.errors, []);
    // 다음에 왔을 때: 같은 상황이어도 조용하다
    const again = await play([320, 568], { storage: { 'cf-tips': saved } });
    put(again.game.state, [...LONE, ['test', 3]]);
    again.game.state.money = 1000;
    await again.sync();
    await settle();
    assert.equal(await visible(again), false);
    await again.close();
    assert.deepEqual(again.errors, []);
  });

  test('모두 합쳐 12초 보이면 끝난다. 멈춤 · 다른 탭 · 축하 화면 · 끊김에 가려진 동안은 세지 않는다', async () => {
    const p = await play([390, 844], { clock: true });
    const s = p.game.state;
    const clock = p.page.clock;
    await auditTip(p);
    await clock.fastForward(2000);
    assert.match(await text(p), /npm audit/);
    await p.page.keyboard.press('p');
    await gone(p);
    await clock.fastForward(30_000);
    await p.page.keyboard.press('p');
    await shows(p, /npm audit/);
    await clock.fastForward(1000);
    // 다른 탭
    const hide = (on: boolean): Promise<void> =>
      p.page.evaluate((v) => {
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => v });
        document.dispatchEvent(new Event('visibilitychange'));
      }, on);
    await hide(true);
    await clock.fastForward(30_000);
    assert.equal(await tips(p), null);
    await hide(false);
    await shows(p, /npm audit/);
    await clock.fastForward(1000);
    // 30 스프린트 축하 화면
    s.events.push({ t: 'freeze_done', wave: 30 });
    await p.sync();
    await p.page.waitForSelector('#screen-freeze:not(.hidden)');
    await gone(p);
    await clock.fastForward(30_000);
    await p.page.click('#btn-freeze-continue');
    await shows(p, /npm audit/);
    await clock.fastForward(2000);
    // 끊김: 다시 붙으면 이어서 (이어 한 판은 멈춘 채가 아니다: 짓는 중이었다)
    await p.drop();
    await gone(p);
    await clock.fastForward(30_000);
    assert.equal(await tips(p), null, '가려진 동안 끝나지 않는다');
    p.reconnect();
    await clock.fastForward(12_000);
    await shows(p, /npm audit/);
    await clock.fastForward(3000);
    assert.match(await text(p), /npm audit/, '아직 12초가 안 됐다');
    await clock.fastForward(4000);
    await gone(p);
    assert.equal(await tips(p), 'audit');
    await p.close();
    assert.deepEqual(p.errors, []);
  });

  test('✕ 를 두 번 톡톡 쳐도 밑의 빈칸에 도구가 깔리지 않고, 다음 안내까지 꺼지지 않는다', async () => {
    for (const size of [[360, 740], [390, 844], [768, 1024]] as const) {
      const p = await play(size);
      const s = p.game.state;
      put(s, [...LONE, ['test', 3]]);
      s.money = 5000;
      await p.sync();
      await shows(p, /조합법/);
      await settle(300);
      const r = (await p.page.locator('#btn-coach-off').boundingBox())!;
      for (let i = 0; i < 3; i++) {
        await p.page.mouse.click(r.x + r.width / 2, r.y + r.height / 2);
        if (i < 2) await settle(230); // 셋째는 첫 누름에서 400ms(COACH_GHOST_MS)가 지난 뒤: 이어서 치면 늘어나는지도 본다
      }
      await settle(200);
      assert.equal(s.towers.length, 7, `${size.join('x')}: 깔리지 않는다`);
      assert.equal(await tips(p), 'octopus', `${size.join('x')}: 하나만 끝난다`);
      // 막는 것은 ✕ 가 있던 자리뿐이다: 다른 칸은 바로 눌린다
      await shows(p, /npm audit/);
      await settle(300);
      await p.page.click('#btn-coach-off');
      await pick(p.page, 0);
      await p.close();
      assert.deepEqual(p.errors, []);
    }
  });

  test('전설 안내를 읽는 중에 도박을 해도 안내가 깜빡이지 않는다', async () => {
    const p = await play([390, 844]);
    const s = p.game.state;
    put(s, [['test', 3], ['log', 0]]);
    s.money = 1000;
    await p.sync();
    await shows(p, /조합법/);
    await pick(p.page, 1);
    await p.page.evaluate(() => {
      const box = document.getElementById('coach')!;
      const w = window as unknown as { hid: number };
      w.hid = 0;
      new MutationObserver(() => void (box.classList.contains('hidden') && w.hid++)).observe(box, { attributes: true });
    });
    await p.page.click('#tp-audit');
    await until('도박', () => s.audits === 1);
    await settle(1300);
    assert.equal(await p.page.evaluate(() => (window as unknown as { hid: number }).hid), 0);
    assert.match(await text(p), /조합법/);
    assert.equal(await tips(p), 'audit');
    await p.close();
    assert.deepEqual(p.errors, []);
  });

  test('✕ 에 초점을 두고 Space 를 누르면 웨이브가 아니라 안내가 꺼진다', async () => {
    const p = await play([1280, 800]);
    await auditTip(p);
    await p.page.focus('#btn-coach-off');
    // 다른 단축키는 그대로 듣는다
    await p.page.keyboard.press('f');
    await until('빠르기', () => p.game.speed === 2);
    await p.page.keyboard.press('Space');
    await gone(p);
    await settle();
    assert.deepEqual([p.game.state.status, await tips(p)], ['build', 'audit']);
    await p.close();
  });

  test('서버가 판을 잃어 새 판이 되면 옛 판의 안내가 남지 않는다', async () => {
    const p = await play([390, 844]);
    await auditTip(p);
    await p.drop(true);
    p.reconnect();
    await p.page.waitForFunction(() => document.getElementById('money')!.textContent === '200');
    await settle(300);
    assert.equal(p.game.state.towers.length, 0);
    assert.equal(await visible(p), false);
    assert.equal(await tips(p), null);
    await p.close();
    assert.deepEqual(p.errors, []);
  });

  test('다른 탭이 끝낸 안내를 지우지 않는다', async () => {
    const p = await play([390, 844]);
    await auditTip(p);
    await p.page.evaluate(() => localStorage.setItem('cf-tips', 'octopus'));
    await p.page.click('#btn-coach-off');
    assert.deepEqual((await tips(p))!.split(',').sort(), ['audit', 'octopus']);
    await p.close();
  });
});
