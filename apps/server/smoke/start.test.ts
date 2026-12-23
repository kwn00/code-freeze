/**
 * 서버를 배포할 때와 같은 명령으로 정말 켜 본다 (4.2.1). `npm run build` 한 뒤 `npm run test:start` (npm test 에는 들어 있지 않다).
 *
 * 다른 테스트는 Game · Leaderboard 를 바로 부르고, 진입점(index.ts)을 켜는 것은 없다. 묶은 파일이 깨지거나 자리가 틀리면
 * 헬스 체크(/healthz)는 통과하면서 화면은 404 일 수도 있어서, 화면 · 순위표 · WebSocket · 종료까지 본다.
 * TEST_DATABASE_URL 이 있으면 PostgreSQL 에 붙는 것까지 (CI 의 빈 DB. 기록은 남기지 않는다).
 */
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import net, { type AddressInfo } from 'node:net';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { APP_VERSION, LEADERBOARD_SEASON, PROTOCOL_VERSION, type ServerMsg } from '@code-freeze/shared';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const START = /^\s*startCommand:\s*(.+)$/m.exec(readFileSync(path.join(ROOT, 'render.yaml'), 'utf8'))![1]!.trim();
/** 4.2.0 까지의 명령. Render 가 새 명령을 저절로 받지 못해도 그대로 켜져야 한다 */
const OLD = 'cd apps/server && NODE_ENV=production exec node --import tsx src/index.ts';
const DB = process.env.TEST_DATABASE_URL;

async function freePort(): Promise<number> {
  const s = net.createServer().listen(0, '127.0.0.1');
  await once(s, 'listening');
  const { port } = s.address() as AddressInfo;
  s.close();
  await once(s, 'close');
  return port;
}

interface Health {
  ok: boolean;
  version: string;
  db: string;
  bootMs: number;
}

async function up(base: string, child: ChildProcess, log: () => string, ok: (h: Health) => boolean): Promise<Health> {
  for (let i = 0; i < 300; i++) {
    assert.ok(child.exitCode === null && child.signalCode === null, `켜지다가 끝났다:\n${log()}`);
    try {
      const h = (await (await fetch(`${base}/healthz`)).json()) as Health;
      if (ok(h)) return h;
    } catch {
      /* 아직 */
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.fail(`30초 안에 준비되지 않았다:\n${log()}`);
}

for (const [name, cmd] of [['render.yaml 의 startCommand', START], ['예전 명령 (tsx)', OLD]] as const) {
  test(`${name}: 켜지고, 화면 · 순위표 · 판이 되고, SIGTERM 에 깨끗이 끝난다`, { timeout: 60_000 }, async (t) => {
    assert.ok(existsSync(path.join(ROOT, 'apps/server/dist/index.mjs')) && existsSync(path.join(ROOT, 'apps/client/dist/index.html')), '먼저 npm run build');
    const port = await freePort();
    const base = `http://127.0.0.1:${port}`;
    const env: NodeJS.ProcessEnv = { ...process.env, PORT: String(port), SESSION_SECRET: 'smoke-test-secret-0123456789abcdef0123456789', DATABASE_URL: DB ?? '' };
    delete env.NODE_ENV; // 명령이 스스로 정한다
    // Render 처럼 저장소 맨 위에서 셸로. exec 라서 SIGTERM 을 node 가 직접 받는다
    const child = spawn('bash', ['-c', cmd], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
    // 시간이 다 돼 멈춘 때에도 (그때는 finally 가 돌지 않는다) 서버를 남기지 않는다
    t.after(() => void child.kill('SIGKILL'));
    let out = '';
    child.stdout!.on('data', (d) => (out += String(d)));
    child.stderr!.on('data', (d) => (out += String(d)));
    const h = await up(base, child, () => out, () => true);
    assert.equal(h.version, APP_VERSION);
    assert.ok(Number.isInteger(h.bootMs) && h.bootMs > 0 && h.bootMs < 30_000, `bootMs ${h.bootMs}`);
    if (DB) await up(base, child, () => out, (x) => x.db === 'ok');
    else assert.equal(h.db, 'memory');

    // 화면: 묶은 파일의 자리에서 apps/client/dist 를 찾는다
    const page = await fetch(base);
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-type') ?? '', /^text\/html/);
    assert.match(page.headers.get('content-security-policy') ?? '', /default-src 'self'/);
    assert.equal(page.headers.get('x-app'), 'code-freeze', '서비스 워커가 우리 화면을 알아보는 표시');
    const html = await page.text();
    const js = /src="(\/assets\/[^"]+\.js)"/.exec(html);
    assert.ok(js, '화면의 스크립트');
    const asset = await fetch(base + js[1]!);
    assert.equal(asset.status, 200);
    assert.match(asset.headers.get('content-type') ?? '', /javascript/);
    assert.equal(asset.headers.get('x-app'), null);
    await asset.arrayBuffer();
    // 서비스 워커: 스크립트로, 늘 새것인지 확인하게. 없는 파일에는 화면이 아니라 404 를
    const sw = await fetch(`${base}/sw.js`);
    assert.match(sw.headers.get('content-type') ?? '', /javascript/);
    assert.equal(sw.headers.get('cache-control'), 'no-cache');
    await sw.arrayBuffer();
    for (const [p, status] of [['/assets/index-old.js', 404], ['/nothing.png', 404], ['/some/path', 200]] as const) {
      const r = await fetch(base + p);
      assert.equal(r.status, status, p);
      await r.arrayBuffer();
    }

    const own = await fetch(`${base}/api/mine?name=${encodeURIComponent('손님')}`);
    assert.deepEqual(await own.json(), { season: LEADERBOARD_SEASON, name: '손님', best: {}, loading: false, version: APP_VERSION });
    for (const q of ['', '?name=', `?name=${encodeURIComponent('<b>x</b>')}`, `?name=${'가'.repeat(50)}`]) assert.equal((await fetch(`${base}/api/mine${q}`)).status, 400, q);

    const board = (await (await fetch(`${base}/api/leaderboard?map=main`)).json()) as { entries: unknown };
    assert.ok(Array.isArray(board.entries));

    // 판: 세션 → WebSocket → 상태
    const session = await fetch(`${base}/api/session`, { method: 'POST', headers: { Origin: base } });
    const { token } = (await session.json()) as { token: string };
    const ws = new WebSocket(`${base.replace('http', 'ws')}/ws`, { origin: base });
    const got = new Set<string>();
    const state = new Promise<void>((ok, no) => {
      ws.on('message', (d) => {
        const m = JSON.parse(String(d)) as ServerMsg;
        got.add(m.t);
        if (m.t === 'state') ok();
        if (m.t === 'error') no(new Error(m.message));
      });
      ws.on('error', no);
    });
    await once(ws, 'open');
    ws.send(JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, token, name: 'smoke' }));
    await state;
    assert.ok(got.has('welcome'));

    // 배포 · 잠들 때: 판이 도는 중에도 스스로 정리하고 끝낸다
    const closed = once(ws, 'close') as Promise<[number]>;
    const exit = once(child, 'exit') as Promise<[number | null, string | null]>;
    child.kill('SIGTERM');
    assert.equal((await closed)[0], 1012);
    assert.deepEqual(await exit, [0, null], out);
  });
}

test('startCommand 는 묶은 파일로 켠다 (깰 때마다 TypeScript 를 바꾸지 않는다)', () => {
  assert.doesNotMatch(START, /tsx/);
  assert.match(START, /\bexec node\b.* dist\/index\.mjs$/);
});
