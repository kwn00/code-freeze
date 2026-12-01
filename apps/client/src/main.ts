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
import { makeSprites } from './sprites';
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
for (const [i, id] of TOWER_IDS.entries()) {
  const def = TOWERS[id];
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'tower-btn';
  b.title = `${def.name} — ${def.desc} (${i + 1})`;
  const c = document.createElement('canvas');
  c.width = spr.tower[id].width;
  c.height = spr.tower[id].height;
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
    b.title = locked ? `${TOWERS[id].name} — 스프린트 ${TOWERS[id].unlock} 부터` : `${TOWERS[id].name} — ${TOWERS[id].desc}`;
    (b.querySelector('.tower-btn__cost') as HTMLElement).textContent = locked ? `🔒${TOWERS[id].unlock}` : `${TOWERS[id].levels[0]!.cost}`;
    b.disabled = !s || locked || (money < TOWERS[id].levels[0]!.cost && buildKind !== id);
    b.classList.toggle('is-active', buildKind === id);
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
  const hint = $('build-hint');
  // 자리는 늘 차지한다 (보였다 사라질 때 독의 높이가 바뀌면 맵이 다시 커지고 작아져, 바로 누른 칸이 어긋난다)
  hint.classList.toggle('is-off', !buildKind);
  hint.textContent = buildKind ? `${TOWERS[buildKind].icon} ${TOWERS[buildKind].name} · ${TOWERS[buildKind].desc}` : '타워를 고르고 길 옆 빈칸을 누르세요';

  const t = s && selected !== null ? s.towers.find((x) => x.id === selected) : undefined;
  if (selected !== null && !t && s) selected = null; // 팔렸거나 새 판
  // 둘은 같은 칸에 겹쳐 있다: 보이지만 않게 해서 독의 높이가 바뀌지 않게 한다 (맵 크기가 흔들리지 않게)
  $('tower-panel').classList.toggle('is-away', !t);
  $('build-bar').classList.toggle('is-away', !!t);
  if (t) {
    const def = TOWERS[t.kind];
    const lv = def.levels[t.level]!;
    $('tp-name').textContent = `${def.icon} ${def.name} Lv.${t.level + 1}/${def.levels.length}`;
    const parts = [`피해 ${lv.damage}`, `사거리 ${lv.range}`, `간격 ${lv.cooldown}초`];
    if (lv.splash) parts.push(`폭발 ${lv.splash}`);
    if (lv.slow) parts.push(`둔화 ${Math.round((1 - lv.slow) * 100)}%`);
    if (lv.burn) parts.push(`화상 ${lv.burn}/초`);
    if (lv.pierce) parts.push('갑옷 무시');
    $('tp-stats').textContent = parts.join(' · ');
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
      showBanner('여기는 버그가 지나는 길이에요. 길 옆 빈칸에 지으세요', 'bad', 1400);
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
  const n = Number(ev.key);
  if (n >= 1 && n <= TOWER_IDS.length) {
    const id = TOWER_IDS[n - 1]!;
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
      case 'fall':
        audio.play('kill');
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

function frame(now: number): void {
  const s = view.state(now);
  audio.tempo = s?.status === 'wave' ? 1.4 : 1;
  handleEvents(now);
  let preview: Preview | null = null;
  if (s && buildKind && hover) preview = { kind: buildKind, col: hover[0], row: hover[1], ok: canBuildAt(s, hover[0], hover[1]) && s.money >= TOWERS[buildKind].levels[0]!.cost };
  renderer.draw(s ?? EMPTY, now, { preview, selected });
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
