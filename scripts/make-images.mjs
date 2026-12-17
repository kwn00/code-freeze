/**
 * 홈 화면 아이콘과 링크 미리보기 그림을 만든다 (3.2.0). 결과는 apps/client/public/ 에 그대로 커밋한다.
 * 의존성 없이 Node 만으로 그린다 (픽셀 그림이라 칸을 채우기만 하면 된다. PNG 는 node:zlib 로 직접 쓴다).
 *
 * 쓰는 법 (저장소 루트에서): node scripts/make-images.mjs
 *
 * - 아이콘: favicon.svg 와 같은 그림(8×8 칸)을 칸 단위로 키운다. maskable · apple-touch 는 가장자리가 잘려도 그림이 남게 둘레를 비운다.
 * - 링크 미리보기(og.png, 1200×630): 아이콘 + 글자 격자로 그린 CODE FREEZE + 타이틀의 개발자 그림.
 *   한국어 소개 글은 그림에 넣지 않는다 (og:description 이 따로 보인다).
 */
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../apps/client/public');

// 팔레트: apps/client/src/art.ts 의 PAL, style.css 의 :root 와 같은 값
const PAL = {
  '.': '#1e1e2e', // 바탕 (--bg)
  ',': '#181825', // --bg-2
  P: '#313244', // --panel
  k: '#11111b', // 외곽선
  c: '#89dceb', // --cyan
  w: '#eff1f5',
  y: '#f9e2af',
  n: '#9399b2', // --muted
  s: '#f5c9a6',
  h: '#5c4033',
  b: '#89b4fa',
  B: '#5a7fd6',
  l: '#bac2de',
  g: '#a6e3a1',
  d: '#45475a',
};
// favicon.svg 와 같은 그림
const ICON = ['........', '.cccccc.', '.c.ww.c.', '.wwwwww.', '.wwwwww.', '.c.ww.c.', '.cccccc.', '........'];
// apps/client/src/art.ts 의 DEV (타이틀의 개발자). 바꾸면 여기도 맞춘다
const DEV = ['....kkkkkk....', '...khhhhhhk...', '..kdhhhhhhdk..', '..kdssssssdk..', '..kdskssksdk..', '...kssssssk...', '..kkbssssbkk..', '.kbbbbbbbbbbk.', '.kbbkllllkbbk.', '.ksbklgglkbsk.', '..kkkllllkkk..', '...kBBkkBBk...', '...kBBk.kBBk..', '...kkk..kkk...'];
// 글자 격자 (5×7)
const FONT = {
  C: ['.###.', '#...#', '#....', '#....', '#....', '#...#', '.###.'],
  O: ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  D: ['####.', '#...#', '#...#', '#...#', '#...#', '#...#', '####.'],
  E: ['#####', '#....', '#....', '####.', '#....', '#....', '#####'],
  F: ['#####', '#....', '#....', '####.', '#....', '#....', '#....'],
  R: ['####.', '#...#', '#...#', '####.', '#.#..', '#..#.', '#...#'],
  Z: ['#####', '....#', '...#.', '..#..', '.#...', '#....', '#####'],
  '~': ['.....', '.....', '.#...', '#.#.#', '...#.', '.....', '.....'],
  '/': ['....#', '....#', '...#.', '..#..', '.#...', '#....', '#....'],
  $: ['..#..', '.####', '#.#..', '.###.', '..#.#', '####.', '..#..'],
  P: ['####.', '#...#', '#...#', '####.', '#....', '#....', '#....'],
  ' ': ['.....', '.....', '.....', '.....', '.....', '.....', '.....'],
};

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

function canvas(w, h, bg = '.') {
  const px = new Uint8Array(w * h * 3);
  const fill = (x, y, cw, ch, color) => {
    const [r, g, b] = rgb(PAL[color] ?? color);
    for (let j = Math.max(0, y); j < Math.min(h, y + ch); j++)
      for (let i = Math.max(0, x); i < Math.min(w, x + cw); i++) px.set([r, g, b], (j * w + i) * 3);
  };
  fill(0, 0, w, h, bg);
  /** 글자 격자 그림: 한 글자 = px×px 칸. skip 글자는 비운다 */
  const grid = (rows, size, ox, oy, skip) => rows.forEach((r, y) => [...r].forEach((ch, x) => ch !== skip && fill(ox + x * size, oy + y * size, size, size, ch)));
  /** 글: 5×7 글자, 사이 한 칸. 그림자(k)를 오른쪽 아래로 조금 깐다 */
  const text = (str, size, ox, oy, color) => {
    const sh = Math.max(2, Math.round(size / 3));
    for (const [dx, dy, col] of [[sh, sh, 'k'], [0, 0, color]])
      [...str].forEach((ch, n) => FONT[ch].forEach((r, y) => [...r].forEach((v, x) => v === '#' && fill(ox + dx + (n * 6 + x) * size, oy + dy + y * size, size, size, col))));
  };
  const png = () => {
    const raw = Buffer.alloc((w * 3 + 1) * h);
    for (let y = 0; y < h; y++) Buffer.from(px.buffer, y * w * 3, w * 3).copy(raw, y * (w * 3 + 1) + 1);
    const crcTable = Array.from({ length: 256 }, (_, n) => {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      return c >>> 0;
    });
    const crc = (buf) => {
      let c = 0xffffffff;
      for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
      return (c ^ 0xffffffff) >>> 0;
    };
    const chunk = (type, data) => {
      const len = Buffer.alloc(4);
      len.writeUInt32BE(data.length);
      const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
      const c = Buffer.alloc(4);
      c.writeUInt32BE(crc(body));
      return Buffer.concat([len, body, c]);
    };
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(w, 0);
    ihdr.writeUInt32BE(h, 4);
    ihdr.set([8, 2, 0, 0, 0], 8); // 8비트 RGB
    return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
  };
  return { fill, grid, text, png };
}

function save(name, c, w, h) {
  writeFileSync(path.join(out, name), c.png());
  console.log(name, w, h);
}

/** 아이콘: 칸 크기는 정수로 (흐려지지 않게), 남는 둘레는 바탕색. pad: 한쪽 둘레의 몫 */
function icon(name, size, pad) {
  const c = canvas(size, size);
  const cell = Math.floor((size * (1 - pad * 2)) / 8);
  const o = Math.floor((size - cell * 8) / 2);
  c.grid(ICON, cell, o, o);
  save(name, c, size, size);
}
icon('icon-192.png', 192, 0);
icon('icon-512.png', 512, 0);
// 둥글게 잘리는 아이콘: 가운데 원(지름 80%) 안에 그림이 들어가게
icon('icon-maskable-512.png', 512, 0.2);
icon('apple-touch-icon.png', 180, 0.1);

{
  const W = 1200;
  const H = 630;
  const c = canvas(W, H);
  // 바닥 격자 (게임 맵 느낌)
  for (let x = 0; x < W; x += 30) for (let y = 0; y < H; y += 30) if ((x / 30 + y / 30) % 2 === 0) c.fill(x, y, 30, 30, ',');
  // 패널 (외곽선 + 테두리)
  c.fill(56, 56, W - 112, H - 112, 'k');
  c.fill(62, 62, W - 124, H - 124, 'P');
  c.fill(68, 68, W - 136, H - 136, '.');
  c.text('~/PROD $', 6, 110, 110, 'n');
  c.text('CODE', 18, 110, 200, 'w');
  c.text('FREEZE', 18, 110, 360, 'c');
  c.grid(ICON.slice(1, 7).map((r) => r.slice(1, 7)), 20, W - 110 - 14 * 16, 110);
  c.grid(DEV, 16, W - 110 - 14 * 16, H - 110 - 14 * 16, '.');
  save('og.png', c, W, H);
}
