import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LIMITED_RETRY_MS, WAKE_FOR_MS, WAKE_RETRY_MS, frontAnswer, retryWait } from './retry';

/** at 에 서버가 켜질 때, 켜진 뒤 붙기까지 더 기다리는 시간 (시도 자체에 걸리는 시간은 빼고) */
function lost(at: number, wait: (n: number, waited: number) => number): number {
  let t = 0;
  for (let n = 0; t < at; n++) t += wait(n, t);
  return t - at;
}

test('깨는 중인 서버: 켜진 뒤 2초 안에 붙는다 (예전에는 많게는 10초)', () => {
  let worst = 0;
  let before = 0;
  for (let at = 0; at < WAKE_FOR_MS - WAKE_RETRY_MS; at += 100) {
    worst = Math.max(worst, lost(at, (n, w) => retryWait(n, w, true)));
    before = Math.max(before, lost(at, (n) => Math.min(10_000, 500 * 2 ** n)));
  }
  assert.ok(worst <= WAKE_RETRY_MS, `${worst}ms`);
  assert.ok(before > 9_000);
});

test('짧게 끊긴 것은 바로 다시, 오래 답이 없으면 10초마다', () => {
  assert.equal(retryWait(0, 0, true), 500);
  assert.equal(retryWait(1, 500, true), 1000);
  assert.equal(retryWait(40, WAKE_FOR_MS, true), 10_000);
});

test('앞단이 깨우기를 미루는 동안(429)은 5초마다: 2초마다 몰아 묻지 않고, 10초까지 늘리지도 않는다', () => {
  assert.deepEqual([0, 1, 5, 60].map((n) => retryWait(n, 0, true, 'limited')), Array(4).fill(LIMITED_RETRY_MS));
  assert.equal(retryWait(0, 0, true, 'asleep'), retryWait(0, 0, true));
  assert.equal(retryWait(40, WAKE_FOR_MS, true, 'limited'), 10_000);
  assert.equal(retryWait(0, WAKE_FOR_MS, true, 'limited'), LIMITED_RETRY_MS, '오래 기다린 뒤에 다시 시작해도 더 잦지 않게');
});

test('우리 서버가 거절한 것(429 등)은 사이를 늘린다', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 60].map((n) => retryWait(n, 0, false)), [500, 1000, 2000, 4000, 8000, 10_000, 10_000]);
});

test('앞단이 대신 답했는지: 5xx 와 429 (4.3.1). 우리 서버의 오류(JSON)와 다른 상태는 아니다', () => {
  const res = (status: number, type: string | null, routing: string | null = null) => ({ status, headers: { get: (k: string) => (k === 'content-type' ? type : k === 'x-render-routing' ? routing : null) } });
  for (const s of [502, 503, 504, 522]) {
    assert.equal(frontAnswer(res(s, 'text/html; charset=utf-8')), 'asleep');
    assert.equal(frontAnswer(res(s, null)), 'asleep');
    assert.equal(frontAnswer(res(s, 'application/json')), null);
  }
  for (const t of ['text/html', 'text/plain', null]) assert.equal(frontAnswer(res(429, t)), 'limited');
  assert.equal(frontAnswer(res(429, 'application/json; charset=utf-8')), null, '우리 서버의 요청 제한');
  // 운영에서 본 머리: 내용 형식이 무엇이든 Render 의 답이다
  assert.equal(frontAnswer(res(429, 'application/json', 'hibernate-rate-limited')), 'limited');
  assert.equal(frontAnswer(res(503, 'application/json', 'hibernate-pending-wake')), 'asleep');
  assert.equal(frontAnswer(res(200, 'application/json', 'hibernate-pending-wake')), null);
  for (const s of [200, 403, 404]) assert.equal(frontAnswer(res(s, 'text/html')), null);
});
