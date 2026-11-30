import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseClientMsg } from './protocol';
import { sanitizeName } from './names';

const TOKEN = 'a'.repeat(40);

test('올바른 의도만 받는다', () => {
  assert.deepEqual(parseClientMsg(JSON.stringify({ t: 'build', kind: 'log', col: 0, row: 0 })), { t: 'build', kind: 'log', col: 0, row: 0 });
  assert.deepEqual(parseClientMsg('{"t":"wave"}'), { t: 'wave' });
  assert.deepEqual(parseClientMsg('{"t":"speed","s":3}'), { t: 'speed', s: 3 });
  assert.deepEqual(parseClientMsg('{"t":"speed","s":5}'), { t: 'speed', s: 5 });
  assert.deepEqual(parseClientMsg(JSON.stringify({ t: 'hello', v: 1, token: TOKEN, name: '버그헌터' })), { t: 'hello', v: 1, token: TOKEN, name: '버그헌터' });
});

test('돈·체력·시간 같은 값을 보내는 통로는 없고, 모양이 틀린 것은 버린다', () => {
  const bad = [
    'not json',
    '[]',
    'null',
    '{"t":"money","amount":9999}',
    '{"t":"lives","n":99}',
    '{"t":"step","n":1000}',
    '{"t":"build","kind":"nuke","col":0,"row":0}',
    '{"t":"build","kind":"log","col":-1,"row":0}',
    '{"t":"build","kind":"log","col":9,"row":0}',
    '{"t":"build","kind":"log","col":1.5,"row":0}',
    '{"t":"build","kind":"__proto__","col":0,"row":0}',
    '{"t":"speed","s":10}',
    '{"t":"speed","s":4}',
    '{"t":"speed","s":6}',
    '{"t":"speed","s":0}',
    '{"t":"pause","on":"yes"}',
    '{"t":"upgrade","id":-1}',
    '{"t":"sell","id":"1"}',
    '{"t":"hello","v":1,"token":"short","name":"x"}',
    `{"t":"hello","v":1,"token":"${TOKEN}","name":"x","resume":"../../etc"}`,
  ];
  for (const raw of bad) assert.equal(parseClientMsg(raw), null, raw);
});

test('이름은 정리해서 쓴다 (보이지 않는 글자·태그·너무 긴 이름)', () => {
  assert.equal(sanitizeName('<script>alert(1)</script>'), 'scriptalert1');
  assert.equal(sanitizeName('ㅤㅤ'), 'anonymous');
  assert.equal(sanitizeName('   '), 'anonymous');
  assert.equal(sanitizeName('가'.repeat(30)), '가'.repeat(12));
  assert.equal(sanitizeName(123), 'anonymous');
  assert.equal(sanitizeName('a​b'), 'ab');
});

test('익명 이름은 닉네임 규칙을 통과하고 12자 안이다', async () => {
  const { anonName, isCleanName } = await import('./names');
  for (const n of [0, 7, 1234, 9999]) {
    assert.ok(isCleanName(anonName(n)), anonName(n));
    assert.ok(Array.from(anonName(n)).length <= 12);
  }
  assert.equal(anonName(7), '익명 개발자 0007');
});

test('2.1.0 맵: 새 판(hello)·다시 시작(restart)에 맵 이름만 받는다 (모르는 맵은 버린다)', async () => {
  const { MAP_IDS } = await import('./content');
  for (const map of MAP_IDS) {
    assert.deepEqual(parseClientMsg(JSON.stringify({ t: 'hello', v: 4, token: TOKEN, name: 'a', map })), { t: 'hello', v: 4, token: TOKEN, name: 'a', map });
    assert.deepEqual(parseClientMsg(JSON.stringify({ t: 'restart', map })), { t: 'restart', map });
  }
  assert.deepEqual(parseClientMsg('{"t":"restart"}'), { t: 'restart' });
  for (const map of ['nope', '', 'MAIN', '__proto__', 'constructor', 1, null, ['main'], { id: 'main' }]) {
    assert.equal(parseClientMsg(JSON.stringify({ t: 'hello', v: 4, token: TOKEN, name: 'a', map })), null, JSON.stringify(map));
    assert.equal(parseClientMsg(JSON.stringify({ t: 'restart', map })), null, JSON.stringify(map));
  }
});

test('2.1.0 맵: 가장 긴 hello (토큰·12자 이름에 이어 하기 키 또는 가장 긴 맵 이름)도 메시지 크기 한도 안이다', async () => {
  const { MAP_IDS } = await import('./content');
  const { MAX_CLIENT_MSG_BYTES } = await import('./constants');
  // 서버 토큰: uuid.만료시각.서명(base64url 43자). 이름은 4바이트 글자 12자
  const token = `${'0'.repeat(8)}-${'0'.repeat(4)}-${'0'.repeat(4)}-${'0'.repeat(4)}-${'0'.repeat(12)}.${'9'.repeat(13)}.${'A'.repeat(43)}`;
  const longest = [...MAP_IDS].sort((a, b) => b.length - a.length)[0]!;
  const name = '𠀀'.repeat(12);
  // 화면은 이어 하기(resume)일 때 맵을 보내지 않는다 (이어 하는 판의 맵 그대로라 쓰지 않는다)
  for (const msg of [{ t: 'hello', v: 4, token, name, resume: 'A'.repeat(32) }, { t: 'hello', v: 4, token, name, map: longest }]) {
    const raw = JSON.stringify(msg);
    assert.ok(Buffer.byteLength(raw) <= MAX_CLIENT_MSG_BYTES - 24, `${Buffer.byteLength(raw)} 바이트`);
  }
});
