import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SFX, type SfxId } from './audio';

const WAVES = new Set(['sine', 'square', 'sawtooth', 'triangle', 'noise']);

test('효과음: 소리마다 음이 있고, 값이 들을 수 있는 범위 안이다', () => {
  for (const [id, sfx] of Object.entries(SFX)) {
    assert.ok(sfx.tones.length > 0, `${id}: 음이 없다`);
    assert.ok(Number.isFinite(sfx.gap) && sfx.gap >= 0, `${id}: gap`);
    for (const t of sfx.tones) {
      assert.ok(WAVES.has(t.wave), `${id}: 모르는 파형 ${t.wave}`);
      for (const f of [t.f, t.to ?? t.f]) assert.ok(f >= 20 && f <= 12000, `${id}: 주파수 ${f}`);
      assert.ok(t.dur > 0 && t.dur <= 1, `${id}: 길이 ${t.dur}`);
      assert.ok((t.at ?? 0) >= 0 && (t.at ?? 0) < 2, `${id}: 시작 ${t.at}`);
      // 큰 소리가 갑자기 나지 않게 (2.x 의 가장 큰 소리 수준)
      assert.ok(t.vol > 0 && t.vol <= 0.2, `${id}: 크기 ${t.vol}`);
    }
  }
});

test('3.0.0 의 동작마다 소리가 있다 (깔기 · 합치기 · 옮기기 · 강화 · 지우기)', () => {
  const need: SfxId[] = ['install', 'merge', 'move', 'update', 'uninstall'];
  for (const id of need) assert.ok(SFX[id]?.tones.length, id);
  // 깔기와 합치기는 새로 만든 소리 (다른 소리를 빌려 쓰지 않는다)
  const key = (id: SfxId): string => JSON.stringify(SFX[id].tones);
  const others = (Object.keys(SFX) as SfxId[]).filter((k) => k !== 'install' && k !== 'merge').map(key);
  assert.ok(!others.includes(key('install')) && !others.includes(key('merge')));
  assert.notEqual(key('install'), key('merge'));
  // 합치기 소리는 깔기보다 길고 화려하다 (더 드문 일이라)
  const end = (id: SfxId): number => Math.max(...SFX[id].tones.map((t) => (t.at ?? 0) + t.dur));
  assert.ok(end('merge') > end('install'));
});

test('4.0.0 도박: 붙었을 때와 안 붙었을 때 소리가 다르고, 합치기 소리를 빌려 쓰지 않는다', () => {
  const key = (id: SfxId): string => JSON.stringify(SFX[id].tones);
  assert.ok(SFX.audit.tones.length && SFX.audit_fail.tones.length);
  assert.notEqual(key('audit'), key('audit_fail'));
  assert.notEqual(key('audit'), key('merge'));
});
