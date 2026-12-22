/**
 * 여러 화면 크기에서 독의 버튼이 화면 밖으로 나가거나 글이 잘리지 않는지, 도구를 골라도 맵 크기가 그대로인지 (4.0.1).
 * 판을 돌리는 법은 harness.ts
 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { LEGEND_IDS, RECIPES, type LegendId, type TowerId } from '@code-freeze/shared';
import { SIZES, broken, clickCell, play, put, stageSize } from './harness';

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
      const { page, game, sync, errors, close } = await play([390, 844], { deck: DECKS[legend] });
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
      await close();
      assert.deepEqual(errors, []);
      assert.equal(bad.length, 0, `${bad.length}곳\n${bad.slice(0, 40).join('\n')}`);
    });
  }
});
