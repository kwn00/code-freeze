/**
 * 화면과 입력. 판정은 모두 서버가 한다: 여기서는 "의도"를 보내고(net.ts), 서버가 보낸 상태를 그린다(view.ts, render.ts).
 * 짓기 자리 미리보기처럼 화면에만 쓰는 판단은 shared 의 같은 함수를 쓰지만, 결과를 정하는 것은 서버다.
 * 화면에 글자를 넣을 때는 textContent 만 쓴다 (innerHTML 금지). 서버에서 온 이름은 isCleanName 으로 확인한다.
 */
import './style.css';
import {
  APP_VERSION,
  GAME_TAGLINE,
  NAME_MAX_LEN,
  RELEASES,
  START_LIVES,
  MAPS,
  TOWER_IDS,
  TOWERS,
  WIN_WAVE,
  ACTS,
  ENEMIES,
  waveAt,
  isUnlocked,
  canBuildAt,
  newGame,
  isCleanName,
  isMapId,
  mapGeo,
  sanitizeName,
  anonName,
  sellValue,
  towerAt,
  unseenReleases,
  upgradeCost,
  type ClientMsg,
  type MapId,
  type ReleaseNote,
  type RunResult,
  type ServerMsg,
  type Speed,
  SPEEDS,
  type TowerId,
} from '@code-freeze/shared';
import { Audio } from './audio';
import { Leaderboard } from './leaderboard';
import { mapName, storedMap } from './maps';
import { MapPicker } from './picker';
import { rankText } from './result';
import { Net } from './net';
import { Pending } from './pending';
import { Renderer, type Preview } from './render';
import { shoveSpotRows, shoveTargets, type ShoveHint } from './shove';
import { makeSprites } from './sprites';
import { indexOfKey, keyHint, keyOf, towerStats } from './towers';
import { View, checkSnapshot, type ViewState } from './view';

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;

function store(key: string, value?: string): string | null {
  try {
    if (value !== undefined) localStorage.setItem(key, value);
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

const spr = makeSprites();
const canvas = $<HTMLCanvasElement>('game');
const stage = $('stage');
const renderer = new Renderer(canvas, spr);
const audio = new Audio();
const net = new Net();
let view = new View();

let buildKind: TowerId | null = null;
let selected: number | null = null;
let hover: [number, number] | null = null;
let playing = false;
let myName = '';
let bannerTimer = 0;
let muted = store('cf-muted') === '1';
audio.setMuted(muted);

/** 누르고 서버의 확인을 기다리는 값 (빠르기, 멈춤) */
const wantSpeed = new Pending<Speed>();
const wantPaused = new Pending<boolean>();
/** 고른 맵 (이 브라우저에 남겨 둔다. 지금은 없는 맵이면 기본 맵) */
const MAP_KEY = 'cf-map';
/** 연결 전(타이틀 뒤)에 그리는 빈 맵: 고른 맵 */
let EMPTY = newGame(storedMap(store(MAP_KEY)));
/** 방금 끝난 판의 맵 (결과 화면과 순위표가 쓴다) */
let lastMap: MapId = EMPTY.map;
/** 다음 상태가 오면 맵 이름을 알린다: 맵은 서버가 보낸 상태의 것을 믿는다 (고른 값이 아니라) */
let announce: '' | 'new' | 'resume' = '';
const send = (m: ClientMsg): void => net.send(m);

/** 고른 맵을 남기고, 타이틀 뒤의 빈 맵도 그 맵으로 */
function rememberMap(map: MapId): void {
  store(MAP_KEY, map);
  if (EMPTY.map !== map) EMPTY = newGame(map);
}

// ── 타이틀 ──
$('tagline').textContent = GAME_TAGLINE;
($('title-art') as HTMLCanvasElement).getContext('2d')!.drawImage(spr.dev, 0, 0);
$('btn-version').textContent = `v${APP_VERSION} · 새 소식`;
$('key-hint').textContent = `${keyHint(TOWER_IDS.length)} 타워 고르기 · Space 웨이브 시작 · Esc 취소 · F 빠르기`;
const nameInput = $<HTMLInputElement>('name-input');
nameInput.maxLength = NAME_MAX_LEN;
nameInput.value = store('cf-name') ?? '';
const titlePicker = new MapPicker($('map-pick'), $('map-info'), 5, EMPTY.map);
titlePicker.onChange = (map) => {
  rememberMap(map);
  // 잠든 서버에 연결하는 동안 바꿨으면, 다시 시도하는 연결은 바꾼 맵으로 새 판을 만든다
  if (!playing) net.useMap(map);
};

// ── 타워 고르기 버튼 ──
const towerBtns = new Map<TowerId, HTMLButtonElement>();
/** 버튼에 올리면 나오는 설명: 이름 · 하는 일 · 1단계 능력치 · 단축키 */
function towerTitle(id: TowerId, locked: boolean): string {
  const def = TOWERS[id];
  const key = keyOf(TOWER_IDS.indexOf(id));
  const head = locked ? `${def.name} — 스프린트 ${def.unlock} 부터` : `${def.name} — ${def.desc}`;
  return `${head}\n${towerStats(id, 0).join(' · ')}${key ? ` (${key})` : ''}`;
}
for (const id of TOWER_IDS) {
  const def = TOWERS[id];
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'tower-btn';
  b.title = towerTitle(id, false);
  const c = document.createElement('canvas');
  c.width = spr.tower[id].width;
  c.height = spr.tower[id].height;
  c.setAttribute('aria-hidden', 'true');
  c.getContext('2d')!.drawImage(spr.tower[id], 0, 0);
  const name = document.createElement('span');
  name.className = 'tower-btn__name';
  name.textContent = def.short;
  const cost = document.createElement('span');
  cost.className = 'tower-btn__cost';
  cost.textContent = `${def.levels[0]!.cost}`;
  b.append(c, name, cost);
  b.addEventListener('click', () => chooseBuild(buildKind === id ? null : id));
  $('build-bar').append(b);
  towerBtns.set(id, b);
}
/** 버튼 줄의 칸 수: 넓으면 한 줄에 모두, 좁으면 두 줄로 나눈다 (타워 수는 TOWER_IDS 를 따른다) */
const TOWER_BTN_MIN = 58;
function fitTowerBar(): void {
  const bar = $('build-bar');
  const n = TOWER_IDS.length;
  const cols = bar.clientWidth >= n * TOWER_BTN_MIN ? n : Math.ceil(n / 2);
  if (bar.style.getPropertyValue('--cols') !== String(cols)) bar.style.setProperty('--cols', String(cols));
  // 두 줄이면 버튼을 낮게 (style.css): 넓은 화면에서도 독이 좁으면(768~999px 폭) 두 줄이 되는데, 큰 버튼이 두 줄로 쌓이면 독이 높아져 맵이 작아진다
  bar.classList.toggle('is-two-rows', cols < n);
}
new ResizeObserver(fitTowerBar).observe($('build-bar'));
fitTowerBar();

/** 속성이 바뀔 때만 쓴다 (refreshUi 는 상태가 올 때마다 돈다) */
function setAttr(el: HTMLElement, name: string, value: string): void {
  if (el.getAttribute(name) !== value) el.setAttribute(name, value);
}

/**
 * 독 위 안내 줄. 한 줄에 다 들어가지 않으면 짧은 글(아이콘 · 하는 일)로 바꾼다:
 * 좁은 화면에서 긴 이름(git push --force) 때문에 정작 하는 일이 잘려 안 보이지 않게. 글이나 폭이 바뀔 때만 잰다
 */
const hintEl = $('build-hint');
let hintW = 0;
let hintKey = '';
function setHint(full: string, short: string, on: boolean): void {
  const key = `${full}\n${short}\n${hintW}`;
  if (key === hintKey) return;
  hintKey = key;
  hintEl.classList.toggle('is-off', !on);
  hintEl.textContent = full;
  // 넓은 화면은 여러 줄로 꺾이므로 높이도 본다 (한 줄 높이는 글꼴에 따라 1~2px 넘칠 수 있어 여유를 둔다)
  if (short !== full && (hintEl.scrollWidth > hintEl.clientWidth + 1 || hintEl.scrollHeight > hintEl.clientHeight + 4)) hintEl.textContent = short;
}
new ResizeObserver(() => {
  if (hintEl.clientWidth === hintW) return;
  hintW = hintEl.clientWidth;
  refreshUi();
}).observe(hintEl);

function chooseBuild(kind: TowerId | null): void {
  buildKind = kind;
  if (kind) selected = null;
  refreshUi();
}

function showBanner(text: string, kind: '' | 'good' | 'bad' = '', ms = 1800): void {
  const el = $('banner');
  el.textContent = text;
  el.className = `banner${kind ? ` banner--${kind}` : ''}`;
  void el.offsetWidth;
  window.clearTimeout(bannerTimer);
  bannerTimer = window.setTimeout(() => el.classList.add('hidden'), ms);
}

/** 지금 화면이 보고 있는 서버 상태 (아직 없으면 null) */
function current(): ViewState | null {
  return view.state(performance.now());
}

// ── HUD, 독 ──
function refreshUi(): void {
  const s = current();
  const money = s?.money ?? 0;
  const lives = s?.lives ?? START_LIVES;
  $('lives').textContent = `${lives}`;
  $('lives').parentElement!.classList.toggle('is-low', lives <= START_LIVES / 4);
  $('money').textContent = `${money}`;
  const w = s?.wave ?? 0;
  $('wave').textContent = w > WIN_WAVE ? `야근 ${w - WIN_WAVE}` : `${w}/${WIN_WAVE}`;
  for (const [id, b] of towerBtns) {
    const locked = !!s && !isUnlocked(s, id);
    b.classList.toggle('is-locked', locked);
    b.title = towerTitle(id, locked);
    (b.querySelector('.tower-btn__cost') as HTMLElement).textContent = locked ? `🔒${TOWERS[id].unlock}` : `${TOWERS[id].levels[0]!.cost}`;
    b.disabled = !s || locked || (money < TOWERS[id].levels[0]!.cost && buildKind !== id);
    b.classList.toggle('is-active', buildKind === id);
    // 화면 읽기: 보이는 글('revert 🔒3')보다 뜻이 분명하게. 하는 일과 능력치는 title 이 설명으로 붙는다
    setAttr(b, 'aria-label', locked ? `${TOWERS[id].name}, 스프린트 ${TOWERS[id].unlock} 부터` : `${TOWERS[id].name}, ${TOWERS[id].levels[0]!.cost} SP`);
    setAttr(b, 'aria-pressed', String(buildKind === id));
  }
  const waveBtn = $<HTMLButtonElement>('btn-wave');
  if (s?.status === 'build') {
    waveBtn.disabled = wantPaused.shown(s.paused, performance.now());
    waveBtn.textContent = `▶ git push · ${s.wave + 1}`;
    waveBtn.title = waveAt(s.wave + 1).name;
  } else {
    waveBtn.disabled = true;
    waveBtn.textContent = s?.status === 'wave' ? `⏳ ${waveAt(s.wave).name}` : '—';
  }
  const now = performance.now();
  // 누른 것은 서버가 확인할 때까지 그대로 보여 준다 (늦게 도착한 옛 상태로 깜빡이지 않게. pending.ts)
  const speed = wantSpeed.shown(((s?.speed ?? 1) as Speed), now);
  const paused = s ? wantPaused.shown(s.paused, now) : false;
  $('btn-speed').textContent = `×${speed}`;
  // 안내 줄의 자리는 늘 차지한다 (보였다 사라질 때 독의 높이가 바뀌면 맵이 다시 커지고 작아져, 바로 누른 칸이 어긋난다)
  const t = s && selected !== null ? s.towers.find((x) => x.id === selected) : undefined;
  if (selected !== null && !t && s) selected = null; // 팔렸거나 새 판
  // 고른 타워(지을 것, 또는 지은 것)가 하는 일. 지은 타워를 고르면 이름은 바로 아래 패널에 있으므로 하는 일만
  const about = buildKind ?? t?.kind ?? null;
  if (!about) setHint('타워를 고르고 길 옆 빈칸을 누르세요', '타워를 고르고 길 옆 빈칸을 누르세요', false);
  else {
    const d = TOWERS[about];
    const short = `${d.icon} ${d.desc}`;
    setHint(buildKind ? `${d.icon} ${d.name} · ${d.desc}` : short, short, true);
  }

  // 둘은 같은 칸에 겹쳐 있다: 보이지만 않게 해서 독의 높이가 바뀌지 않게 한다 (맵 크기가 흔들리지 않게)
  $('tower-panel').classList.toggle('is-away', !t);
  $('build-bar').classList.toggle('is-away', !!t);
  if (t) {
    const def = TOWERS[t.kind];
    $('tp-name').textContent = `${def.icon} ${def.name} Lv.${t.level + 1}/${def.levels.length}`;
    $('tp-stats').textContent = towerStats(t.kind, t.level).join(' · ');
    const cost = upgradeCost(t);
    const up = $<HTMLButtonElement>('tp-upgrade');
    up.textContent = cost === null ? '최대 단계' : `⬆ 올리기 ${cost} SP`;
    up.disabled = cost === null || money < cost;
    $('tp-sell').textContent = t.fresh >= t.spent ? `↩️ 되돌리기 +${sellValue(t)}` : `💸 팔기 +${sellValue(t)}`;
  }
  // 멈춤 화면에 지금 하는 판의 맵 (HUD 와 독의 높이는 그대로 둔다)
  const where = `🗺️ ${mapName(s?.map ?? EMPTY.map)}`;
  const pm = $('pause-map');
  if (pm.textContent !== where) pm.textContent = where;
  // 서버가 멈춤 상태면 멈춤 화면을 띄운다 (끊겼다 다시 붙었을 때 포함)
  if (playing && s) $('screen-pause').classList.toggle('hidden', !(paused && s.status !== 'won' && s.status !== 'lost' && s.status !== 'retired'));
}

// ── 맵 누르기 ──
function pointerTile(ev: PointerEvent): [number, number] | null {
  const r = canvas.getBoundingClientRect();
  return renderer.tileAt(ev.clientX - r.left, ev.clientY - r.top);
}

canvas.addEventListener('pointermove', (ev) => {
  if (ev.pointerType === 'mouse') hover = pointerTile(ev);
});
canvas.addEventListener('pointerleave', () => (hover = null));
canvas.addEventListener('pointerdown', (ev) => {
  audio.unlock();
  const s = current();
  const tile = pointerTile(ev);
  if (!s || !tile) {
    selected = null;
    refreshUi();
    return;
  }
  const [col, row] = tile;
  const existing = towerAt(s, col, row);
  if (existing) {
    buildKind = null;
    selected = selected === existing.id ? null : existing.id;
  } else if (buildKind) {
    const def = TOWERS[buildKind];
    if (!canBuildAt(s, col, row)) {
      audio.play('deny');
      const geo = mapGeo(s.map);
      const key = `${col},${row}`;
      if (geo.pits.has(key)) showBanner('여기는 낭떠러지예요. 지을 수 없어요\n길 건너편에서 버그를 밀면 떨어져요', 'bad', 2200);
      else if (geo.spikes.has(key)) showBanner('여기는 가시예요. 지을 수 없어요\n길 건너편에서 버그를 밀면 가시에 찔려요', 'bad', 2200);
      else showBanner('여기는 버그가 지나는 길이에요. 길 옆 빈칸에 지으세요', 'bad', 1400);
    } else if (s.money < def.levels[0]!.cost) {
      audio.play('deny');
      showBanner('SP 가 모자라요', 'bad', 1200);
    } else {
      // 서버에 부탁한다. 지어졌는지는 다음 상태에서 보인다
      send({ t: 'build', kind: buildKind, col, row });
      audio.play('build');
      if (s.money - def.levels[0]!.cost < def.levels[0]!.cost) buildKind = null;
    }
  } else {
    selected = null;
  }
  refreshUi();
});

// ── 버튼 ──
$('tp-upgrade').addEventListener('click', () => {
  if (selected !== null) {
    send({ t: 'upgrade', id: selected });
    audio.play('upgrade');
  }
});
$('tp-sell').addEventListener('click', () => {
  if (selected !== null) {
    send({ t: 'sell', id: selected });
    audio.play('sell');
  }
  selected = null;
  refreshUi();
});
$('tp-close').addEventListener('click', () => {
  selected = null;
  refreshUi();
});
$('btn-wave').addEventListener('click', () => tryStartWave());
$('btn-speed').addEventListener('click', () => toggleSpeed());
$('btn-pause').addEventListener('click', () => setPaused(true));
$('btn-resume').addEventListener('click', () => setPaused(false));
$('btn-quit').addEventListener('click', () => restart()); // 같은 맵으로 처음부터
$('btn-freeze-retire').addEventListener('click', () => {
  send({ t: 'retire' });
  $('screen-freeze').classList.add('hidden');
});
$('btn-freeze-continue').addEventListener('click', () => {
  $('screen-freeze').classList.add('hidden');
  showBanner('🌙 야근 시작! 버틸 만큼 버티고 Ⅱ 메뉴에서 퇴근하세요', 'good', 3000);
});
$('btn-retire').addEventListener('click', () => {
  send({ t: 'retire' });
  $('screen-pause').classList.add('hidden');
});
$('btn-retry').addEventListener('click', () => restart(resultPicker.value));
$('btn-start').addEventListener('click', () => startGame());
nameInput.addEventListener('keydown', (ev) => {
  if (ev.key === 'Enter') startGame();
});

/** 타이틀의 연결 상태 줄. 작은 화면에서는 맵 고르기에 밀려 첫 화면 아래에 있을 수 있어서, 글이 생기면 보이게 굴린다 */
function setTitleStatus(text: string): void {
  const el = $('status-text');
  el.textContent = text;
  if (text) el.scrollIntoView({ block: 'nearest' });
}

function startGame(): void {
  audio.unlock();
  myName = sanitizeName(nameInput.value);
  if (myName === 'anonymous') {
    // 비워 두면 이 브라우저만의 익명 이름 (한 번 정하면 계속 같은 이름: 사람별 순위표에서 내 기록이 하나로 모이게)
    myName = store('cf-anon') ?? store('cf-anon', anonName(crypto.getRandomValues(new Uint16Array(1))[0]! % 10000)) ?? anonName(0);
  }
  store('cf-name', myName);
  nameInput.value = myName;
  setTitleStatus('서버에 연결하는 중… (잠든 서버는 깨는 데 1분쯤 걸려요)');
  ($('btn-start') as HTMLButtonElement).disabled = true;
  rememberMap(titlePicker.value);
  net.start(myName, titlePicker.value);
}

function refreshSoundBtn(): void {
  $('btn-sound').textContent = muted ? '🔇 소리 켜기' : '🔊 소리 끄기';
}
refreshSoundBtn();
$('btn-sound').addEventListener('click', () => {
  muted = !muted;
  audio.setMuted(muted);
  store('cf-muted', muted ? '1' : '0');
  refreshSoundBtn();
});

function tryStartWave(): void {
  audio.unlock();
  const s = current();
  if (s?.status === 'build') {
    send({ t: 'wave' });
    buildKind = null;
    refreshUi();
  }
}
/** 지금 화면에 보이는 멈춤 상태 (기다리는 값 포함) */
function pausedShown(): boolean {
  const s = current();
  return s ? wantPaused.shown(s.paused, performance.now()) : false;
}
function toggleSpeed(): void {
  const now = performance.now();
  // 서버 답을 기다리지 않고 연달아 눌러도 1 → 2 → 3 으로 넘어가게, 기다리는 값부터 센다
  const base = wantSpeed.peek(now) ?? current()?.speed ?? 1;
  // 1 → 2 → 3 → 5 → 1
  const s = SPEEDS[(SPEEDS.indexOf(base as Speed) + 1) % SPEEDS.length]!;
  wantSpeed.set(s, now);
  send({ t: 'speed', s });
  refreshUi();
}
function setPaused(p: boolean): void {
  const s = current();
  if (!playing || !s || s.status === 'won' || s.status === 'lost' || s.status === 'retired') return;
  wantPaused.set(p, performance.now());
  send({ t: 'pause', on: p });
  refreshUi();
}
/** 새 판. map 이 없으면 하던 판과 같은 맵 (서버가 정한다) */
function restart(map?: MapId): void {
  send(map ? { t: 'restart', map } : { t: 'restart' });
  if (map) {
    rememberMap(map);
    titlePicker.set(map);
    net.useMap(map); // 연결이 끊겨 이어 하기에 실패하면 새로 만들 판도 이 맵으로
  }
  showBanner(`🗺️ ${mapName(map ?? view.map)}`, '', 1800);
  wantSpeed.clear();
  wantPaused.clear();
  $('screen-freeze').classList.add('hidden');
  buildKind = null;
  selected = null;
  $('screen-pause').classList.add('hidden');
  $('screen-result').classList.add('hidden');
}

window.addEventListener('keydown', (ev) => {
  if (ev.repeat || ev.target instanceof HTMLInputElement || board.isOpen || !$('screen-freeze').classList.contains('hidden')) return;
  if (!playing) return;
  const n = indexOfKey(ev.key);
  if (n !== null && n < TOWER_IDS.length) {
    const id = TOWER_IDS[n]!;
    const s = current();
    if (s && !isUnlocked(s, id)) return; // 잠긴 타워는 고를 수 없다 (버튼과 같게)
    chooseBuild(buildKind === id ? null : id);
  } else if (ev.key === ' ') {
    ev.preventDefault();
    tryStartWave();
  } else if (ev.key === 'Escape') {
    if (buildKind || selected !== null) {
      buildKind = null;
      selected = null;
      refreshUi();
    } else setPaused(!pausedShown());
  } else if (ev.key === 'f' || ev.key === 'F') toggleSpeed();
  else if (ev.key === 'p' || ev.key === 'P') setPaused(!pausedShown());
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    if (current()?.status === 'wave') setPaused(true);
    audio.suspend();
  }
});

// ── 순위표 ──
const board = new Leaderboard([$('app'), $('screen-title'), $('screen-result'), $('screen-pause')], (k) => spr.tower[k]);
// 타이틀에서는 고른 맵, 결과 화면에서는 방금 한 판의 맵 순위표부터
$('btn-board').addEventListener('click', () => board.open(titlePicker.value));
$('btn-board2').addEventListener('click', () => board.open(lastMap));

// ── 새 소식 ──
function openNews(notes: readonly ReleaseNote[]): void {
  const box = $('news-list');
  box.replaceChildren();
  for (const r of notes) {
    const h = document.createElement('h3');
    h.textContent = `v${r.version} ${r.title} `;
    const small = document.createElement('small');
    small.textContent = r.date;
    h.append(small);
    const ul = document.createElement('ul');
    for (const item of r.items) {
      const li = document.createElement('li');
      li.textContent = item;
      ul.append(li);
    }
    box.append(h, ul);
  }
  $('screen-news').classList.remove('hidden');
  store('cf-seen-version', APP_VERSION);
}
$('btn-version').addEventListener('click', () => openNews(RELEASES));
$('btn-news-close').addEventListener('click', () => $('screen-news').classList.add('hidden'));
{
  const unseen = unseenReleases(store('cf-seen-version'));
  if (unseen.length) openNews(unseen);
}

// ── 결과 ──
const resultPicker = new MapPicker($('map-pick2'), $('map-info2'), 3, EMPTY.map);
resultPicker.onChange = () => refreshRetry();
/** 다시 하기 버튼에 다음 판의 맵을 적는다 */
function refreshRetry(): void {
  const small = document.createElement('small');
  small.textContent = MAPS[resultPicker.value].short;
  $('btn-retry').replaceChildren('↻ 다시 하기 ', small);
}
refreshRetry();

function showResult(r: RunResult): void {
  if (typeof r !== 'object' || r === null || typeof r.won !== 'boolean') return;
  const code = $('result-code');
  const overtime = Math.max(0, r.cleared - WIN_WAVE);
  if (r.reason === 'retired') {
    code.className = `result-code ${r.won ? 'is-good' : ''}`;
    code.textContent = `$ git commit -m "퇴근"\n✔ ${r.cleared} sprints merged${overtime ? ` (야근 ${overtime}일)` : ''}\n✔ prod uptime ${Math.round((r.lives / START_LIVES) * 100)}%`;
    $('result-title').textContent = r.won ? '🎉 프리즈 성공, 퇴근!' : '🏠 퇴근했어요';
    $('result-text').textContent = `스프린트 ${r.cleared}개를 막고 버그 ${r.kills}마리를 잡았어요.`;
  } else {
    code.className = 'result-code is-bad';
    code.textContent = `HTTP/1.1 502 Bad Gateway\nprod is down. (sprint ${r.cleared + 1})`;
    $('result-title').textContent = r.won ? '🎉 프리즈 성공 · 야근 끝에 장애' : '💥 장애 발생';
    $('result-text').textContent = r.won
      ? `프리즈를 지키고 야근 ${overtime}일을 더 버텼어요. 버그 ${r.kills}마리를 잡았어요.`
      : `스프린트 ${r.cleared}개를 막고 버그 ${r.kills}마리를 잡았지만 prod 가 내려갔어요.`;
  }
  const best = typeof r.best === 'number' ? r.best : null;
  const rank = typeof r.rank === 'number' ? r.rank : null;
  // 순위는 그 판의 맵 순위표 기준 (서버가 알려 준 맵. 모양이 틀리면 화면이 그리던 맵)
  const map = isMapId(r.map) ? r.map : view.map;
  lastMap = map;
  board.setMine(best !== null || rank !== null ? { map, rank: best ?? rank ?? 1, name: myName, cleared: r.cleared, lives: r.lives, kills: r.kills } : null);
  $('result-rank').textContent = rankText({ map, best, rank, cleared: r.cleared });
  // 다음 판의 맵: 기본은 방금 한 맵
  resultPicker.set(map);
  refreshRetry();
  $('screen-result').classList.remove('hidden');
}

// ── 서버 메시지 ──
net.onStatus = (st, why) => {
  const el = $('net-text');
  if (st === 'online') {
    el.classList.add('hidden');
    return;
  }
  if (!playing) {
    setTitleStatus(why ?? (st === 'connecting' ? '서버에 연결하는 중… (잠든 서버는 깨는 데 1분쯤 걸려요)' : '연결이 끊겼어요'));
    ($('btn-start') as HTMLButtonElement).disabled = st === 'connecting';
    return;
  }
  el.textContent = why ?? '연결이 끊겼어요. 다시 연결하는 중…';
  el.classList.remove('hidden');
};

net.onMessage = (m: ServerMsg) => {
  const now = performance.now();
  switch (m.t) {
    case 'welcome':
      if (!m.resumed) view = new View();
      if (isCleanName(m.name)) myName = m.name;
      if (!playing) {
        playing = true;
        $('screen-title').classList.add('hidden');
        $('status-text').textContent = '';
        // 맵 이름은 첫 상태가 오면 알린다 (이어 하는 판은 그 판의 맵, 새 판도 서버가 만든 맵)
        announce = m.resumed ? 'resume' : 'new';
      }
      break;
    case 'state': {
      const snap = checkSnapshot(m);
      if (!snap) return;
      view.push(snap, now);
      warmSpots(view.map);
      // 이어 하기에 실패해 새 판을 만들게 되면 하던 판의 맵으로 (타이틀에서 고른 값이 아니라)
      if (snap.map) net.useMap(snap.map);
      if (announce === 'resume') showBanner(`↩️ 하던 판을 이어 가요\n🗺️ ${mapName(view.map)}`, 'good', 2000);
      else if (announce === 'new') showBanner(`🗺️ ${mapName(view.map)}\n🛠️ 길 옆에 타워를 깔고 git push 로 웨이브를 시작하세요`, '', 3200);
      announce = '';
      refreshUi();
      break;
    }
    case 'result':
      showResult(m.result);
      break;
    case 'error':
      if (m.code === 'resume_failed') view = new View();
      break;
  }
};

// ── 시뮬레이션 이벤트 → 소리, 알림 ──
function handleEvents(now: number): void {
  const evs = view.events;
  if (!evs.length) return;
  renderer.consume(evs, now);
  for (const e of evs) {
    switch (e.t) {
      case 'hit':
        audio.play('hit');
        break;
      case 'beam':
        audio.play('shoot');
        break;
      case 'kill':
        audio.play('kill');
        break;
      case 'fall':
        audio.play('fall');
        break;
      case 'knock':
        audio.play('knock');
        break;
      case 'shove':
        audio.play('shove');
        break;
      case 'slam':
        audio.play(e.hazard === 'spike' ? 'spike' : 'slam');
        break;
      case 'leak':
        audio.play('leak');
        break;
      case 'wave_start':
        audio.play('wave');
        {
          const act = ACTS.find((a) => a.from === e.wave);
          showBanner(act ? `${act.name}\nSprint ${e.wave}: ${waveAt(e.wave).name}` : `Sprint ${e.wave}: ${waveAt(e.wave).name}`, act ? 'good' : '', act ? 3200 : 2200);
        }
        break;
      case 'boss':
        audio.play('boss');
        showBanner(`⚠️ 보스 ${ENEMIES[e.kind]?.name ?? ''} 가 나타났어요!`, 'bad', 2200);
        break;
      case 'wave_clear':
        audio.play('clear');
        showBanner(`✔ PR Merged! 보너스 +${e.bonus} SP`, 'good', 2200);
        break;
      case 'freeze_done':
        // 깼다: 퇴근(기록 남기고 끝)할지 야근을 이어 갈지 고른다. 짓는 중이라 고르는 동안 게임은 흐르지 않는다
        audio.play('won');
        $('screen-freeze').classList.remove('hidden');
        break;
      case 'lost':
        audio.play('lost');
        break;
      case 'retired':
        audio.play('clear');
        break;
    }
  }
  evs.length = 0;
}

// ── 돌리기 ──
function resize(): void {
  renderer.resize(stage.clientWidth, stage.clientHeight);
}
new ResizeObserver(resize).observe(stage);
resize();
refreshUi();

/** 밀치는 타워를 지을 자리 · 고른 밀치는 타워가 버그를 밀어 넣을 낭떠러지 · 가시 (shove.ts). 같은 자리는 다시 계산하지 않는다 */
const hintCache = new Map<string, ReadonlyMap<string, ShoveHint>>();
function shoveHints(map: MapId, kind: TowerId, level: number, col: number, row: number): ReadonlyMap<string, ShoveHint> | null {
  if (TOWERS[kind].attack !== 'shove') return null;
  const key = `${map}:${kind}:${level}:${col},${row}`;
  let h = hintCache.get(key);
  if (!h) {
    if (hintCache.size > 200) hintCache.clear();
    h = shoveTargets(map, kind, level, col, row);
    hintCache.set(key, h);
  }
  return h.size ? h : null;
}

const spotCache = new Map<string, ReadonlySet<string>>();
/** 쉬는 틈에 세는 중인 것 (warmSpots) */
const spotJobs = new Map<string, Generator<void, Set<string>, void>>();
function goodSpots(map: MapId, kind: TowerId): ReadonlySet<string> | null {
  if (TOWERS[kind].attack !== 'shove') return null;
  const key = `${map}:${kind}`;
  let v = spotCache.get(key);
  if (!v) {
    // 아직 다 못 셌으면 지금 마저 센다 (고른 그 화면에 보여야 한다)
    const job = spotJobs.get(key) ?? shoveSpotRows(map, kind);
    let r = job.next();
    while (!r.done) r = job.next();
    spotJobs.delete(key);
    spotCache.set(key, (v = r.value));
  }
  return v.size ? v : null;
}

/** 위험한 칸이 있는 맵이면 밀치는 타워의 좋은 자리를 미리 조금씩 세어 둔다: 처음 고를 때 화면이 멈칫하지 않게 */
const warmed = new Set<MapId>();
function warmSpots(map: MapId): void {
  if (warmed.has(map)) return;
  warmed.add(map);
  const idle = (fn: (d?: IdleDeadline) => void): void => {
    if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(fn, { timeout: 1000 });
    else window.setTimeout(fn, 30);
  };
  for (const kind of TOWER_IDS) {
    const key = `${map}:${kind}`;
    if (TOWERS[kind].attack !== 'shove' || spotCache.has(key)) continue;
    const job = shoveSpotRows(map, kind);
    spotJobs.set(key, job);
    const run = (d?: IdleDeadline): void => {
      if (spotJobs.get(key) !== job) return; // goodSpots 가 이미 마저 셌다
      do {
        const r = job.next();
        if (r.done) {
          spotJobs.delete(key);
          spotCache.set(key, r.value);
          return;
        }
      } while (d && !d.didTimeout && d.timeRemaining() > 4);
      idle(run);
    };
    idle(run);
  }
}

function frame(now: number): void {
  const s = view.state(now);
  audio.tempo = s?.status === 'wave' ? 1.4 : 1;
  handleEvents(now);
  let preview: Preview | null = null;
  let hints: ReadonlyMap<string, ShoveHint> | null = null;
  if (s && buildKind && hover) {
    preview = { kind: buildKind, col: hover[0], row: hover[1], ok: canBuildAt(s, hover[0], hover[1]) && s.money >= TOWERS[buildKind].levels[0]!.cost };
    if (canBuildAt(s, hover[0], hover[1])) hints = shoveHints(s.map, buildKind, 0, hover[0], hover[1]);
  } else if (s && selected !== null) {
    const t = s.towers.find((x) => x.id === selected);
    if (t) hints = shoveHints(s.map, t.kind, t.level, t.col, t.row);
  }
  const spots = s && buildKind ? goodSpots(s.map, buildKind) : null;
  renderer.draw(s ?? EMPTY, now, { preview, selected, hints, spots });
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
