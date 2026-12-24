import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RESUME_WINDOW_MS } from '@code-freeze/shared';
import { DROP_MS, LATE_TEXT, NET_TEXT, SAY_MS, WAKE_MS, WAKING_TEXT, connectingText, titleText } from './netmsg';

test('타이틀에서 연결하는 중: 1분까지는 잠든 서버, 그보다 오래면 통신을 확인해 보라고', () => {
  assert.equal(connectingText(0, true, false), NET_TEXT.waking);
  assert.equal(connectingText(60_000, true, false), NET_TEXT.waking);
  assert.ok(WAKE_MS > 60_000); // 깨는 데 길면 1분: 그 전에 통신 탓을 하지 않는다
  assert.equal(connectingText(WAKE_MS, true, false), NET_TEXT.slow);
  assert.ok(!NET_TEXT.slow.includes('잠든'));
});

test('판을 하던 중에 끊김: 서버는 깨어 있었으니 더 일찍 통신을 의심한다', () => {
  assert.equal(connectingText(0, true, true), NET_TEXT.dropped);
  assert.ok(DROP_MS < WAKE_MS);
  assert.equal(connectingText(DROP_MS, true, true), NET_TEXT.droppedSlow);
  assert.ok(NET_TEXT.droppedSlow.includes(`${RESUME_WINDOW_MS / 60_000}분`));
});

test('서버의 앞단이 답하고 있으면 오래 걸려도 통신 탓을 하지 않는다 (4.3.1)', () => {
  assert.equal(connectingText(0, true, false, true), NET_TEXT.waking);
  assert.equal(connectingText(WAKE_MS, true, false, true), NET_TEXT.late);
  assert.equal(connectingText(0, true, true, true), NET_TEXT.dropped);
  assert.equal(connectingText(DROP_MS, true, true, true), NET_TEXT.restarting);
  assert.equal(connectingText(WAKE_MS, false, false, true), NET_TEXT.offline);
  for (const t of [NET_TEXT.late, NET_TEXT.restarting, LATE_TEXT]) assert.doesNotMatch(t, /Wi-Fi|데이터/);
  assert.doesNotMatch(NET_TEXT.restarting, /지켜 둬요/); // 다시 켜진 서버에는 하던 판이 없다
});

test('시작을 누르기 전: 금방 답하면 아무 말도 없고, 깨는 중, 늦게 깨는 중 (4.3.1)', () => {
  assert.equal(titleText(SAY_MS - 1, true, true), '');
  assert.equal(titleText(SAY_MS, true, false), WAKING_TEXT);
  assert.equal(titleText(WAKE_MS - 1, true, true), WAKING_TEXT);
  assert.equal(titleText(WAKE_MS, true, true), LATE_TEXT);
  assert.equal(titleText(WAKE_MS, true, false), NET_TEXT.slow);
  assert.equal(titleText(SAY_MS, false, true), NET_TEXT.offline);
});

test('브라우저가 오프라인이라고 하면 바로 그렇게 말한다', () => {
  assert.equal(connectingText(0, false, false), NET_TEXT.offline);
  assert.equal(connectingText(0, false, true), NET_TEXT.offline);
});
