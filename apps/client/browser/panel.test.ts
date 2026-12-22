/** 도구 패널: 한 번 더 묻기 (지우기 · 도박), 조합 버튼과 안내 줄, 버튼 색. 판을 돌리는 법은 harness.ts */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { isLegend } from '@code-freeze/shared';
import { SIZES, broken, clickCell, pick, play, put, settle, until } from './harness';

/** CSS 변수의 색과 버튼 바탕색이 같은지 */
const bgIs = (page: Awaited<ReturnType<typeof play>>['page'], id: string, name: string): Promise<boolean> =>
  page.evaluate(
    ([i, n]) => {
      const e = document.createElement('i');
      e.style.color = `var(${n})`;
      document.body.append(e);
      const c = getComputedStyle(e).color;
      e.remove();
      return getComputedStyle(document.getElementById(i!)!).backgroundColor === c;
    },
    [id, name],
  );

describe('도구 패널', { concurrency: 3 }, () => {
  test('전설 도구는 두 번 눌러야 지워지고, 돌려받는 SP 가 없다고 보인다. 낮은 ★ 은 한 번에', async () => {
    const { page, game, sync, errors, close } = await play([360, 740]);
    const s = game.state;
    put(s, [
      ['cicd', 0],
      ['log', 0],
    ]);
    await sync();
    await pick(page, 0);
    assert.equal(await page.textContent('#tp-un-sub'), '0 SP');
    const money = s.money;
    await page.click('#tp-uninstall');
    await page.waitForSelector('#tp-uninstall.is-armed');
    assert.equal(await page.textContent('#tp-un-main'), '한 번 더!');
    await settle(1800);
    assert.ok(s.towers.some((t) => isLegend(t.kind)), '한 번으로는 지워지지 않는다');
    await page.click('#tp-uninstall');
    await until('두 번째에 지워진다', () => !s.towers.some((t) => isLegend(t.kind)));
    assert.equal(s.money, money);
    await page.waitForSelector('#tower-panel.is-away', { state: 'attached' });
    await pick(page, 1);
    await page.click('#tp-uninstall');
    await until('낮은 ★ 은 한 번에', () => s.towers.length === 0);
    await close();
    assert.deepEqual(errors, []);
  });

  test('★4 부터 도박은 두 번 눌러야 걸린다 (버튼 · A 키). ★3 까지는 한 번에 (4.1.0)', async () => {
    const { page, game, sync, errors, close } = await play([360, 740]);
    const s = game.state;
    put(s, [
      ['log', 3],
      ['duck', 2],
      ['ai', 3],
    ]);
    s.money = 5000;
    await sync();
    await pick(page, 0);
    await page.click('#tp-audit');
    await page.waitForSelector('#tp-audit.is-armed');
    assert.equal(await page.textContent('#tp-audit-main'), '한 번 더!');
    assert.ok(await bgIs(page, 'tp-audit', '--red'), '빨강');
    assert.equal(await page.locator('#tp-uninstall.is-armed').count(), 0, '지우기 버튼은 그대로');
    assert.deepEqual(await broken(page), []);
    // 다른 ★4 를 고르면 처음부터: 앞에서 누른 것이 넘어가지 않는다
    await settle(400);
    await pick(page, 2);
    await page.keyboard.press('a');
    await page.waitForSelector('#tp-audit.is-armed');
    await settle();
    assert.equal(s.audits, 0, '한 번으로는 걸리지 않는다');
    // 기다리면 풀린다 (2.5초)
    await page.waitForSelector('#tp-audit:not(.is-armed)');
    await page.keyboard.press('a');
    await page.waitForSelector('#tp-audit.is-armed');
    // 지우기는 따로 묻는다: 도박을 한 번 눌러 둔 것이 지우기로 넘어가지 않는다
    await settle(400);
    await page.click('#tp-uninstall');
    await page.waitForSelector('#tp-uninstall.is-armed');
    await settle();
    assert.equal(s.towers.length, 3);
    await page.keyboard.press('a');
    await settle(400);
    await page.keyboard.press('a');
    await until('두 번째에 걸린다', () => s.audits === 1);
    await pick(page, 1);
    await page.click('#tp-audit');
    await until('★3 은 한 번에', () => s.audits === 2);
    await close();
    assert.deepEqual(errors, []);
  });

  test('두 번 톡톡 치거나 Enter 를 누르고 있어도 확인으로 치지 않는다 (4.1.0)', async () => {
    const { page, game, sync, close } = await play([360, 740]);
    const s = game.state;
    put(s, [['log', 3]]);
    s.money = 50_000;
    await sync();
    await pick(page, 0);
    for (const id of ['#tp-audit', '#tp-uninstall']) {
      await page.dblclick(id);
      await page.waitForSelector(`${id}.is-armed`);
      await settle();
      assert.deepEqual([s.audits, s.towers.length], [0, 1], `${id} 두 번 톡톡`);
      await page.waitForSelector(`${id}:not(.is-armed)`);
      await page.focus(id);
      // 누르고 있기: 처음 하나 뒤로는 자동 반복 (0.5초 뒤부터 33ms 간격)
      await page.keyboard.down('Enter');
      await settle(500);
      for (let i = 0; i < 10; i++) {
        await page.keyboard.down('Enter');
        await settle(33);
      }
      await page.keyboard.up('Enter');
      await settle();
      assert.deepEqual([s.audits, s.towers.length], [0, 1], `${id} 누르고 있기`);
      await page.waitForSelector(`${id}:not(.is-armed)`);
    }
    await close();
  });

  test('답이 오기 전에 이어 눌러도 방금 ★4 가 된 도구에 확인 없이 걸리지 않는다 (도박 · 합치기, 왕복 300ms. 4.1.0)', async () => {
    const { page, game, sync, close } = await play([390, 844], { rtt: 300 });
    const s = game.state;
    // 늘 붙고, 합치면 늘 덱의 첫 도구
    (game as unknown as { rng: () => number }).rng = () => 0;
    s.money = 50_000;
    put(s, [['log', 2]]);
    await sync();
    await pick(page, 0);
    for (let i = 0; i < 3; i++) {
      await page.keyboard.press('a');
      await settle(80);
    }
    await until('첫 도박', () => s.audits > 0);
    await settle(600);
    assert.deepEqual([s.audits, s.towers[0]!.level], [1, 3], '★3 에 한 번만 걸렸다');
    put(s, [
      ['log', 2],
      ['log', 2],
    ]);
    await sync();
    await page.waitForFunction(() => document.getElementById('tower-panel')!.classList.contains('is-away'));
    await pick(page, 0);
    await page.keyboard.press('m');
    await settle(80);
    await page.keyboard.press('a');
    await settle(700);
    assert.deepEqual([s.towers.length, s.towers[0]!.level, s.audits], [1, 3, 1], '합치기만 됐다');
    // 결과가 온 뒤에는 다시 된다
    await page.waitForSelector('#tp-audit:not(.is-armed)');
    await page.keyboard.press('a');
    await page.waitForSelector('#tp-audit.is-armed');
    await settle(400);
    await page.keyboard.press('a');
    await until('확인하면 걸린다', () => s.audits === 2);
    await close();
  });

  test('낮은 ★ 의 도박은 답이 늦어도 이어서 다 걸리고, 서버가 받지 않은 도박은 조금 뒤 다시 걸 수 있다 (4.1.0)', async () => {
    const { page, game, sync, close } = await play([390, 844], { rtt: 400 });
    const s = game.state;
    // 늘 안 붙는다: ★ 은 그대로 다른 도구로
    let n = 0;
    (game as unknown as { rng: (k: number) => number }).rng = (k) => (k === 100 ? 99 : n++ % k);
    s.money = 50_000;
    put(s, [['log', 0]]);
    await sync();
    await pick(page, 0);
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press('a');
      await settle(150);
    }
    await until('★1 도박 여섯 번', () => s.audits === 6);
    // 두 결과가 누름 사이에 함께 와도 (안 붙음 → 붙음, ★2 → ★3) 다 센다: 답이 다 온 뒤에는 바로 걸린다
    put(s, [['log', 1]]);
    await sync();
    await page.waitForFunction(() => document.getElementById('tower-panel')!.classList.contains('is-away'));
    await pick(page, 0);
    let roll = 0;
    (game as unknown as { rng: (k: number) => number }).rng = (k) => (k === 100 ? (roll++ === 0 ? 99 : 0) : 0);
    await page.keyboard.press('a');
    await settle(200);
    await page.keyboard.press('a');
    await until('둘 다', () => s.audits === 8);
    assert.equal(s.towers[0]!.level, 2);
    await settle(700);
    await page.keyboard.press('a');
    await until('바로 걸린다', () => s.audits === 9, 1500);
    (game as unknown as { rng: (k: number) => number }).rng = (k) => (k === 100 ? 99 : n++ % k);
    // 서버가 첫 도박을 받지 않은 것처럼 (그사이 SP 를 다른 데 쓴 때 등)
    put(s, [['log', 2]]);
    await sync();
    await page.waitForFunction(() => document.getElementById('tower-panel')!.classList.contains('is-away'));
    await pick(page, 0);
    const handle = game.handle.bind(game);
    let lost = 0;
    game.handle = (m) => void (m.t === 'audit' && lost++ === 0 ? 0 : handle(m));
    await page.keyboard.press('a');
    await settle(800);
    await page.keyboard.press('a');
    await settle(800);
    assert.deepEqual([lost, s.audits], [1, 9], '답을 기다리는 동안은 보내지 않는다');
    await settle(3800);
    await page.keyboard.press('a');
    await until('다시 걸린다', () => s.audits === 10);
    // SP 가 모자라면 기다리는 중이어도 까닭을 말한다
    s.money = 0;
    await sync();
    await page.keyboard.press('a');
    await page.waitForFunction(() => /SP 가 모자라요/.test(document.getElementById('banner')!.textContent!));
    await close();
  });

  test('패널의 ✕ 나 지우기를 두 번 톡톡 쳐도 밑에 드러난 칸의 npm update 가 걸리지 않는다 (4.1.0)', async () => {
    for (const size of [[320, 568], [390, 844], [844, 390], [1280, 800]] as const)
      for (const id of ['#tp-close', '#tp-uninstall']) {
        const { page, game, sync, close } = await play(size);
        const s = game.state;
        put(s, [['log', 0]]);
        s.money = 1000;
        await sync();
        await pick(page, 0);
        const r = (await page.locator(id).boundingBox())!;
        const [x, y] = [r.x + r.width / 2, r.y + r.height / 2];
        await page.mouse.click(x, y);
        await settle(150);
        await page.mouse.click(x, y);
        await page.waitForSelector('#tower-panel.is-away', { state: 'attached' });
        await settle(500);
        assert.deepEqual(s.ups, [0, 0, 0, 0, 0], `${size.join('x')} ${id}`);
        // 막는 것은 겹치는 칸뿐이다: 닫자마자 다른 칸은 바로 눌린다
        put(s, [['log', 0]]);
        await sync();
        await pick(page, 0);
        await page.mouse.click(x, y);
        await page.click('.slot');
        await until('npm update', () => s.ups[0] === 1);
        await close();
      }
  });

  test('"한 번 더!" 로 바뀌어도 버튼이 비켜나지 않아 같은 자리를 두 번 누르면 된다. 너무 빠르면 알려 준다 (4.1.0)', async () => {
    for (const size of [[360, 740], [412, 915], [1280, 800]] as const) {
      const { page, game, sync, close } = await play(size);
      const s = game.state;
      put(s, [['log', 3]]);
      s.money = 5000;
      await sync();
      await pick(page, 0);
      const r = (await page.locator('#tp-uninstall').boundingBox())!;
      const press = (): Promise<void> => page.mouse.click(r.x + 4, r.y + r.height / 2);
      await press();
      await settle(100);
      await press();
      await page.waitForFunction(() => /조금 천천히/.test(document.getElementById('banner')!.textContent!));
      await settle(450);
      assert.equal(s.towers.length, 1);
      await press();
      await until(`${size.join('x')}: 지워진다`, () => s.towers.length === 0);
      await close();
    }
  });

  test('도박을 한 번 누르면 옮기기 모드는 끝난다: 그만두려고 누른 빈칸으로 도구가 옮겨지지 않는다 (4.1.0)', async () => {
    const { page, game, sync, close } = await play([390, 844]);
    const s = game.state;
    put(s, [['log', 3]]);
    s.money = 5000;
    await sync();
    await pick(page, 0);
    await page.keyboard.press('v');
    assert.match((await page.textContent('#build-hint'))!, /git mv/);
    await page.keyboard.press('a');
    await page.waitForSelector('#tp-audit.is-armed');
    await clickCell(page, 8, 9);
    await page.waitForSelector('#tower-panel.is-away', { state: 'attached' });
    await settle();
    assert.deepEqual([s.towers[0]!.col, s.towers[0]!.row], [0, 3]);
    await close();
  });

  test('전설 재료가 다 모이면 안내 줄이 바로 알려 준다: 방금 합친 도구를 고른 채로도, 짝이 있거나 꽉 찼을 때도 (4.1.0)', async () => {
    const { page, game, sync, errors, close } = await play([390, 844], { storage: { 'cf-tips': 'audit,octopus' } });
    const s = game.state;
    const hint = (): Promise<string | null> => page.textContent('#build-hint');
    const at = s.deck.indexOf('revert');
    (game as unknown as { rng: () => number }).rng = () => at;
    put(s, [
      ['test', 3],
      ['ai', 3],
      ['revert', 2],
      ['revert', 2],
      ['test', 0],
    ]);
    await sync();
    assert.doesNotMatch((await hint())!, /전설/);
    await pick(page, 2);
    await page.click('#tp-merge');
    await page.waitForFunction(() => document.getElementById('build-hint')!.textContent === '✨ 전설 준비 끝: 🐙 버튼을 누르면 합쳐져요');
    // 같은 종류의 낮은 ★ 을 고르면: ★4 를 고르라고 한다 (버튼 글이 비지 않는다)
    await pick(page, 4);
    assert.match((await hint())!, /★4 .*하나를 누르고 🐙 버튼/);
    assert.equal(await page.textContent('#tp-oc-sub'), '★4 를 골라요');
    assert.match((await page.getAttribute('#tp-octopus', 'aria-label'))!, /★4 이상인 재료를 고르면 전설 도구를 만들 수 있어요 \(CI\/CD/);
    await page.keyboard.press('o');
    assert.match((await page.textContent('#banner'))!, /아직 ★4 가 아니에요/);
    for (const [w, h] of SIZES) {
      await page.setViewportSize({ width: w, height: h });
      assert.deepEqual(await broken(page), [], `${w}x${h}`);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await broken(page);
    // 재료가 아닌 도구를 고르면 그 도구의 설명
    put(s, [['log', 0], ['log', 0], ['test', 3], ['ai', 3], ['revert', 3]]);
    await sync();
    await pick(page, 0);
    assert.doesNotMatch((await hint())!, /전설/);
    await clickCell(page, 0, 3);
    await page.waitForSelector('#tower-panel.is-away', { state: 'attached' });
    assert.match((await hint())!, /전설 준비 끝/, '합칠 짝(log)이 있어도 먼저');
    for (const [w, h] of SIZES) {
      await page.setViewportSize({ width: w, height: h });
      await broken(page);
      assert.ok(await page.evaluate(() => { const e = document.getElementById('build-hint')!; return e.scrollWidth <= e.clientWidth + 1 && e.scrollHeight <= e.clientHeight + 4; }), `안내 줄이 잘림 ${w}x${h}`);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    s.towers = Array.from({ length: 20 }, (_, i) => ({ id: s.nextId++, kind: s.deck[i % 5]!, col: i % 9, row: Math.floor(i / 9), level: i < 5 ? 3 : 0, cd: 0, aim: 0 }));
    await sync();
    assert.match((await hint())!, /전설 준비 끝/, 'ulimit 이 찼어도 먼저');
    await close();
    assert.deepEqual(errors, []);
  });

  test('도박 버튼은 노랑, 조합 버튼은 주황 (보통 버튼 색에 덮이지 않는다)', async () => {
    const { page, game, sync, errors, close } = await play([1280, 800]);
    put(game.state, [
      ['test', 3],
      ['ai', 3],
      ['revert', 3],
    ]);
    game.state.money = 9999;
    await sync();
    await pick(page, 0);
    assert.ok(await bgIs(page, 'tp-audit', '--yellow'), '도박');
    assert.ok(await bgIs(page, 'tp-octopus', '--orange'), '조합');
    await close();
    assert.deepEqual(errors, []);
  });
});
