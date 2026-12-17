import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** 홈 화면 아이콘 · 링크 미리보기 (3.2.0): index.html · manifest 가 가리키는 그림이 public 에 있고 크기가 맞는지 */
const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pub = path.join(dir, 'public');
const html = readFileSync(path.join(dir, 'index.html'), 'utf8');

/** PNG 의 가로 · 세로 (IHDR) */
function pngSize(file: string): [number, number] {
  const b = readFileSync(file);
  assert.equal(b.subarray(1, 4).toString('latin1'), 'PNG', `${file} 은 PNG 가 아니에요`);
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
}
const meta = (attr: string, key: string): string | undefined => new RegExp(`<meta ${attr}="${key}" content="([^"]*)"`).exec(html)?.[1];

test('웹 매니페스트: index.html 이 가리키고, 아이콘이 적힌 크기 그대로 있다 (maskable 포함)', () => {
  assert.ok(html.includes('<link rel="manifest" href="/manifest.webmanifest" />'));
  const m = JSON.parse(readFileSync(path.join(pub, 'manifest.webmanifest'), 'utf8')) as { name: string; start_url: string; display: string; icons: { src: string; sizes: string; purpose: string }[] };
  assert.equal(m.start_url, '/');
  assert.equal(m.display, 'standalone');
  assert.ok(m.icons.some((i) => i.purpose === 'maskable'));
  for (const sz of ['192x192', '512x512']) assert.ok(m.icons.some((i) => i.sizes === sz && i.purpose === 'any'), sz);
  for (const i of m.icons) {
    const file = path.join(pub, i.src);
    assert.ok(existsSync(file), i.src);
    assert.equal(pngSize(file).join('x'), i.sizes, i.src);
  }
});

test('apple-touch-icon 과 링크 미리보기 그림이 있다 (og:image 는 전체 주소, 1200×630)', () => {
  assert.equal(pngSize(path.join(pub, 'apple-touch-icon.png')).join('x'), '180x180');
  const img = meta('property', 'og:image')!;
  assert.match(img, /^https:\/\/[^/]+\/og\.png$/);
  assert.equal(new URL(img).origin, new URL(meta('property', 'og:url')!).origin);
  const [w, h] = pngSize(path.join(pub, 'og.png'));
  assert.deepEqual([w, h], [Number(meta('property', 'og:image:width')), Number(meta('property', 'og:image:height'))]);
  for (const k of ['og:title', 'og:description', 'og:image:alt']) assert.ok(meta('property', k), k);
  assert.equal(meta('name', 'twitter:card'), 'summary_large_image');
});
