/**
 * 화면과 입력. 판정은 모두 서버가 한다: 여기서는 "의도"를 보내고(net.ts), 서버가 보낸 상태를 그린다(view.ts, render.ts).
 * 다음 자리 · 합칠 짝 · 놓을 수 있는 칸처럼 화면에만 쓰는 판단은 shared 의 같은 함수를 쓰지만,
 * 무엇이 깔리고 무엇으로 합쳐지는지는 서버가 정한다 (화면은 미리 알 수 없다).
 * 화면에 글자를 넣을 때는 textContent 만 쓴다 (innerHTML 금지). 서버에서 온 이름은 isCleanName 으로 확인한다.
 */
import './style.css';
import {
  APP_VERSION,
  DECK_SIZE,
  GAME_TAGLINE,
  MAX_STAR,
  OCTOPUS_MIN_LEVEL,
  RECIPES,
  DAILY_GOAL,
  dailyOf,
  clearedOf,
  kstDay,
  NAME_MAX_LEN,
  RELEASES,
  START_LIVES,
  MAPS,
  TOWER_IDS,
  TOWERS,
  ULIMIT,
  UPDATE,
  DEPLOY_WAVE,
  ACTS,
  ENEMIES,
  waveAt,
  canBuildAt,
  newGame,
  isCleanName,
  isDeck,
  isLegend,
  isMapId,
  isOver,
  mergePartners,
  nextSpot,
  powerOf,
  sanitizeName,
  anonName,
  unseenReleases,
  type Cell,
  type ClientMsg,
  type Daily,
  type GameEvent,
  type MapId,
  type ReleaseNote,
  type RunResult,
  type ServerMsg,
  type Speed,
  SPEEDS,
  type Tower,
  type TowerId,
} from '@code-freeze/shared';
import { towerColor } from './art';
import { Audio } from './audio';
import { DeckPicker } from './deckpick';
import { AUDIT_CONFIRM_LEVEL, DECK_KEY, auditInfo, buffedBy, deckHint, installInfo, octopusInfo, octopusReady, slotInfos, sortDeck, storedDeck, uninstallInfo, type InstallBlock } from './kit';
import { COACH_KEY, COACH_STEPS, COACH_TEXT, COACH_GHOST_MS, STAR_MS, TIPS_KEY, TIP_MS, TIP_REST_MS, TipClock, coachStep, coachWanted, finishedSteps, finishedTips, storedTips, tipFor, tipText, type CoachStep, type Tip } from './coach';
import { Leaderboard } from './leaderboard';
import { mapName, storedMap } from './maps';
import { DAILY_KEY, MINE_KEY, bestNote, checkMine, mergeBests, packMine, storedDaily, storedMine, type Mine } from './mine';
import { MapPicker } from './picker';
import { ARMOR_NOTE, NEXT_FROM, hasArmor, hasBoss, nextLine, nextRows } from './nextwave';
import { celebrationOf, lossLines, rankText, resultTexts, waveLabel } from './result';
import { Net } from './net';
import { SAY_MS, connectingText, titleText } from './netmsg';
import { Pending } from './pending';
import { Picks, isDailyOf, sameDeck } from './picks';
import { Renderer, type Preview } from './render';
import { askServer, type Front } from './retry';
import { shoveSpotRows, shoveTargets, type ShoveHint } from './shove';
import { makeSprites } from './sprites';
import { auditAction, mergeAction, moveAction, octopusAction, pairedIds, reasonText, tapAction, type Action, type Ui } from './tap';
import { starText, towerStats } from './towers';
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

/** 이 탭에만 남기는 값. value 가 null 이면 지운다 */
function tab(key: string, value?: string | null): string | null {
  try {
    if (value === null) sessionStorage.removeItem(key);
    else if (value !== undefined) sessionStorage.setItem(key, value);
    return sessionStorage.getItem(key);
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

/** 고른 도구와 모드 (합칠 짝 고르기 · 옮길 칸 고르기) */
let ui: Ui = { selected: null, mode: 'none' };
let hover: Cell | null = null;
let playing = false;
let myName = '';
let bannerTimer = 0;
let muted = store('cf-muted') === '1';
audio.setMuted(muted);
/** 서버에 연결하는 중 (타이틀의 시작 버튼을 막는다) */
let connecting = false;
/** 새 화면을 받는 중 (renew. 그동안 옛 화면으로 판을 시작하지 않게) */
let renewing = false;
/** 결과 화면에서 package.json 을 고치러 타이틀을 다시 연 상태 (연결은 그대로, 시작하면 새 판) */
let titleAgain = false;
/** 한 번 더 눌러야 하는 버튼을 처음 누른 것: 지우기(kit.ts uninstallInfo: ★3 부터와 전설)와 도박(auditInfo: ★4 부터. 4.1.0) */
let armed: { act: 'uninstall' | 'audit'; id: number; at: number; until: number } | null = null;
const ARM_BTN = { uninstall: 'tp-uninstall', audit: 'tp-audit' } as const;
const ARM_MS = 2500;
/** 앞의 누름에서 이만큼 지나야 확인으로 친다: 두 번 톡톡 친 것은 '한 번 더!' 를 읽고 누른 것이 아니다 (4.1.0) */
const ARM_GAP_MS = 350;
/**
 * 합치기 · 도박을 부탁하고 결과를 기다리는 도구 (id → 기다리는 수 n. 4.1.0).
 * 결과가 오기 전에는 화면이 지금 ★ 을 모른다: ★3 을 빠르게 두 번 눌러, 방금 ★4 가 된 도구에 확인 없이 거는 일이 없게
 * 다 붙으면 확인이 필요한 ★ 이 될 수 있는 동안은 그 도구의 도박을 받지 않는다. 낮은 ★ 은 막지 않는다 (이어서 눌러도 다 걸린다)
 */
const asked = new Map<number, { n: number; until: number }>();
/** 이만큼 답이 없으면 서버가 받지 않은 것으로 친다 */
const ASK_MS = 5000;
function ask(id: number): void {
  asked.set(id, { n: (asked.get(id)?.n ?? 0) + 1, until: performance.now() + ASK_MS });
}
/** 결과가 왔다: 일 하나에 하나씩 뺀다 (한 번에 여럿이 올 수 있어서, 도구의 ★ 이 달라졌는지로는 몇 개가 왔는지 알 수 없다) */
function settleAsked(evs: readonly GameEvent[]): void {
  for (const e of evs) {
    if (e.t !== 'audit' && e.t !== 'merge') continue;
    const t = current()?.towers.find((x) => x.col === e.col && x.row === e.row);
    const a = t && asked.get(t.id);
    if (a && --a.n <= 0) asked.delete(t.id);
  }
}
/** 아직 모르는 결과 때문에 확인 없이 높은 ★ 에 걸릴 수 있는가 */
function unsettled(t: Tower): boolean {
  const a = asked.get(t.id);
  if (!a) return false;
  if (performance.now() < a.until) return t.level + a.n >= AUDIT_CONFIRM_LEVEL;
  asked.delete(t.id);
  return false;
}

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


/** 속성이 바뀔 때만 쓴다 (refreshUi 는 상태가 올 때마다 돈다) */
function setAttr(el: HTMLElement, name: string, value: string): void {
  if (el.getAttribute(name) !== value) el.setAttribute(name, value);
}
function setText(el: HTMLElement, text: string): void {
  if (el.textContent !== text) el.textContent = text;
}
/**
 * 도구 버튼의 명령 글: 아이콘, 좁은 폰에서 감추는 앞말(git · npm), 명령 (4.0.0: 좁은 폰에서도 버튼 넷이 한 줄에 들어가게).
 * 글은 모두 textContent 로만 넣는다
 */
function setCmd(el: HTMLElement, icon: string, pre: string, word: string): void {
  const key = `${icon}|${pre}|${word}`;
  if (el.dataset.cmd === key) return;
  el.dataset.cmd = key;
  const parts: (string | Node)[] = [];
  if (icon) parts.push(`${icon} `);
  if (pre) {
    const c = document.createElement('span');
    c.className = 'cmd';
    c.textContent = pre;
    parts.push(c);
  }
  parts.push(word);
  el.replaceChildren(...parts);
}
/** 누를 수는 있지만 지금은 할 수 없는 버튼 (누르면 까닭을 알려 준다: disabled 는 눌러도 아무 말이 없다) */
function setOff(el: HTMLElement, off: boolean): void {
  el.classList.toggle('is-off', off);
  setAttr(el, 'aria-disabled', String(off));
}

// ── 첫 판 안내 (3.2.0. coach.ts) ──
// 새 소식이 뜨기 전에 정한다: 처음 온 사람만. 정했으면 남겨 둔다 (첫 판 도중에 새로 고쳐도 이어서)
let coachOn = coachWanted(store(COACH_KEY), store('cf-seen-version'), store('cf-name'));
if (coachOn) store(COACH_KEY, 'todo');
const coachDone = new Set<CoachStep>();
let coachShown: CoachStep | null = null;
let coachStarAt = 0;
function endCoach(): void {
  coachOn = false;
  coachShown = null;
  store(COACH_KEY, 'done');
}
// 도박 · 전설 도구 안내 (4.1.0): 첫 판 안내와 같은 자리에, 쓸모가 생기는 순간에 한 번씩
const tipsDone = storedTips(store(TIPS_KEY));
const tipClock = new TipClock();
/** 이때까지는 다음 안내를 꺼내지 않는다 */
let tipRest = 0;
function restTips(): void {
  tipRest = performance.now() + TIP_REST_MS;
  window.setTimeout(() => refreshUi(), TIP_REST_MS + 50);
}
function endTip(tip: Tip): void {
  if (tipsDone.has(tip)) return;
  // 다른 탭이 그사이에 끝낸 것을 지우지 않게 함께 남긴다
  for (const k of storedTips(store(TIPS_KEY))) tipsDone.add(k);
  tipsDone.add(tip);
  store(TIPS_KEY, [...tipsDone].join(','));
  restTips();
}
/** ✕: 지금 보이는 안내만 끈다 (첫 판 안내는 남은 줄도 모두) */
$('btn-coach-off').addEventListener('click', () => {
  if (coachShown) endCoach();
  else if (tipClock.shown) endTip(tipClock.shown);
  restTips();
  refreshUi();
});
// 여기서 누른 Space 는 웨이브 시작이 아니라 이 버튼을 누른 것이다 (다른 단축키는 그대로)
$('btn-coach-off').addEventListener('keydown', (ev) => {
  if (ev.key === ' ') ev.stopPropagation();
});
/** 방금 사라진 ✕ 의 자리 (COACH_GHOST_MS 동안 그 자리의 누름을 맵으로 넘기지 않는다. 이어서 치면 늘어나되 last 까지만) */
let ghost: { box: DOMRect; until: number; last: number } | null = null;
function onGhost(ev: PointerEvent): boolean {
  if (!ghost || performance.now() >= ghost.until) return false;
  const pad = 8;
  const { left, right, top, bottom } = ghost.box;
  if (ev.clientX < left - pad || ev.clientX > right + pad || ev.clientY < top - pad || ev.clientY > bottom + pad) return false;
  ghost.until = Math.min(ghost.last, performance.now() + COACH_GHOST_MS);
  return true;
}
/** 상태가 올 때마다: 지금 할 안내 하나를 무대 위에 (첫 판 안내가 먼저) */
function refreshCoach(s: ViewState | null, pairs: boolean, paused: boolean): void {
  // 끊긴 동안은 끊김 글이 같은 자리에 뜬다
  const step = playing && !netShown ? coachShown : null;
  const now = performance.now();
  if (s && playing) for (const k of finishedTips(s)) endTip(k);
  if (tipClock.shown && tipClock.seen(tipClock.shown, now) >= TIP_MS) endTip(tipClock.shown);
  // 가려졌거나(멈춤 · 축하 화면, 다른 탭) 연결이 끊긴 동안은 꺼내지 않고, 보인 시간으로도 치지 않는다
  const covered = paused || document.hidden || peek !== null || !$('screen-freeze').classList.contains('hidden');
  const rested = now >= tipRest || (tipClock.shown !== null && !tipsDone.has(tipClock.shown)); // 보이던 것은 쉬지 않는다
  const tip = s && playing && !step && !covered && !netShown && rested ? tipFor(s, pairs, tipsDone, tipClock.shown) : null;
  if (tipClock.show(tip, now)) window.setTimeout(() => refreshUi(), TIP_MS - tipClock.seen(tip!, now) + 50);
  const box = $('coach');
  if (!step && !tip && !box.classList.contains('hidden')) ghost = { box: $('btn-coach-off').getBoundingClientRect(), until: now + COACH_GHOST_MS, last: now + COACH_GHOST_MS * 2.5 };
  box.classList.toggle('hidden', !step && !tip);
  if (step) setText($('coach-text'), COACH_TEXT[step]);
  else if (tip && s) setText($('coach-text'), tipText(tip, s.deck));
}
/** 첫 판 안내: 끝난 줄을 지우고 지금 할 줄을 coachShown 에 (안내 줄과 카드도 이것을 본다: refreshUi 가 먼저 부른다) */
function nextStep(s: ViewState, pairs: boolean): void {
  for (const k of finishedSteps(s)) coachDone.add(k);
  // ★ 안내는 할 일이 없으니 잠깐 보여 주고 끝낸다
  if (coachShown === 'star' && performance.now() - coachStarAt >= STAR_MS) coachDone.add('star');
  // 첫 판이 끝났거나 안내를 다 했으면 끝 (다음 판부터는 보이지 않는다)
  if (isOver(s) || COACH_STEPS.every((k) => coachDone.has(k))) return endCoach();
  const step = coachStep(s, pairs, coachDone);
  if (step === 'star' && coachShown !== 'star') {
    coachStarAt = performance.now();
    window.setTimeout(() => refreshUi(), STAR_MS + 50);
  }
  coachShown = step;
}

// ── 다음 스프린트 미리 보기 (4.2.0. nextwave.ts) ──
/** 열려 있는 카드의 스프린트와 맵 (닫혀 있으면 null) */
let peek: { wave: number; map: MapId } | null = null;
/** 카드를 열 수 있는 때: 웨이브 사이에, 고른 도구도 모드도 없을 때. 첫 판 안내 중에는 열지 않는다 */
function canPeek(s: ViewState | null, paused: boolean): s is ViewState {
  return !!s && playing && s.status === 'build' && ui.selected === null && ui.mode === 'none' && !paused && !netShown && !coachShown && $('screen-freeze').classList.contains('hidden');
}
function openPeek(s: ViewState): void {
  const n = s.wave + 1;
  peek = { wave: n, map: s.map };
  $('next-title').textContent = `Sprint ${n} · ${waveAt(n).name}`;
  $('next-list').replaceChildren(
    ...nextRows(n, s.map).map((r) => {
      const li = document.createElement('li');
      li.className = `next-card__row${ENEMIES[r.kind].boss ? ' is-boss' : ''}`;
      const src = spr.enemy[r.kind];
      const art = document.createElement('canvas');
      art.width = src.width;
      art.height = src.height;
      art.className = 'next-card__art';
      art.setAttribute('aria-hidden', 'true');
      art.getContext('2d')!.drawImage(src, 0, 0);
      const title = document.createElement('b');
      title.textContent = r.title;
      const stats = document.createElement('span');
      stats.textContent = r.stats;
      li.append(art, title, stats);
      if (r.trait) {
        const trait = document.createElement('small');
        trait.textContent = r.trait;
        li.append(trait);
      }
      return li;
    }),
  );
  $('next-note').textContent = hasArmor(n) ? ARMOR_NOTE : '';
  $('next-card').classList.remove('hidden');
  $('next-list').scrollTop = 0; // 보인 뒤에: 숨은 동안에는 바뀌지 않고, 다시 보이면 전에 굴린 자리로 돌아간다
  setAttr($('btn-next'), 'aria-expanded', 'true');
}
/** at: 맵을 눌러 닫았으면 그 자리 (손가락 너비만큼, ✕ 와 같은 크기로) */
function closePeek(at?: PointerEvent): void {
  if (!peek) return;
  // 두 번 톡톡 친 두 번째 누름이 밑의 빈칸에 도구를 깔지 않게 (안내의 ✕ 와 같다)
  const now = performance.now();
  const box = at ? new DOMRect(at.clientX - 12, at.clientY - 12, 24, 24) : $('btn-next-close').getBoundingClientRect();
  ghost = { box, until: now + COACH_GHOST_MS, last: now + COACH_GHOST_MS * 2.5 };
  // 가려 두었던 도박 · 전설 안내는 조금 뒤에: 그 ✕ 가 같은 자리에 바로 뜨면 두 번째 누름이 안내를 영영 끈다
  restTips();
  const inside = $('next-card').contains(document.activeElement);
  peek = null;
  $('next-card').classList.add('hidden');
  setAttr($('btn-next'), 'aria-expanded', 'false');
  // 자판으로 닫았으면 초점을 연 곳으로 (잃어버리면 다음 Space 가 웨이브를 시작한다)
  if (inside) $('btn-next').focus();
}
$('btn-next').addEventListener('click', (ev) => {
  // 손 · 마우스로 눌렀으면 초점을 남기지 않는다: 그다음 Space 는 git push
  if (ev.detail > 0) $('btn-next').blur();
  audio.unlock();
  const s = current();
  if (peek) closePeek();
  else if (canPeek(s, pausedShown())) openPeek(s);
  refreshUi();
});
$('btn-next-close').addEventListener('click', (ev) => {
  if (ev.detail > 0) $('btn-next-close').blur();
  closePeek();
  refreshUi();
});
// 여기서 누른 Space 는 웨이브 시작이 아니라 이 버튼을 누른 것이다 (카드의 목록에서는 굴리기). 안내 줄은 카드를 열고 닫을 수 있을 때만
$('next-card').addEventListener('keydown', (ev) => {
  if (ev.key === ' ') ev.stopPropagation();
});
$('btn-next').addEventListener('keydown', (ev) => {
  if (ev.key === ' ' && (peek || canPeek(current(), pausedShown()))) ev.stopPropagation();
});

// ── 타이틀 ──
$('tagline').textContent = GAME_TAGLINE;
($('title-art') as HTMLCanvasElement).getContext('2d')!.drawImage(spr.dev, 0, 0);
$('btn-version').textContent = `v${APP_VERSION} · 새 소식`;
const nameInput = $<HTMLInputElement>('name-input');
nameInput.maxLength = NAME_MAX_LEN;
nameInput.value = store('cf-name') ?? '';
const titlePicker = new MapPicker($('map-pick'), $('map-info'), 4, EMPTY.map);
titlePicker.onChange = (map) => {
  picks.pickMap(map);
  paintPicks();
};

// ── package.json 고르기 (3.0.0) ──
$('deck-sub').textContent = `package.json 도구 ${DECK_SIZE}개 고르기`;
/** 다음 판에 쓸 맵과 package.json (4.3.0. picks.ts). 손으로 고른 것만 이 브라우저에 남긴다 */
const picks = new Picks({ map: storedMap(store(MAP_KEY)), deck: storedDeck(store(DECK_KEY)) }, (own) => {
  store(MAP_KEY, own.map);
  store(DECK_KEY, JSON.stringify(own.deck));
});
const deckPick = new DeckPicker($('deck-pick'), $('deck-count'), $('deck-info'), (k) => spr.tower[k], picks.deck);
deckPick.onChange = (deck) => {
  picks.pickDeck(deck);
  paintPicks();
};
/** 고른 것을 화면에. 잠든 서버에 연결하는 동안 바꿨으면, 다시 시도하는 연결은 바꾼 것으로 새 판을 만든다 */
function paintPicks(): void {
  if (titlePicker.value !== picks.map) titlePicker.set(picks.map);
  if (EMPTY.map !== picks.map) EMPTY = newGame(picks.map); // 타이틀 뒤의 빈 맵
  if (!sameDeck(deckPick.value, picks.deck)) deckPick.set(picks.deck);
  if (!playing) {
    net.useMap(picks.map);
    net.useDeck(picks.ready);
  }
  refreshStart();
  refreshResultDeck();
  paintDaily();
}

function refreshStart(): void {
  const b = $<HTMLButtonElement>('btn-start');
  const hint = deckHint(deckPick.value);
  b.disabled = connecting || renewing || !deckPick.ok;
  setText(b, hint ? `📦 ${hint}` : '▶ npm run defend');
}
refreshStart();

// ── 오늘의 빌드 (4.3.0. shared daily.ts, 켜고 끄는 것은 picks.ts) ──
const today = (): Daily => dailyOf(kstDay(Date.now()));
/** 하고 있는 판이 오늘의 빌드로 시작한 것이면 그 빌드. 새로 고쳐 이어 해도 알 수 있게 날짜를 이 탭에 남긴다 */
const RUN_KEY = 'cf-daily-run';
let run: Daily | null = /^\d{1,6}$/.test(tab(RUN_KEY) ?? '') ? dailyOf(Number(tab(RUN_KEY))) : null;
function setRun(d: Daily | null): void {
  run = d;
  tab(RUN_KEY, d ? String(d.day) : null);
}
let paintedDay = 0;
function paintDaily(): void {
  const d = picks.daily ?? today();
  paintedDay = today().day;
  const best = storedDaily(store(DAILY_KEY), d.day);
  const btn = $('btn-daily');
  btn.hidden = coachOn; // 처음 온 사람의 첫 판은 기본 구성이 낫다
  setText(btn, `📅 오늘의 빌드${best >= DAILY_GOAL ? ' ✔' : ''}`);
  setAttr(btn, 'aria-pressed', String(picks.daily !== null));
  titlePicker.paint();
}
titlePicker.instead = () => {
  const d = picks.daily;
  if (!d) return '';
  const best = storedDaily(store(DAILY_KEY), d.day);
  // 가장 긴 전설 이름으로도 맵 설명이 쓰던 줄 안에 들게 짧게 (줄이 늘면 시작 버튼이 밀린다)
  return `📅 ${TOWERS[d.legend].icon} ${TOWERS[d.legend].name} 재료 · ${best ? `오늘 ${best}` : `${DAILY_GOAL} 스프린트 막기`}`;
};
$('btn-daily').addEventListener('click', () => {
  if (picks.daily) picks.turnOff();
  else picks.turnOn(today());
  paintPicks();
});
/** 자정을 넘겼으면: 타이틀에서 켜 둔 것은 새 날의 것으로 (하고 있는 판과, 결과에서 고치러 온 것은 시작한 날의 것이다) */
function checkDay(): void {
  const d = today();
  if (picks.daily && picks.daily.day !== d.day && !playing && !connecting && !renewing) {
    picks.turnOn(d);
    paintPicks();
  } else if (d.day !== paintedDay) paintDaily();
}

/** 결과 화면에서 package.json 을 고치러 타이틀로 (연결은 그대로 두고, 시작하면 새 판) */
function openTitleAgain(): void {
  titleAgain = true;
  picks.pickMap(resultPicker.value); // 결과 화면에서 고른 맵
  paintPicks();
  $('screen-title').classList.add('is-again');
  $('screen-result').classList.add('hidden');
  $('screen-title').classList.remove('hidden');
  // 고른 도구에 초점 (설명 칸에 고르지 않은 도구의 설명이 뜨지 않게)
  ($('deck-pick').querySelector('.deck-pick__opt.is-on') as HTMLElement | null)?.focus({ preventScroll: true });
}
function closeTitleAgain(backToResult: boolean): void {
  titleAgain = false;
  $('screen-title').classList.remove('is-again');
  $('screen-title').classList.add('hidden');
  picks.cancel(); // 덜 고른 채로 돌아가면 마지막으로 다 골라져 있던 것
  paintPicks();
  if (backToResult) {
    resultPicker.set(picks.map);
    refreshRetry();
    $('screen-result').classList.remove('hidden');
  }
}

// ── 아래 독: package.json 칸 (누르면 npm update) ──
interface SlotEl {
  btn: HTMLButtonElement;
  art: HTMLCanvasElement;
  up: HTMLElement;
  name: HTMLElement;
  cost: HTMLElement;
  kind: TowerId | null;
}
const slots: SlotEl[] = [];
for (let i = 0; i < DECK_SIZE; i++) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'slot';
  const art = document.createElement('canvas');
  art.className = 'slot__art';
  art.setAttribute('aria-hidden', 'true');
  const up = document.createElement('span');
  up.className = 'slot__up';
  const name = document.createElement('span');
  name.className = 'slot__name';
  const cost = document.createElement('span');
  cost.className = 'slot__cost';
  btn.append(art, up, name, cost);
  btn.addEventListener('click', () => onSlot(i));
  $('deck-bar').append(btn);
  slots.push({ btn, art, up, name, cost, kind: null });
}

/**
 * 도구 패널이 닫히면 같은 자리에 이 칸들이 드러난다. 패널의 ✕ 나 지우기를 두 번 톡톡 친 두 번째 누름에
 * npm update(100 SP 부터)가 걸리지 않게, 방금 누른 버튼과 겹치는 칸은 잠깐 받지 않는다 (4.1.0)
 */
let slotRest: { box: DOMRect; until: number } | null = null;
/** 패널이 닫히기 전에 부른다 */
function restSlots(id: 'tp-close' | 'tp-uninstall'): void {
  slotRest = { box: $(id).getBoundingClientRect(), until: performance.now() + COACH_GHOST_MS };
}
function slotResting(btn: HTMLElement): boolean {
  if (!slotRest || performance.now() >= slotRest.until) return false;
  const a = btn.getBoundingClientRect();
  const b = slotRest.box;
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}
function onSlot(i: number): void {
  audio.unlock();
  if (slotResting(slots[i]!.btn)) return;
  const s = current();
  const info = s ? slotInfos(s)[i] : undefined;
  if (!s || !info || !playing) return;
  if (!info.ok) return deny(isOver(s) ? 'over' : info.cost === null ? 'maxup' : 'money');
  send({ t: 'update', kind: info.kind });
  audio.play('update');
}

function paintSlots(s: ViewState | null): void {
  const infos = s ? slotInfos(s) : [];
  slots.forEach((el, i) => {
    const info = infos[i];
    el.btn.classList.toggle('is-away', !info);
    if (!info) return;
    if (el.kind !== info.kind) {
      el.kind = info.kind;
      const src = spr.tower[info.kind];
      el.art.width = src.width;
      el.art.height = src.height;
      el.art.getContext('2d')!.drawImage(src, 0, 0);
      el.name.textContent = TOWERS[info.kind].short;
    }
    const def = TOWERS[info.kind];
    setText(el.up, info.level > 0 ? `+${info.level}` : '');
    setText(el.cost, info.cost === null ? 'MAX' : `⬆${info.cost}`);
    el.btn.classList.toggle('is-max', info.cost === null);
    el.btn.classList.toggle('is-bag', info.inBag);
    setOff(el.btn, !info.ok);
    const label = [
      `${def.name}: npm update ${info.level}/${UPDATE.costs.length}`,
      info.cost === null ? '끝까지 했어요' : `다음 ${info.cost} SP (힘 +${Math.round(UPDATE.bonus * 100)}%)`,
      `맵에 ${info.owned}개`,
      info.inBag ? '이번 바퀴에 아직 안 나왔어요 (다음 뽑기에 나올 수 있어요)' : '이번 바퀴에 이미 나왔어요',
    ].join(' · ');
    setAttr(el.btn, 'aria-label', label);
    if (el.btn.title !== label) el.btn.title = label;
  });
}

function showBanner(text: string, kind: '' | 'good' | 'bad' = '', ms = 1800): void {
  const el = $('banner');
  el.textContent = text;
  el.className = `banner${kind ? ` banner--${kind}` : ''}`;
  void el.offsetWidth;
  window.clearTimeout(bannerTimer);
  bannerTimer = window.setTimeout(() => el.classList.add('hidden'), ms);
}

function deny(reason: Parameters<typeof reasonText>[0]): void {
  audio.play('deny');
  showBanner(reasonText(reason), 'bad', reason === 'pit' || reason === 'spike' || reason === 'ulimit' ? 2400 : 1500);
}

/** 지금 화면이 보고 있는 서버 상태 (아직 없으면 null) */
function current(): ViewState | null {
  return view.state(performance.now());
}

function selectedTower(s: ViewState | null): Tower | undefined {
  return s && ui.selected !== null ? s.towers.find((t) => t.id === ui.selected) : undefined;
}

/**
 * 독 위 안내 줄. 한 줄에 다 들어가지 않으면 짧은 글로 바꾼다:
 * 좁은 화면에서 긴 글 때문에 정작 할 일이 잘려 안 보이지 않게. 글이나 폭이 바뀔 때만 잰다
 */
const hintEl = $('build-hint');
let hintW = 0;
let hintKey = '';
function setHint(full: string, short: string, on: boolean): void {
  const key = `${full}\n${short}\n${hintW}\n${on}`;
  if (key === hintKey) return;
  hintKey = key;
  hintEl.classList.toggle('is-off', !on);
  hintEl.textContent = full;
  // 넓은 화면은 여러 줄로 꺾이므로 높이도 본다 (한 줄 높이는 글꼴에 따라 1~2px 넘칠 수 있어 여유를 둔다)
  if (short !== full && (hintEl.scrollWidth > hintEl.clientWidth || hintEl.scrollHeight > hintEl.clientHeight + 4)) hintEl.textContent = short;
}
/**
 * 도구 패널의 능력치 (4.0.1): 한 줄에 다 들어가지 않으면(좁은 폰에서 옆에 조합 버튼이 설 때) 짧은 글로.
 * beside: 옆 버튼의 글 (남는 폭이 달라진다). 글이나 폭이 바뀔 때만 잰다
 */
const statsEl = $('tp-stats');
const panelEl = $('tower-panel');
let panelW = 0;
let statsKey = '';
function setStats(full: string, short: string, beside: string): void {
  const key = `${full}\n${short}\n${beside}\n${panelW}`;
  if (key === statsKey) return;
  statsKey = key;
  statsEl.textContent = full;
  if (statsEl.scrollWidth > statsEl.clientWidth) statsEl.textContent = short;
  statsEl.title = full;
}
// 글꼴이 늦게 오면 다른 글꼴의 폭으로 잰 것이 남는다: 오고 나서 다시 잰다
void document.fonts.ready.then(() => {
  hintKey = statsKey = '';
  refreshUi();
});
new ResizeObserver(() => {
  if (hintEl.clientWidth === hintW && panelEl.clientWidth === panelW) return;
  hintW = hintEl.clientWidth;
  panelW = panelEl.clientWidth;
  refreshUi();
}).observe(document.querySelector('.dock')!);

/** 좁은 폰에서 한 줄에 들지 않는 도구 설명의 짧은 글 */
const SHORT_DESC: Partial<Record<TowerId, string>> = { observ: '모든 버그가 받는 피해 +20%, 사라진 버그도 보인다' };

const INSTALL_SUB: Record<InstallBlock, string> = { over: '—', ulimit: 'ulimit 꽉 참', money: 'SP 부족', nospot: '빈칸 없음' };

// ── HUD, 독 ──
function refreshUi(): void {
  const s = current();
  const now = performance.now();
  const money = s?.money ?? 0;
  const lives = s?.lives ?? START_LIVES;
  $('lives').textContent = `${lives}`;
  $('lives').parentElement!.classList.toggle('is-low', lives <= START_LIVES / 4);
  $('money').textContent = `${money}`;
  const w = s?.wave ?? 0;
  $('wave').textContent = waveLabel(w);

  // 고른 도구가 사라졌으면(합쳐지거나 지워졌거나 새 판) 놓는다. 모드가 더는 맞지 않으면 끝낸다
  let t = selectedTower(s);
  if (ui.selected !== null && s && !t) ui = { selected: null, mode: 'none' };
  if (t && s && ui.mode === 'move' && s.status !== 'build') ui = { ...ui, mode: 'none' };
  if (t && s && ui.mode === 'merge' && mergePartners(s, t).length === 0) ui = { ...ui, mode: 'none' };
  if (s && isOver(s)) ui = { selected: null, mode: 'none' };
  t = selectedTower(s);
  if (armed && (now >= armed.until || armed.id !== t?.id)) armed = null;
  for (const act of ['uninstall', 'audit'] as const) if (armed?.act !== act && $(ARM_BTN[act]).style.minWidth) $(ARM_BTN[act]).style.minWidth = '';

  paintSlots(s);

  // 📦 npm install
  const inst = s ? installInfo(s) : null;
  const ib = $<HTMLButtonElement>('btn-install');
  setOff(ib, !inst || inst.block !== null || !playing);
  setText($('install-sub'), inst ? `${inst.block ? INSTALL_SUB[inst.block] : `${inst.cost} SP`} · ${inst.count}/${ULIMIT}` : '·');
  setAttr(ib, 'aria-label', inst ? `npm install: ${inst.cost} SP, 도구 ${inst.count}/${ULIMIT}${inst.block ? `, ${INSTALL_SUB[inst.block]}` : ''}` : 'npm install');

  // ▶ git push
  const waveBtn = $<HTMLButtonElement>('btn-wave');
  if (s?.status === 'build') {
    waveBtn.disabled = wantPaused.shown(s.paused, now);
    setText($('wave-main'), '▶ git push');
    setText($('wave-sub'), `Sprint ${s.wave + 1}${hasBoss(s.wave + 1) ? ' 👑' : ''}`);
    waveBtn.title = waveAt(s.wave + 1).name;
  } else {
    waveBtn.disabled = true;
    setText($('wave-main'), s?.status === 'wave' ? `⏳ Sprint ${s.wave}` : '▶ git push');
    setText($('wave-sub'), s?.status === 'wave' ? waveAt(s.wave).name : '—');
    waveBtn.title = s?.status === 'wave' ? waveAt(s.wave).name : '';
  }
  // 누른 것은 서버가 확인할 때까지 그대로 보여 준다 (늦게 도착한 옛 상태로 깜빡이지 않게. pending.ts)
  const speed = wantSpeed.shown((s?.speed ?? 1) as Speed, now);
  const paused = s ? wantPaused.shown(s.paused, now) : false;
  $('btn-speed').textContent = `×${speed}`;

  // 안내 줄: 모드 → 전설 준비 끝 → 고른 도구가 하는 일 → 다음이 보스 → 한도 · 짝 → 다음 스프린트 (처음에는 하는 법) (자리는 늘 차지한다: 독의 높이가 바뀌면 맵 크기가 흔들린다)
  const paired = s && !isOver(s) ? pairedIds(s) : new Set<number>();
  const ready = s ? octopusReady(s) : null;
  if (coachOn && s && playing) nextStep(s, paired.size > 0);
  // 첫 판 안내가 떠 있는 동안은 카드를 열 수 없으므로 안내 줄도 하는 법을 말한다
  const next = s?.status === 'build' && s.wave >= NEXT_FROM && !coachShown ? nextLine(s.wave + 1) : null;
  if (ui.mode === 'merge') setHint('⤵ 반짝이는 짝을 누르면 합쳐져요 · Esc 취소', '⤵ 반짝이는 짝을 누르세요', true);
  else if (ui.mode === 'move') setHint('git mv: 옮길 빈칸을 누르세요 · Esc 취소', '옮길 빈칸을 누르세요', true);
  else if (ready && (!t || (RECIPES[ready] as readonly TowerId[]).includes(t.kind))) {
    // 전설 재료가 다 모였다 (4.1.0): 모르고 지나치거나 재료를 합쳐 버리지 않게. 자리도 둘이 비므로 ulimit 보다 먼저.
    // 마지막 재료는 합치기 · 도박으로 생기고 그 도구는 고른 채로 남으므로, 재료를 고른 동안에도 보인다
    const star = `★${OCTOPUS_MIN_LEVEL + 1}`;
    const icons = RECIPES[ready].map((k) => TOWERS[k].icon).join('');
    const text = t && t.level >= OCTOPUS_MIN_LEVEL ? '✨ 전설 준비 끝: 🐙 버튼을 누르면 합쳐져요' : `✨ 전설 준비 끝: ${star} ${icons} 하나를 누르고 🐙 버튼`;
    setHint(text, text, true);
  } else if (t) {
    const d = TOWERS[t.kind];
    setHint(`${d.icon} ${d.desc}`, `${d.icon} ${SHORT_DESC[t.kind] ?? d.desc}`, true);
  } else if (next && hasBoss(s!.wave + 1)) setHint(next.full, next.short, true);
  else if (inst?.block === 'ulimit') setHint(`ulimit 이 찼어요 (${ULIMIT}개): 같은 도구 · 같은 ★ 둘을 합치세요`, 'ulimit 이 찼어요: 합치거나 지우세요', true);
  else if (paired.size) setHint('✨ 합칠 수 있는 짝이 있어요: 도구를 누르고 git merge', '✨ 합칠 짝이 있어요', true);
  else if (next) setHint(next.full, next.short, true);
  else setHint('빈칸을 누르면 📦 npm install · 도구를 누르면 합치기 · 옮기기', '빈칸을 누르면 도구가 깔려요', false);

  // 카드는 볼 수 있는 동안만, 그 스프린트의 것만 (웨이브 시작 · 도구 고르기 · 멈춤 · 끊김 · 새 판이면 닫는다)
  const peekable = canPeek(s, paused);
  if (peek && (!peekable || peek.wave !== s.wave + 1 || peek.map !== s.map)) closePeek();
  $('btn-next').classList.toggle('can-peek', peekable);
  setAttr($('btn-next'), 'aria-label', peekable ? `${hintEl.textContent ?? ''}. 누르면 다음 스프린트 미리 보기` : (hintEl.textContent ?? ''));

  refreshCoach(s, paired.size > 0, paused);

  // 둘은 같은 칸에 겹쳐 있다: 보이지만 않게 해서 독의 높이가 바뀌지 않게 한다 (맵 크기가 흔들리지 않게)
  $('tower-panel').classList.toggle('is-away', !t);
  $('deck-bar').classList.toggle('is-away', !!t);
  if (t && s) {
    const def = TOWERS[t.kind];
    const i = s.deck.indexOf(t.kind);
    const up = i >= 0 ? (s.ups[i] ?? 0) : 0;
    const star = document.createElement('span');
    star.className = 'tp-star';
    star.textContent = isLegend(t.kind) ? '전설' : starText(t.level);
    star.style.color = towerColor(t.kind, t.level);
    const parts: (string | Node)[] = [`${def.icon} ${def.name} `, star];
    if (up > 0) {
      const u = document.createElement('span');
      u.className = 'tp-up';
      u.textContent = ` +${up}`;
      parts.push(u);
    }
    const nameKey = `${t.kind}:${t.level}:${up}`;
    const nameEl = $('tp-name');
    if (nameEl.dataset.key !== nameKey) {
      nameEl.dataset.key = nameKey;
      nameEl.replaceChildren(...parts);
    }
    const partners = mergePartners(s, t).length;
    const legend = isLegend(t.kind);
    const maxed = t.level >= MAX_STAR - 1 || legend;
    const mb = $('tp-merge');
    if (ui.mode === 'merge') setCmd($('tp-merge-main'), '✕', '', '취소');
    else setCmd($('tp-merge-main'), '⤵', 'git ', 'merge');
    setText($('tp-merge-sub'), ui.mode === 'merge' ? '짝 고르는 중' : legend ? '전설' : maxed ? `★${MAX_STAR} 끝` : partners > 1 ? `짝 ${partners}개` : partners === 1 ? '합치기' : '짝 없음');
    setOff(mb, ui.mode !== 'merge' && (partners === 0 || maxed));
    setAttr(mb, 'aria-label', ui.mode === 'merge' ? '합치기 취소' : `git merge: 같은 도구 · 같은 ★ 짝 ${partners}개`);
    const ab = $('tp-audit');
    const au = auditInfo(s, t);
    const auArmed = armed?.act === 'audit' && armed.id === t.id && au.confirm;
    if (auArmed) setCmd($('tp-audit-main'), '', '', '한 번 더!');
    else setCmd($('tp-audit-main'), '🎲', 'npm ', 'audit');
    ab.classList.toggle('is-armed', auArmed);
    setText($('tp-audit-sub'), au.block === 'legend' ? '전설' : au.block === 'auditmax' ? `★${MAX_STAR} 끝` : `${au.cost} SP ${au.chance}%`);
    setOff(ab, au.block !== null);
    setAttr(
      ab,
      'aria-label',
      au.block === 'legend'
        ? 'npm audit fix --force: 전설 도구는 할 수 없어요'
        : au.cost === null
        ? `npm audit fix --force: ★${MAX_STAR} 은 할 수 없어요`
        : `${auArmed ? '정말 걸까요? 한 번 더 누르면 ' : ''}npm audit fix --force: ${au.cost} SP. ${au.chance}% 확률로 같은 도구 ★${t.level + 2}, 아니면 ★${t.level + 1} 그대로 다른 도구로 바뀌어요`,
    );
    // git merge --octopus (4.0.0): 이 판 package.json 의 조합법 재료일 때만 보인다
    const ob = $('tp-octopus');
    const oc = octopusInfo(s, t);
    const lg = oc.legend ? TOWERS[oc.legend] : null;
    if (ob.hidden !== !lg) ob.hidden = !lg;
    if (lg) {
      const need = oc.missing.map((k) => TOWERS[k].icon).join('');
      setText($('tp-oc-sub'), oc.block === null ? `→ ${lg.icon} 전설` : oc.block === 'legendlimit' ? '전설은 하나만' : oc.block === 'lowstar' ? `★${OCTOPUS_MIN_LEVEL + 1} 를 골라요` : `★${OCTOPUS_MIN_LEVEL + 1} 필요 ${need}`);
      setOff(ob, oc.block !== null);
      setAttr(
        ob,
        'aria-label',
        oc.block === null
          ? `git merge --octopus: 재료 셋을 합쳐 전설 도구 ${lg.name} 하나를 만들어요`
          : oc.block === 'legendlimit'
          ? 'git merge --octopus: 전설 도구는 한 판에 하나만 둘 수 있어요'
          : oc.block === 'lowstar'
          ? `git merge --octopus: 재료는 다 모였어요. ★${OCTOPUS_MIN_LEVEL + 1} 이상인 재료를 고르면 전설 도구를 만들 수 있어요 (${lg.name})`
          : `git merge --octopus: ${lg.name} 을 만들려면 ${oc.missing.map((k) => TOWERS[k].name).join(', ')} 이 ★${OCTOPUS_MIN_LEVEL + 1} 이상이어야 해요`,
      );
    }
    const stats = (short: boolean): string => towerStats(t.kind, t.level, powerOf(s, t.kind), short).join(' · ');
    setStats(stats(false), stats(true), lg ? ($('tp-oc-sub').textContent ?? '') : '');
    const vb = $('tp-move');
    if (ui.mode === 'move') setCmd($('tp-move-main'), '✕', '', '취소');
    else setCmd($('tp-move-main'), '', 'git ', 'mv');
    setText($('tp-move-sub'), ui.mode === 'move' ? '빈칸 고르는 중' : s.status === 'build' ? '옮기기' : '웨이브 사이에');
    setOff(vb, ui.mode !== 'move' && s.status !== 'build');
    const ub = $('tp-uninstall');
    const { refund } = uninstallInfo(t);
    const isArmed = armed?.act === 'uninstall' && armed.id === t.id;
    if (isArmed) setCmd($('tp-un-main'), '', '', '한 번 더!');
    else setCmd($('tp-un-main'), '', 'npm ', 'uninstall');
    setText($('tp-un-sub'), refund > 0 ? `+${refund} SP` : '0 SP');
    ub.classList.toggle('is-armed', isArmed);
    const back = refund > 0 ? `지우고 ${refund} SP 를 돌려받아요` : '지워요. 전설 도구는 SP 를 돌려받지 못해요';
    setAttr(ub, 'aria-label', isArmed ? `정말 지울까요? 한 번 더 누르면 ${back}` : `npm uninstall: ${back}`);
  }
  // 멈춤 화면에 지금 하는 판의 맵 (HUD 와 독의 높이는 그대로 둔다)
  const where = `🗺️ ${mapName(s?.map ?? EMPTY.map)}`;
  const pm = $('pause-map');
  if (pm.textContent !== where) pm.textContent = where;
  // 서버가 멈춤 상태면 멈춤 화면을 띄운다 (끊겼다 다시 붙었을 때 포함)
  if (playing && s) $('screen-pause').classList.toggle('hidden', !(paused && !isOver(s)));
}

/** 맵 누르기 · 버튼 · 단축키가 고른 일을 한다 (tap.ts) */
function apply(a: Action): void {
  switch (a.t) {
    case 'install':
      // 서버에 부탁한다. 깔렸는지는 다음 상태(install 일)에서 보이고 소리가 난다
      send({ t: 'install', col: a.col, row: a.row });
      break;
    case 'merge':
      ask(a.id);
      send({ t: 'merge', id: a.id, other: a.other });
      // 합친 결과는 먼저 고른 도구의 칸에 선다: 무엇이 됐는지 바로 보이게 계속 고른 채로
      ui = { selected: a.id, mode: 'none' };
      break;
    case 'audit':
      // 서버가 뽑는다. 붙었는지는 다음 상태(audit 일)에서 보이고 소리가 난다. 결과를 보게 계속 고른 채로
      ask(a.id);
      send({ t: 'audit', id: a.id });
      ui = { selected: a.id, mode: 'none' };
      break;
    case 'octopus':
      // 서버가 재료를 다시 확인하고 합친다. 전설은 고른 도구의 칸에 선다: 무엇이 됐는지 보이게 계속 고른 채로
      send({ t: 'octopus', id: a.id, a: a.a, b: a.b });
      ui = { selected: a.id, mode: 'none' };
      break;
    case 'move':
      send({ t: 'move', id: a.id, col: a.col, row: a.row });
      audio.play('move');
      ui = { selected: a.id, mode: 'none' };
      break;
    case 'select':
      ui = { selected: a.id, mode: 'none' };
      break;
    case 'deselect':
      ui = { selected: null, mode: 'none' };
      break;
    case 'cancel':
      ui = { ...ui, mode: 'none' };
      break;
    case 'mode':
      ui = { ...ui, mode: a.mode };
      break;
    case 'deny':
      deny(a.reason);
      break;
    case 'info':
      showBanner(reasonText(a.reason), '', a.reason === 'path' ? 1500 : 2400);
      break;
  }
  if (a.t !== 'deny' && a.t !== 'info') armed = null;
  refreshUi();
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
  if (onGhost(ev)) return;
  // 카드 밖의 맵을 누른 것은 카드를 닫기만 한다 (밑의 빈칸에 SP 를 쓰지 않게)
  if (peek) {
    closePeek(ev);
    refreshUi();
    return;
  }
  const s = current();
  const tile = pointerTile(ev);
  if (!s || !tile || !playing) {
    apply({ t: 'deselect' });
    return;
  }
  apply(tapAction(s, ui, tile[0], tile[1]));
});

// ── 버튼 ──
function tryInstall(): void {
  audio.unlock();
  const s = current();
  if (!s || !playing) return;
  const { block } = installInfo(s);
  if (block) return deny(block);
  // 칸 없이: 서버가 다음 자리(점선으로 보이는 칸)에 깐다
  send({ t: 'install' });
}
/**
 * 한 번 더 눌러야 하는 버튼: 아직 확인이 아니면 true (버튼이 "한 번 더!" 로 바뀌고 ARM_MS 동안 기다린다).
 * 바로 앞의 누름에서 ARM_GAP_MS 가 지나지 않았으면 확인으로 치지 않고 다시 기다린다. 고르던 짝 · 칸은 그만둔다
 */
function firstPress(act: 'uninstall' | 'audit', id: number): boolean {
  const now = performance.now();
  if (armed && armed.act === act && armed.id === id && now < armed.until) {
    if (now - armed.at >= ARM_GAP_MS) {
      armed = null;
      return false;
    }
    showBanner('조금 천천히 한 번 더 눌러 주세요', '', 1500);
  } else {
    // 글이 "한 번 더!" 로 짧아져도 버튼이 손가락 밑에서 비켜나지 않게 폭을 그대로 둔다 (refreshUi 가 푼다)
    const b = $(ARM_BTN[act]);
    b.style.minWidth = `${b.offsetWidth}px`;
  }
  armed = { act, id, at: now, until: now + ARM_MS };
  ui = { ...ui, mode: 'none' };
  refreshUi();
  window.setTimeout(refreshUi, ARM_MS + 50);
  return true;
}
function tryAudit(): void {
  const s = current();
  if (!s) return;
  const a = auditAction(s, ui);
  const t = selectedTower(s);
  if (a.t !== 'deny' && t && unsettled(t)) return;
  if (a.t === 'audit' && t && auditInfo(s, t).confirm && firstPress('audit', t.id)) return;
  apply(a);
}
function tryUninstall(): void {
  audio.unlock();
  const s = current();
  const t = selectedTower(s);
  if (!s || !t) return;
  if (uninstallInfo(t).confirm && firstPress('uninstall', t.id)) return;
  armed = null;
  restSlots('tp-uninstall');
  send({ t: 'uninstall', id: t.id });
  audio.play('uninstall');
  apply({ t: 'deselect' });
}
$('btn-install').addEventListener('click', () => tryInstall());
$('tp-merge').addEventListener('click', () => {
  const s = current();
  if (s) apply(mergeAction(s, ui));
});
$('tp-audit').addEventListener('click', () => tryAudit());
$('tp-octopus').addEventListener('click', () => {
  const s = current();
  if (s) apply(octopusAction(s, ui));
});
$('tp-move').addEventListener('click', () => {
  const s = current();
  if (s) apply(moveAction(s, ui));
});
$('tp-uninstall').addEventListener('click', () => tryUninstall());
// 초점 둔 버튼에서 Enter 를 누르고 있으면 브라우저가 click 을 되풀이한다: 도구 버튼은 한 번 누른 것으로만 (4.1.0)
$('tower-panel').addEventListener('keydown', (ev) => {
  if (ev.repeat && ev.key === 'Enter') ev.preventDefault();
});
$('tp-close').addEventListener('click', () => {
  restSlots('tp-close');
  apply({ t: 'deselect' });
});
$('btn-wave').addEventListener('click', () => tryStartWave());
$('btn-speed').addEventListener('click', () => toggleSpeed());
$('btn-pause').addEventListener('click', () => setPaused(true));
$('btn-resume').addEventListener('click', () => setPaused(false));
// 같은 맵 · 같은 package.json 으로 처음부터
$('btn-quit').addEventListener('click', () => {
  // 하던 판은 서버가 그때까지로 기록하지만 결과는 보내지 않는다: 여기서 적어 둔다
  const s = current();
  if (s) noteRun(view.map, clearedOf(s));
  restart(view.map, view.hasKit ? view.kit.deck : picks.ready);
});
$('btn-freeze-retire').addEventListener('click', () => {
  send({ t: 'retire' });
  $('screen-freeze').classList.add('hidden');
});
$('btn-freeze-continue').addEventListener('click', () => {
  $('screen-freeze').classList.add('hidden');
  refreshUi(); // 가려져 있던 안내를 잇는다
  if (celebrated === 'freeze') showBanner(`🚀 4막 시작! ${DEPLOY_WAVE} 스프린트까지 막으면 새해 배포 성공이에요`, 'good', 3000);
  else showBanner('🌙 야근 시작! 버틸 만큼 버티고 Ⅱ 메뉴에서 퇴근하세요', 'good', 3000);
});

/** 마지막으로 띄운 축하 화면 (4.0.0: 30 스프린트 프리즈 성공, 40 스프린트 새해 배포 성공) */
let celebrated: 'freeze' | 'deploy' = 'freeze';
/** 축하 화면을 채워서 띄운다. 짓는 중이라 고르는 동안 게임은 흐르지 않는다 */
function showCelebration(kind: 'freeze' | 'deploy'): void {
  celebrated = kind;
  const c = celebrationOf(kind);
  $('freeze-code').textContent = c.code;
  $('freeze-title').textContent = c.title;
  $('freeze-text').textContent = c.text;
  const small = (text: string): HTMLElement => {
    const el = document.createElement('small');
    el.textContent = text;
    return el;
  };
  $('btn-freeze-retire').replaceChildren(c.retire[0], small(c.retire[1]));
  $('btn-freeze-continue').replaceChildren(c.next[0], small(c.next[1]));
  $('screen-freeze').classList.remove('hidden');
  refreshUi(); // 덮인 동안은 안내를 멈춘다
}
$('btn-retire').addEventListener('click', () => {
  send({ t: 'retire' });
  $('screen-pause').classList.add('hidden');
});
$('btn-retry').addEventListener('click', () => {
  picks.pickMap(resultPicker.value);
  paintPicks();
  restart(picks.map, picks.ready);
});
$('btn-deck').addEventListener('click', () => openTitleAgain());
$('btn-title-back').addEventListener('click', () => closeTitleAgain(true));
$('btn-start').addEventListener('click', () => startGame());
nameInput.addEventListener('keydown', (ev) => {
  if (ev.key === 'Enter' && !$<HTMLButtonElement>('btn-start').disabled) startGame();
});

/** 타이틀의 연결 상태 줄. 작은 화면에서는 맵 고르기에 밀려 첫 화면 아래에 있을 수 있어서, 글이 생기면 보이게 굴린다 */
function setTitleStatus(text: string): void {
  const el = $('status-text');
  el.textContent = text;
  if (text) el.scrollIntoView({ block: 'nearest' });
}

function startGame(): void {
  if (renewing) return;
  audio.unlock();
  if (!deckPick.ok) {
    audio.play('deny');
    return;
  }
  if (titleAgain) {
    // 결과 화면에서 고치러 왔다: 연결은 그대로 두고 새 판
    closeTitleAgain(false);
    restart(picks.map, picks.ready);
    return;
  }
  myName = sanitizeName(nameInput.value);
  if (myName === 'anonymous') {
    // 비워 두면 이 브라우저만의 익명 이름 (한 번 정하면 계속 같은 이름: 사람별 순위표에서 내 기록이 하나로 모이게)
    myName = store('cf-anon') ?? store('cf-anon', anonName(crypto.getRandomValues(new Uint16Array(1))[0]! % 10000)) ?? anonName(0);
  }
  store('cf-name', myName);
  nameInput.value = myName;
  const was = asking; // 타이틀에서 이미 오래 기다렸으면 처음부터 다시 세지 않는다
  connecting = true;
  useMine(myName);
  refreshStart();
  picks.start();
  net.start(myName, picks.map, picks.ready, was);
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
    // 옮기기는 웨이브 사이에만: 고르던 칸은 끝낸다
    if (ui.mode === 'move') ui = { ...ui, mode: 'none' };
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
  if (!playing || !s || isOver(s)) return;
  wantPaused.set(p, performance.now());
  send({ t: 'pause', on: p });
  refreshUi();
}
/** 새 판: 맵과 package.json 을 함께 보낸다 */
/** 새 판. 고른 것(picks)으로 */
function restart(map: MapId, deck: readonly TowerId[]): void {
  net.restart(map, deck);
  asked.clear();
  setRun(picks.daily);
  picks.start();
  showBanner(`🗺️ ${mapName(map)}`, '', 1800);
  wantSpeed.clear();
  wantPaused.clear();
  $('screen-freeze').classList.add('hidden');
  ui = { selected: null, mode: 'none' };
  armed = null;
  $('screen-pause').classList.add('hidden');
  $('screen-result').classList.add('hidden');
}

/** 게임 단축키를 받지 않는 때: 타이틀 · 결과 · 새 소식이 덮고 있을 때 */
function overlayOpen(): boolean {
  return ['screen-title', 'screen-result', 'screen-news'].some((id) => !$(id).classList.contains('hidden'));
}

window.addEventListener('keydown', (ev) => {
  if (ev.repeat || ev.target instanceof HTMLInputElement || board.isOpen || !$('screen-freeze').classList.contains('hidden')) return;
  if (!playing || overlayOpen() || ev.ctrlKey || ev.metaKey || ev.altKey) return;
  // 한글 자판에서도 같은 자리의 키로 (ev.code)
  const code = ev.code;
  const k = ev.key.length === 1 ? ev.key.toLowerCase() : ev.key;
  const isKey = (letter: string): boolean => k === letter || code === `Key${letter.toUpperCase()}`;
  const pausedScreen = !$('screen-pause').classList.contains('hidden');
  if (ev.key === 'Escape') {
    if (peek) {
      closePeek();
      refreshUi();
    } else if (pausedScreen) setPaused(false); // 멈춘 화면에서는 계속하기 (가려진 선택을 먼저 풀지 않는다)
    else if (ui.mode !== 'none') apply({ t: 'cancel' });
    else if (ui.selected !== null) apply({ t: 'deselect' });
    else setPaused(!pausedShown());
  } else if (isKey('p')) setPaused(!pausedShown());
  else if (isKey('f')) toggleSpeed();
  else if (pausedScreen) return;
  else if (ev.key === ' ') {
    ev.preventDefault();
    tryStartWave();
  } else if (isKey('q')) tryInstall();
  else if (isKey('m')) {
    const s = current();
    if (s && ui.selected !== null) apply(mergeAction(s, ui));
  } else if (isKey('a')) {
    if (ui.selected !== null) tryAudit();
  } else if (isKey('o')) {
    const s = current();
    if (s && ui.selected !== null) apply(octopusAction(s, ui));
  } else if (isKey('v')) {
    const s = current();
    if (s && ui.selected !== null) apply(moveAction(s, ui));
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    if (current()?.status === 'wave') setPaused(true);
    audio.suspend();
  } else checkDay();
  refreshUi(); // 안내가 보인 시간을 멈추고 잇는다
});

// ── 순위표 ──
const board = new Leaderboard([$('app'), $('screen-title'), $('screen-result'), $('screen-pause')], (k) => spr.tower[k]);
// 타이틀에서는 고른 맵, 결과 화면에서는 방금 한 판의 맵 순위표부터
$('btn-board').addEventListener('click', () => board.open(titleAgain ? lastMap : titlePicker.value));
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
  // 처음 온 사람은 게임보다 바뀐 소식을 먼저 보지 않는다 (4.2.0). 다음 버전부터 보이게 지금 버전은 본 것으로 남긴다
  if (coachOn && store('cf-seen-version') === null) store('cf-seen-version', APP_VERSION);
  else if (unseen.length) openNews(unseen);
}

// ── 결과 ──
const resultPicker = new MapPicker($('map-pick2'), $('map-info2'), 3, EMPTY.map);

// ── 새 버전으로 (4.3.0) ──
const RENEW_KEY = 'cf-reloaded';
/** 새로 고친 뒤 되살릴 것: 적던 닉네임과 골라 둔 것 */
const KEEP_KEY = 'cf-keep';
/**
 * 서비스 워커가 저장해 둔 옛 화면으로 들어왔는데 서버는 다른 버전이면, 판을 시작하기 전에 한 번 새로 고친다 (이제 서버가 깨어 있으니 새 화면이 온다).
 * 옛 화면의 값 · 설명으로 새 서버의 판을 하지 않게. 버전이 다시 맞을 때까지 이 탭에서 한 번뿐이라 되풀이되지 않는다
 */
function renew(version: unknown): boolean {
  if (renewing) return true;
  if (typeof version !== 'string' || playing) return false;
  if (version === APP_VERSION) {
    tab(RENEW_KEY, null);
    return false;
  }
  if (tab(RENEW_KEY) === APP_VERSION || tab(RENEW_KEY, APP_VERSION) !== APP_VERSION) return false;
  renewing = true;
  tab(KEEP_KEY, JSON.stringify({ name: nameInput.value, map: picks.map, deck: picks.ready, day: picks.daily?.day ?? null }));
  refreshStart();
  location.reload();
  return true;
}
/** 새로 고치기 전에 적고 고르던 것을 되살린다 */
function restoreKept(): void {
  const raw = tab(KEEP_KEY);
  tab(KEEP_KEY, null);
  if (!raw) return;
  try {
    const v = JSON.parse(raw) as { name?: unknown; map?: unknown; deck?: unknown; day?: unknown };
    if (typeof v.name === 'string') nameInput.value = v.name.slice(0, NAME_MAX_LEN);
    if (v.day === today().day) picks.turnOn(today());
    else if (isMapId(v.map) && isDeck(v.deck)) picks.show(v.map, v.deck, null);
    paintPicks();
  } catch {
    /* 되살리지 못하면 남아 있던 것으로 */
  }
}

// ── 내 최고 (4.3.0. mine.ts) ──
/** 이 닉네임의 맵별 최고 스프린트. 남겨 둔 것을 먼저 보이고, 서버가 답하면 그것으로 */
let mine: Mine = storedMine(store(MINE_KEY), store('cf-name') ?? '');
titlePicker.note = (map) => bestNote(mine.best, map);
function showMine(): void {
  if (mine.name) store(MINE_KEY, packMine(mine));
  titlePicker.setBests(mine.best);
  resultPicker.setBests(mine.best);
}
let mineAbort: AbortController | null = null;
/** 서버가 답해 준 닉네임. 아직이면 판에 들어간 뒤 다시 묻는다 */
let mineOf: string | null = null;
/** 타이틀에서 서버의 답을 기다리는 중: 언제부터, 앞단은 답하는지, 지금 보인 글 */
let asking: { from: number; front: Front | null; said: string } | null = null;
/** 기다리는 글. 다른 글이 있으면 덮지 않는다 */
function paintAsking(): void {
  if (!asking || playing || connecting) return;
  const el = $('status-text');
  if (el.textContent !== asking.said) return;
  asking.said = titleText(performance.now() - asking.from, navigator.onLine !== false, asking.front !== null);
  if (el.textContent !== asking.said) el.textContent = asking.said;
}
/** 오프라인이거나 화면이 멈춰 있던(다른 앱을 보는 동안 등) 시간은 서버가 늦은 것이 아니다: 돌아오면 처음부터 센다. 보이던 글은 비우지 않는다 (비면 깬 것으로 안다) */
function recount(): void {
  net.recount();
  if (asking) Object.assign(asking, { from: performance.now() - (asking.said ? SAY_MS : 0), front: null });
}
function doneAsking(): void {
  if (asking?.said && $('status-text').textContent === asking.said) $('status-text').textContent = '';
  asking = null;
}
/** 서버에 묻는다. 서버가 자고 있으면 이것이 깨운다 (이름이 아직 없으면 깨우기만) */
async function loadMine(name: string, again = 0): Promise<void> {
  mineAbort?.abort();
  doneAsking();
  mineOf = null;
  if (connecting) return; // 판에 들어가려고 묻는 중이다: 자는 서버에 두 가지로 묻지 않는다. 들어간 뒤에 (welcome)
  const { signal } = (mineAbort = new AbortController());
  const known = isCleanName(name);
  const mark = (asking = { from: performance.now(), front: null as Front | null, said: '' });
  window.setTimeout(() => paintAsking(), SAY_MS + 50);
  try {
    const res = await askServer(known ? `/api/mine?name=${encodeURIComponent(name)}` : '/healthz', signal, {
      mark, // 깨어날 때까지 (드물게 10분 넘게 걸린다). 글이 사라지면 깬 것이다
      onWait: (front) => {
        mark.front = front;
        paintAsking();
      },
    });
    if (!res.ok) return;
    const body = (await res.json()) as { loading?: unknown; version?: unknown };
    // 무엇을 하는 중이 아닐 때만 (적기 · 덜 고른 도구 · 순위표나 새 소식 읽기). 아니면 시작을 누른 뒤에 (welcome)
    const busy = connecting || !deckPick.ok || document.activeElement === nameInput || board.isOpen || !$('screen-news').classList.contains('hidden');
    if (!signal.aborted && !busy && renew(body.version)) return;
    if (!known) return void (mineOf = name);
    const got = checkMine(body, name);
    if (!got || signal.aborted || mine.name !== name) return;
    mine = { name, best: mergeBests(mine.best, got.best) };
    if (body.loading !== true) mineOf = name;
    showMine();
    // 서버가 막 깨어나 저장된 기록을 아직 불러오는 중이면 조금 뒤에 다시
    if (body.loading === true && again < 20) window.setTimeout(() => void (signal.aborted || loadMine(name, again + 1)), 3000);
  } catch {
    /* 남겨 둔 것을 그대로 보인다 */
  } finally {
    if (asking === mark) doneAsking();
  }
}
/** 끝난 판을 내 최고와 오늘의 빌드에 */
function noteResult(map: MapId, r: RunResult): void {
  const cleared = Number.isInteger(r.cleared) && r.cleared >= 1 ? r.cleared : 0;
  // 순위 글(prev)과 딱지가 같은 말을 하게: 서버가 아는 이전 최고도 함께
  const hit = noteRun(map, cleared, Number.isInteger(r.prev) && r.prev! >= 1 ? r.prev! : 0);
  $('result-daily').hidden = !hit;
  $('result-daily').textContent = hit ? `📅 오늘의 빌드 ${cleared}${cleared >= DAILY_GOAL ? ' ✔' : ''}` : '';
}
/** 막은 스프린트를 적는다. 오늘의 빌드로 한 판이면 참 */
function noteRun(map: MapId, cleared: number, prev = 0): boolean {
  if (Math.max(cleared, prev) > 0) {
    mine = { name: mine.name, best: mergeBests(mine.best, { [map]: Math.max(cleared, prev) }) };
    showMine();
  }
  const d = run;
  const hit = d !== null && cleared > 0 && view.hasKit && isDailyOf(d, map, view.kit.deck);
  if (hit) store(DAILY_KEY, JSON.stringify({ day: d.day, best: Math.max(cleared, storedDaily(store(DAILY_KEY), d.day)) }));
  paintDaily();
  return hit;
}
/** 다른 이름으로 하게 되면 그 이름의 기록으로. 아직 답을 받지 못했으면 다시 묻는다 */
function useMine(name: string): void {
  if (mine.name === name && mineOf === name) return;
  if (mine.name !== name) {
    mine = storedMine(store(MINE_KEY), name);
    showMine();
  }
  void loadMine(name);
}
showMine();
restoreKept();
paintDaily();
// 서비스 워커가 저장해 둔 화면으로 들어왔으면 서버는 아직 자고 있다: 고르는 동안 깨 두고, 오래 걸리면 알려 준다 (paintAsking)
void loadMine(mine.name);
resultPicker.onChange = () => refreshRetry();
/** 다시 하기 버튼에 다음 판의 맵을 적는다 */
function refreshRetry(): void {
  const small = document.createElement('small');
  small.textContent = MAPS[resultPicker.value].short;
  $('btn-retry').replaceChildren('↻ 다시 하기 ', small);
}
refreshRetry();

/** 결과 화면의 package.json: 다음 판에 쓸 도구들의 작은 그림 */
function refreshResultDeck(): void {
  const deck = picks.ready;
  const box = $('result-deck');
  const key = deck.join(',');
  if (box.dataset.key === key) return;
  box.dataset.key = key;
  box.replaceChildren(
    ...deck.map((k) => {
      const src = spr.tower[k];
      const c = document.createElement('canvas');
      c.width = src.width;
      c.height = src.height;
      c.className = 'deck-now__art';
      c.title = TOWERS[k].name;
      c.getContext('2d')!.drawImage(src, 0, 0);
      return c;
    }),
  );
  box.setAttribute('aria-label', `package.json: ${deck.map((k) => TOWERS[k].name).join(', ')}`);
}
refreshResultDeck();

function showResult(r: RunResult): void {
  if (typeof r !== 'object' || r === null || typeof r.won !== 'boolean') return;
  const code = $('result-code');
  const t = resultTexts(r);
  code.className = t.codeClass;
  code.textContent = t.code;
  $('result-title').textContent = t.title;
  $('result-text').textContent = t.text;
  // 장애 보고서 (4.2.0): 졌을 때만. 모양은 lossLines 가 확인한다
  const lines = r.reason === 'retired' ? [] : lossLines(r.loss, r.map);
  $('result-loss').hidden = lines.length === 0;
  $('result-loss').replaceChildren(
    ...lines.map((text) => {
      const li = document.createElement('li');
      li.textContent = text;
      return li;
    }),
  );
  const best = typeof r.best === 'number' ? r.best : null;
  const rank = typeof r.rank === 'number' ? r.rank : null;
  // 순위는 그 판의 맵 순위표 기준 (서버가 알려 준 맵. 모양이 틀리면 화면이 그리던 맵)
  const map = isMapId(r.map) ? r.map : view.map;
  lastMap = map;
  board.setMine(best !== null || rank !== null ? { map, rank: best ?? rank ?? 1, name: myName, cleared: r.cleared, lives: r.lives, kills: r.kills } : null);
  $('result-rank').textContent = rankText({ map, best, rank, cleared: r.cleared, prev: r.prev });
  noteResult(map, r);
  // 다음 판의 맵: 기본은 방금 한 맵
  resultPicker.set(map);
  refreshRetry();
  refreshResultDeck();
  ui = { selected: null, mode: 'none' };
  $('screen-result').classList.remove('hidden');
}


// ── 서버 메시지 ──
/** 마지막으로 받은 연결 상태 (오래 붙지 못하면 글을 바꾸려고 잠깐씩 다시 쓴다) */
let netShown: { st: 'connecting' | 'offline'; why?: string } | null = null;
/** 연결 상태 글: 연결하는 중이면 기다린 시간과 브라우저의 온라인 여부로 글을 고른다 (netmsg.ts) */
function paintNet(): void {
  if (!netShown) return;
  const { st, why } = netShown;
  const waitText = connectingText(net.waited, navigator.onLine !== false, playing, net.front !== null);
  if (!playing) {
    const text = why ?? (st === 'connecting' ? waitText : '연결이 끊겼어요');
    if ($('status-text').textContent !== text) setTitleStatus(text);
    return;
  }
  const el = $('net-text');
  setText(el, why ?? waitText);
  el.classList.remove('hidden');
}
net.onStatus = (st, why) => {
  const el = $('net-text');
  if (st === 'online') {
    netShown = null;
    connecting = false;
    refreshStart();
    el.classList.add('hidden');
    refreshUi();
    return;
  }
  netShown = { st, why };
  mineAbort?.abort(); // 끊겼으면 판에 다시 들어가려는 것만 묻는다. 내 최고는 들어간 뒤에 다시 (welcome)
  paintNet();
  refreshUi(); // 끊긴 동안은 안내를 멈춘다 (끊김 글이 같은 자리에 뜬다)
  if (!playing) {
    connecting = st === 'connecting';
    refreshStart();
    if (!connecting && mineOf !== mine.name) void loadMine(mine.name); // 들어가지 못했다: 미뤄 둔 것을 묻는다
  }
};
// 잠든 서버를 깨우는 요청은 1분 가까이 답이 없을 수 있다: 그동안에도 글이 시간에 맞게 바뀌게
let ticked = performance.now();
window.setInterval(() => {
  // 뒤에 있는 탭은 1분에 한 번만 돌기도 한다: 그보다 오래 돌지 않았으면 멈춰 있었다
  if (performance.now() - ticked > 90_000) recount();
  ticked = performance.now();
  if (netShown?.st === 'connecting') paintNet();
  paintAsking();
  checkDay();
}, 5000);
// 브라우저가 오프라인 · 온라인을 알려 주면 글을 바로 바꾸고, 다시 온라인이면 기다리지 않고 다시 시도한다
window.addEventListener('offline', () => {
  paintNet();
  paintAsking();
});
window.addEventListener('online', () => {
  recount();
  paintNet();
  paintAsking();
  net.nudge();
});

/**
 * 서버가 알려 준 지금 판의 맵 · package.json 을 고르는 칸에도 (이어 하기로 다른 구성의 판을 이어 가는 때 등. 고치는 중에는 건드리지 않는다).
 * 보이기만 한다: 내가 손으로 고른 것을 덮어쓰지 않는다
 */
function syncPicks(map: MapId, deck: readonly TowerId[]): void {
  net.useDeck(deck);
  // 결과 화면에서는 다음 판에 쓰려고 고친 것을 둔다: 끊겼다 붙으면 서버는 끝난 판 대신 새 판을 옛 덱으로 만든다
  if (titleAgain || !isDeck(deck) || !$('screen-result').classList.contains('hidden')) return;
  if (run && !isDailyOf(run, map, deck)) setRun(null);
  if (picks.map === map && sameDeck(picks.ready, deck) && picks.daily?.day === run?.day) return;
  picks.show(map, deck, run);
  paintPicks();
}

net.onMessage = (m: ServerMsg) => {
  if (renewing) return;
  const now = performance.now();
  switch (m.t) {
    case 'welcome':
      if (renew(m.version)) {
        // 방금 만든 판은 버린다: 새 화면에서 고치고 시작하면 그 이름 · 맵으로 새 판이 되게. 이어 하던 판은 새 화면에서 잇는다
        if (!m.resumed) net.resumeKey = null;
        return;
      }
      if (!m.resumed) {
        view = new View();
        setRun(picks.daily);
        tipClock.show(null, now); // 새 판: 옛 판에서 보이던 안내를 잇지 않는다
      }
      asked.clear(); // 끊긴 동안 누른 것은 보내지지 않았다
      if (isCleanName(m.name)) myName = m.name;
      useMine(myName); // 이어 하는 판의 이름이 타이틀에 적은 것과 다를 수 있다
      if (!playing) {
        playing = true;
        connecting = false;
        $('screen-title').classList.add('hidden');
        $('status-text').textContent = '';
        // 맵 이름은 첫 상태가 오면 알린다 (이어 하는 판은 그 판의 맵, 새 판도 서버가 만든 맵)
        announce = m.resumed ? 'resume' : 'new';
      }
      break;
    case 'state': {
      const snap = checkSnapshot(m);
      if (!snap) return;
      const had = view.events.length;
      view.push(snap, now);
      settleAsked(view.events.slice(had));
      warmSpots(view.map);
      // 이어 하기에 실패해 새 판을 만들게 되면 하던 판의 맵 · package.json 으로 (타이틀에서 고른 값이 아니라)
      if (snap.map) net.useMap(snap.map);
      if (snap.kit && view.hasKit) syncPicks(view.map, view.kit.deck);
      if (announce === 'resume') showBanner(`↩️ 하던 판을 이어 가요\n🗺️ ${mapName(view.map)}`, 'good', 2000);
      else if (announce === 'new') showBanner(`🗺️ ${mapName(view.map)}\n📦 빈칸을 눌러 도구를 깔고, git push 로 웨이브를 시작하세요`, '', 3200);
      announce = '';
      refreshUi();
      break;
    }
    case 'result':
      showResult(m.result);
      break;
    case 'error':
      if (m.code === 'resume_failed') view = new View();
      if (m.code === 'version_mismatch') renew('');
      break;
  }
};

// ── 시뮬레이션 이벤트 → 소리, 알림 ──
function handleEvents(now: number, s: ViewState | null): void {
  const evs = view.events;
  if (!evs.length) return;
  renderer.consume(evs, now, s);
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
      case 'install':
        audio.play('install');
        break;
      case 'merge':
        audio.play('merge');
        break;
      case 'audit':
        // npm audit fix --force (4.0.0): 붙으면 ★ 이 오르고, 아니면 같은 ★ 의 다른 도구
        audio.play(e.ok ? 'audit' : 'audit_fail');
        showBanner(
          e.ok ? `🎲 붙었어요! ${TOWERS[e.kind].name} ★${e.level + 1}` : `🎲 안 붙었어요\n${TOWERS[e.kind].name} ★${e.level + 1} 로 바뀌었어요`,
          e.ok ? 'good' : '',
          1800,
        );
        break;
      case 'octopus':
        // git merge --octopus (4.0.0): 재료 셋이 전설 도구 하나가 됐다
        audio.play('octopus');
        showBanner(`🐙 git merge --octopus\n전설 ${TOWERS[e.kind].icon} ${TOWERS[e.kind].name}`, 'good', 2400);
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
        showBanner(`✔ PR Merged! 보너스 +${e.bonus} SP${e.payout > 0 ? `\n💰 버그 바운티 +${e.payout} SP` : ''}`, 'good', e.payout > 0 ? 2600 : 2200);
        break;
      case 'freeze_done':
        // 깼다: 퇴근(기록 남기고 끝)할지 4막을 이어 갈지 고른다
        audio.play('won');
        showCelebration('freeze');
        break;
      case 'deploy_done':
        // 4막까지 깼다 (4.0.0): 퇴근할지 야근을 이어 갈지 고른다
        audio.play('won');
        showCelebration('deploy');
        break;
      case 'shed':
        audio.play('slam');
        break;
      case 'oom':
        // 고리 맵에서 버그가 한도를 넘었다 (4.0.0). 바로 뒤에 lost 가 와서 소리는 그쪽에서
        showBanner(`💥 OOM Killed\n버그가 ${e.count} 마리로 한도를 넘었어요`, 'bad', 2400);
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

/** 밀치는 도구를 놓을 자리 · 고른 밀치는 도구가 버그를 밀어 넣을 낭떠러지 · 가시 (shove.ts). 같은 자리는 다시 계산하지 않는다 */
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

/** 위험한 칸이 있는 맵이면 밀치는 도구의 좋은 자리를 미리 조금씩 세어 둔다: 처음 옮길 때 화면이 멈칫하지 않게 */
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
  handleEvents(now, s);
  let preview: Preview | null = null;
  let hints: ReadonlyMap<string, ShoveHint> | null = null;
  let spots: ReadonlySet<string> | null = null;
  let paired: ReadonlySet<number> | null = null;
  let partners: ReadonlySet<number> | null = null;
  let buffed: ReadonlySet<number> | null = null;
  let next: Cell | null = null;
  if (s && playing && !isOver(s)) {
    const sel = selectedTower(s);
    paired = pairedIds(s);
    if (sel && ui.mode === 'merge') partners = new Set(mergePartners(s, sel).map((t) => t.id));
    if (sel && ui.mode === 'move') {
      // 옮기기: 마우스가 올라간 칸에 그 도구를 놓아 본 모양 (강제 푸시면 밀어 넣을 낭떠러지 · 가시와 좋은 자리도)
      if (hover) {
        const ok = s.status === 'build' && canBuildAt(s, hover[0], hover[1]);
        preview = { col: hover[0], row: hover[1], ok, kind: sel.kind, level: sel.level };
        if (ok) hints = shoveHints(s.map, sel.kind, sel.level, hover[0], hover[1]);
      }
      spots = goodSpots(s.map, sel.kind);
    } else if (sel) {
      hints = shoveHints(s.map, sel.kind, sel.level, sel.col, sel.row);
      if (TOWERS[sel.kind].attack === 'buff') buffed = buffedBy(s, sel);
    } else if (hover && canBuildAt(s, hover[0], hover[1])) {
      preview = { col: hover[0], row: hover[1], ok: installInfo(s).block === null };
    }
    if (ui.mode === 'none' && installInfo(s).block === null) next = nextSpot(s);
  }
  renderer.draw(s ?? EMPTY, now, { preview, selected: ui.selected, hints, spots, paired, partners, buffed, next });
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// 서버가 자고 있어도 다음에 바로 열리게 (4.3.0. public/sw.js). 개발 서버에서는 켜지 않는다
if (import.meta.env.PROD && 'serviceWorker' in navigator)
  window.addEventListener('load', () => void navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).catch(() => {}));
