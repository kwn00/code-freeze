import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RESUME_WINDOW_MS } from '@code-freeze/shared';
import { DROP_MS, NET_TEXT, WAKE_MS, connectingText } from './netmsg';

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

test('브라우저가 오프라인이라고 하면 바로 그렇게 말한다', () => {
  assert.equal(connectingText(0, false, false), NET_TEXT.offline);
  assert.equal(connectingText(0, false, true), NET_TEXT.offline);
});
