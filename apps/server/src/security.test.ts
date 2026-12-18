import assert from 'node:assert/strict';
import type { IncomingMessage } from 'node:http';
import { test } from 'node:test';
import { DECK_SIZE, MAP_IDS, MAX_CLIENT_MSG_BYTES, PROTOCOL_VERSION, DECK_TOWER_IDS, parseClientMsg } from '@code-freeze/shared';
import { IpLimiter, TokenBucket, issueSession, parseClientIpOptions, pathnameOf, resolveClientIp, verifySession } from './security';

function req(headers: Record<string, string | string[]>, remoteAddress = '10.0.0.9'): IncomingMessage {
  return { headers, socket: { remoteAddress } } as unknown as IncomingMessage;
}

test('엣지가 넣는 단일 값 헤더를 쓰고, 클라이언트가 넣은 X-Forwarded-For 는 무시한다', () => {
  const opts = parseClientIpOptions({ CLIENT_IP_HEADER: 'cf-connecting-ip' });
  const r = resolveClientIp(req({ 'cf-connecting-ip': '203.0.113.7', 'x-forwarded-for': '1.1.1.1, 203.0.113.7, 172.16.0.1' }), opts);
  assert.deepEqual(r, { ip: '203.0.113.7', source: 'header' });
});

test('헤더 값이 IP 가 아니거나 여러 개면 위조 가능한 값 대신 소켓 주소로 떨어진다', () => {
  const opts = parseClientIpOptions({ CLIENT_IP_HEADER: 'cf-connecting-ip' });
  for (const bad of ['not-an-ip', '1.2.3.4, 5.6.7.8', '', '999.1.1.1']) {
    assert.deepEqual(resolveClientIp(req({ 'cf-connecting-ip': bad }), opts), { ip: '10.0.0.9', source: 'socket' });
  }
  assert.equal(resolveClientIp(req({}), opts).source, 'socket');
});

test('헤더를 여러 개 지정하면 앞에서부터 처음 유효한 값을 쓴다', () => {
  const opts = parseClientIpOptions({ CLIENT_IP_HEADER: 'cf-connecting-ip, true-client-ip' });
  assert.equal(resolveClientIp(req({ 'true-client-ip': '198.51.100.2' }), opts).ip, '198.51.100.2');
  assert.equal(resolveClientIp(req({ 'cf-connecting-ip': '198.51.100.1', 'true-client-ip': '198.51.100.2' }), opts).ip, '198.51.100.1');
});

test('TRUST_PROXY=n 은 X-Forwarded-For 를 오른쪽에서 n 번째 값으로 읽는다 (맨 앞 위조값 무시)', () => {
  const xff = { 'x-forwarded-for': '6.6.6.6, 203.0.113.7, 172.16.0.1' };
  assert.equal(resolveClientIp(req(xff), parseClientIpOptions({ TRUST_PROXY: '1' })).ip, '172.16.0.1');
  assert.equal(resolveClientIp(req(xff), parseClientIpOptions({ TRUST_PROXY: '2' })).ip, '203.0.113.7');
  // 체인이 홉 수보다 짧으면 위조됐을 수 있는 값 대신 소켓 주소
  assert.deepEqual(resolveClientIp(req({ 'x-forwarded-for': '6.6.6.6' }), parseClientIpOptions({ TRUST_PROXY: '2' })), {
    ip: '10.0.0.9',
    source: 'socket',
  });
});

test('설정이 없으면 헤더를 전혀 믿지 않는다', () => {
  const opts = parseClientIpOptions({});
  const r = resolveClientIp(req({ 'cf-connecting-ip': '1.2.3.4', 'x-forwarded-for': '1.2.3.4' }), opts);
  assert.deepEqual(r, { ip: '10.0.0.9', source: 'socket' });
});

test('잘못된 설정값은 무시하고, IPv4-mapped IPv6 는 IPv4 로 합친다', () => {
  const opts = parseClientIpOptions({ CLIENT_IP_HEADER: 'bad header!, ,x_y', TRUST_PROXY: 'yes' });
  assert.deepEqual(opts, { headers: [], trustedHops: 0 });
  assert.equal(resolveClientIp(req({}, '::ffff:203.0.113.7'), opts).ip, '203.0.113.7');
  assert.equal(resolveClientIp(req({}, '::FFFF:203.0.113.7'), opts).ip, '203.0.113.7');
});

test('IPv6 는 /64 단위로 묶는다 (한 가입자가 주소를 바꿔 가며 제한을 피하지 못하게)', () => {
  const opts = parseClientIpOptions({ CLIENT_IP_HEADER: 'cf-connecting-ip' });
  const key = (ip: string): string => resolveClientIp(req({ 'cf-connecting-ip': ip }), opts).ip;
  assert.equal(key('2001:DB8::1'), '2001:db8:0:0::/64');
  // 같은 /64 안의 서로 다른 주소 → 같은 키
  assert.equal(key('2001:db8:0:0:1111:2222:3333:4444'), key('2001:db8::ffff'));
  assert.equal(key('2001:db8:aa:bb:1::1'), key('2001:db8:aa:bb:ffff:ffff:ffff:ffff'));
  // 다른 /64 → 다른 키
  assert.notEqual(key('2001:db8:aa:bb::1'), key('2001:db8:aa:bc::1'));
  assert.equal(key('::1'), '0:0:0:0::/64');
  assert.equal(key('fe80::1%eth0'), 'fe80:0:0:0::/64');
  assert.equal(key('2001:db8:1:2:3:4:1.2.3.4'), '2001:db8:1:2::/64');
  assert.equal(key('64:ff9b::1.2.3.4'), '64:ff9b:0:0::/64');
  // IPv4 는 그대로
  assert.equal(key('203.0.113.7'), '203.0.113.7');
  assert.equal(key('::ffff:203.0.113.7'), '203.0.113.7');
});

test('pathnameOf: 형식이 틀린 요청 대상은 예외 없이 null (예외가 새면 서버 프로세스가 죽는다)', () => {
  assert.equal(pathnameOf('/'), '/');
  assert.equal(pathnameOf('/ws?x=1'), '/ws');
  assert.equal(pathnameOf('/assets/a.js#frag'), '/assets/a.js');
  assert.equal(pathnameOf(undefined), '/');
  assert.equal(pathnameOf('/a//b'), '/a//b');
  // 실제로 서버를 죽였던 입력들
  for (const bad of ['//', '/\\\\', '//?a=1', 'http://a:b/', '//x:99999/', '//[', 'http://[::1/', '\\\\']) {
    assert.doesNotThrow(() => pathnameOf(bad), bad);
    assert.equal(pathnameOf(bad), null, bad);
  }
  // 그 밖의 이상한 입력도 던지지 않는다
  for (const odd of ['', '*', '%', '/%zz', '/\u0000', 'x'.repeat(10000), '/..//..', '?', '#', 'javascript:alert(1)']) {
    assert.doesNotThrow(() => pathnameOf(odd), odd);
  }
});

/** Date.now 를 잠시 바꿔 돌린다 (시간에 기대는 검사를 정해진 시각으로) */
function at<T>(now: () => number, fn: () => T): T {
  const real = Date.now;
  Date.now = now;
  try {
    return fn();
  } finally {
    Date.now = real;
  }
}

test('세션 토큰: uuid.만료시각(13자리).서명(43자) 모양이고 hello 토큰 규칙을 통과한다. 고치거나 만료되면 거절한다', () => {
  const { token, sid } = issueSession();
  assert.match(token, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.\d{13}\.[A-Za-z0-9_-]{43}$/);
  assert.equal(verifySession(token), sid);
  assert.ok(parseClientMsg(JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, token, name: 'a' })));
  const [s, exp, sig] = token.split('.') as [string, string, string];
  const flip = (v: string): string => v.slice(0, -1) + (v.at(-1) === 'A' ? 'B' : 'A');
  for (const bad of [
    `${s}.${exp}.${flip(sig)}`,
    `${issueSession().sid}.${exp}.${sig}`, // 남의 sid 에 내 서명
    `${s}.${Number(exp) + 60_000}.${sig}`, // 만료 늘리기
    `${token}.x`,
    `${s}.${exp}`,
    '',
    'a.b.c',
  ])
    assert.equal(verifySession(bad), null, bad);
  // 10분이 지나면 만료
  assert.equal(at(() => Number(exp) + 1, () => verifySession(token)), null);
  assert.equal(at(() => Number(exp) - 1, () => verifySession(token)), sid);
});

test('3.0.0: 실제 서버 토큰으로 만든 가장 긴 hello (12자 이름 + 가장 긴 맵·package.json, 또는 이어 하기 키)도 메시지 크기 한도 안이다', () => {
  const { token } = issueSession();
  const map = [...MAP_IDS].sort((a, b) => b.length - a.length)[0]!;
  const deck = DECK_TOWER_IDS.map((_, i) => i).slice(-DECK_SIZE);
  for (const name of ['가'.repeat(12), '𠀀'.repeat(12)])
    for (const msg of [
      { t: 'hello', v: PROTOCOL_VERSION, token, name, map, deck },
      { t: 'hello', v: PROTOCOL_VERSION, token, name, resume: 'A'.repeat(32) },
    ]) {
      const raw = JSON.stringify(msg);
      assert.ok(parseClientMsg(raw), raw);
      assert.ok(Buffer.byteLength(raw) <= MAX_CLIENT_MSG_BYTES, `${Buffer.byteLength(raw)} 바이트`);
    }
});

test('토큰 버킷: 한 번에 capacity 개까지, 그 뒤로는 초당 refill 개만 (메시지 홍수 막기)', () => {
  let now = 1_000_000;
  at(
    () => now,
    () => {
      const b = new TokenBucket(30, 15);
      const burst = (): number => {
        let ok = 0;
        for (let i = 0; i < 100; i++) if (b.take()) ok++;
        return ok;
      };
      assert.equal(burst(), 30);
      assert.equal(burst(), 0);
      now += 1000;
      assert.equal(burst(), 15);
      now += 60_000;
      assert.equal(burst(), 30, '오래 쉬어도 capacity 를 넘지 않는다');
    },
  );
});

test('IP 별 제한: IP 마다 따로 센다', () => {
  const now = 2_000_000;
  at(
    () => now,
    () => {
      const lim = new IpLimiter(2, 0.5);
      assert.deepEqual([lim.take('1.1.1.1'), lim.take('1.1.1.1'), lim.take('1.1.1.1')], [true, true, false]);
      assert.equal(lim.take('2.2.2.2'), true, '다른 IP 는 따로');
    },
  );
});
