import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_MAP, MAP_IDS, MAPS, type MapId } from '@code-freeze/shared';
import { celebrationOf, rankText, resultTexts, waveLabel } from './result';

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
