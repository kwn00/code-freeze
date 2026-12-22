import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_MAP, ENEMY_IDS, MAP_IDS, MAPS, type EnemyId, type LossReport, type MapId } from '@code-freeze/shared';
import { celebrationOf, checkLoss, lossLines, rankText, resultTexts, waveLabel } from './result';

test('순위 줄은 어느 맵의 순위표인지 적는다', () => {
  for (const map of MAP_IDS) {
    const name = MAPS[map].name;
    assert.equal(rankText({ map, best: 3, rank: 5, cleared: 4 }), `🏆 내 최고 기록! ${name} 순위표 3등이에요.`);
    assert.equal(rankText({ map, best: null, rank: 5, cleared: 4 }), `${name} 모든 판 순위 5등 · 내 최고 기록은 그대로예요.`);
    assert.equal(rankText({ map, best: null, rank: null, cleared: 0 }), '스프린트를 하나 이상 막으면 순위표에 올라요.');
    assert.equal(rankText({ map, best: null, rank: null, cleared: 4 }), '');
  }
});

test('서버에서 온 값이 이상하면: 맵은 기본 맵, 숫자가 아닌 순위는 없는 것으로', () => {
  assert.ok(rankText({ map: '<b>' as MapId, best: 1, rank: null, cleared: 1 }).includes(MAPS[DEFAULT_MAP].name));
  assert.equal(rankText({ map: DEFAULT_MAP, best: '1' as unknown as number, rank: null, cleared: 3 }), '');
});

test('위 막대의 스프린트 글: 30 까지, 4막(40 까지), 그 뒤 야근 (4.0.0)', () => {
  assert.equal(waveLabel(0), '0/30');
  assert.equal(waveLabel(30), '30/30');
  assert.equal(waveLabel(31), '31/40');
  assert.equal(waveLabel(40), '40/40');
  assert.equal(waveLabel(41), '야근 1');
});

test('축하 화면: 30 은 프리즈 성공 뒤 4막, 40 은 새해 배포 성공 뒤 야근', () => {
  assert.match(celebrationOf('freeze').title, /프리즈 성공/);
  assert.match(celebrationOf('freeze').next[0], /4막/);
  assert.match(celebrationOf('deploy').title, /새해 배포 성공/);
  assert.match(celebrationOf('deploy').next[0], /야근/);
});

test('결과 글: 4막과 야근을 나눠 적는다', () => {
  const base = { lives: 10, kills: 500 };
  assert.match(resultTexts({ ...base, won: true, reason: 'lost', cleared: 34 }).text, /4막 4일/);
  assert.match(resultTexts({ ...base, won: true, reason: 'lost', cleared: 40 }).title, /새해 배포 성공/);
  const ot = resultTexts({ ...base, won: true, reason: 'lost', cleared: 47 });
  assert.match(ot.text, /야근 7일/);
  assert.match(resultTexts({ ...base, won: true, reason: 'retired', cleared: 47 }).code, /야근 7일/);
  assert.match(resultTexts({ ...base, won: true, reason: 'retired', cleared: 33 }).code, /4막 3일/);
  assert.equal(resultTexts({ ...base, won: false, reason: 'lost', cleared: 12 }).title, '💥 장애 발생');
});

test('결과 글: 고리 맵에서 OOM 으로 지면 그렇게 적는다 (4.0.0)', () => {
  const base = { lives: 12, kills: 300 };
  const t = resultTexts({ ...base, won: false, reason: 'oom', cleared: 18 });
  assert.equal(t.title, '💥 OOM Killed');
  assert.match(t.code, /Out of memory/);
  assert.match(t.text, /OOM/);
  assert.match(resultTexts({ ...base, won: true, reason: 'oom', cleared: 34 }).title, /4막에 OOM/);
  assert.doesNotMatch(resultTexts({ ...base, won: false, reason: 'lost', cleared: 18 }).code, /memory/);
});

test('순위 줄: 내 최고가 얼마나 늘었는지, 얼마나 남았는지 (4.2.0)', () => {
  const map = DEFAULT_MAP;
  assert.equal(rankText({ map, best: 1, rank: 1, cleared: 24, prev: 19 }), '🏆 내 최고 기록! 19 → 24 스프린트, main 브랜치 순위표 1등이에요.');
  assert.equal(rankText({ map, best: 1, rank: 1, cleared: 39, prev: 39 }), '🏆 내 최고 기록! main 브랜치 순위표 1등이에요. 새해 배포까지 1 스프린트!', '같은 스프린트에서 가용성 · 시간으로 이겼다');
  assert.equal(rankText({ map, best: null, rank: 2, cleared: 19, prev: 24 }), 'main 브랜치 모든 판 순위 2등 · 내 최고 24 까지 5 스프린트 남았어요.');
  assert.equal(rankText({ map, best: null, rank: 2, cleared: 24, prev: 24 }), 'main 브랜치 모든 판 순위 2등 · 내 최고와 같은 24 스프린트예요.');
  // 이정표는 이 판에서 센다: 3 에서 진 판에 '프리즈 성공까지 2' 라고 하지 않는다
  assert.equal(rankText({ map, best: null, rank: 2, cleared: 3, prev: 28 }), 'main 브랜치 모든 판 순위 2등 · 내 최고 28 까지 25 스프린트 남았어요.');
  assert.match(rankText({ map, best: null, rank: 2, cleared: 26, prev: 28 }), /2 스프린트 남았어요\. 프리즈 성공까지 4 스프린트!$/);
  // 순위표(50등) 밖의 새 최고: best 도 rank 도 없다
  assert.equal(rankText({ map, best: null, rank: null, cleared: 8, prev: 5 }), '🏆 내 최고 기록! 5 → 8 스프린트예요.');
  assert.equal(rankText({ map, best: null, rank: null, cleared: 3, prev: 45 }), '내 최고 45 까지 42 스프린트 남았어요.', '순위 밖이어도');
  for (const prev of [0, -1, 1.5, '9' as unknown as number]) assert.equal(rankText({ map, best: null, rank: 5, cleared: 4, prev }), 'main 브랜치 모든 판 순위 5등 · 내 최고 기록은 그대로예요.', String(prev));
});

const no = (k: EnemyId): number => ENEMY_IDS.indexOf(k);
test('장애 보고서의 글 (4.2.0): 뚫은 것, 남은 보스, 이미 깎인 채로 시작했는지', () => {
  const r: LossReport = { from: 7, leaks: [[no('legacy_code'), 5, 1, 38], [no('race_condition'), 2, 2, 10]], before: [no('null_ptr'), 9], boss: [no('boss_bug'), 80, 2] };
  assert.deepEqual(lossLines(r, 'main'), [
    '⛔ 👑 레거시 코드 −5 · 체력 38% 남기고 닿음',
    '⛔ 레이스 컨디션 ×2 −2',
    '⛔ 남은 👑 왕버그 ×2 · 체력 80%',
    '🖥️ 시작할 때 이미 가용성 7 · 앞에서 NullPointerException −9',
  ]);
  // 고리 맵: 닿는 곳이 없다
  assert.deepEqual(lossLines({ from: 20, leaks: [[no('legacy_code'), 20, 2, 38], [no('typo'), 3, 3, 10]] }, 'loop'), ['⛔ 👑 레거시 코드 −20 · 2바퀴', '⛔ 오타 −3 · 3바퀴']);
  assert.deepEqual(lossLines({ from: 20, leaks: [[no('boss_bug'), 20, 2, 38]], boss: [no('boss_bug'), 49, 2] }, 'loop'), ['⛔ 👑 왕버그 −20 · 2바퀴', '⛔ 남은 👑 왕버그 ×2 · 체력 49%']);
  assert.deepEqual(lossLines({ from: 5, leaks: [], before: [no('typo'), 15], crowd: [[no('typo'), 50], [no('bug'), 28]] }, 'loop'), ['🐛 맵에 오타 50마리 · 버그 28마리 쌓였어요'], 'OOM 은 가용성 때문에 진 것이 아니다');
});

test('장애 보고서: 서버에서 온 값이 이상하면 그 줄만, 통째로 이상하면 모두 뺀다', () => {
  for (const bad of [undefined, null, 'x', [], {}, { from: '7', leaks: [] }, { from: 7, leaks: 'x' }]) {
    assert.equal(checkLoss(bad), null);
    assert.deepEqual(lossLines(bad, 'main'), []);
  }
  const r = checkLoss({ from: 20, leaks: [[999, 1, 1, 1], [0, -1, 1, 1], [0, 1, 1, 101], [0, 1, 1], ['0', 1, 1, 1], [0, 3, 1, 50]], before: [0, 1.5], boss: [-1, 1, 1], crowd: [[0, 5], ['<b>', 2]] });
  assert.deepEqual(r, { from: 20, leaks: [[0, 3, 1, 50]], crowd: [[0, 5]] });
});
