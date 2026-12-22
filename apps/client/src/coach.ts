/**
 * 첫 판 안내 (3.2.0). 처음 온 사람에게 첫 판에서만 깔기 · 합치기 · ★ · git push 를 한 줄씩 짧게 보여 준다.
 * 화면에만 쓰는 안내다: 서버에 아무것도 보내지 않고, 규칙 · 수치는 shared 의 값을 읽기만 한다.
 * DOM 을 쓰지 않는 판단만 여기에 둔다 (main.ts 가 그린다).
 */
import { LEGEND_LIMIT, MAX_STAR, OCTOPUS_MIN_LEVEL, RECIPES, TOWERS, canAudit, legendCount, recipeOf, type State, type TowerId } from '@code-freeze/shared';

export type CoachStep = 'install' | 'merge' | 'star' | 'push';
export const COACH_STEPS: readonly CoachStep[] = ['install', 'merge', 'star', 'push'];

/** 이 브라우저에 남기는 열쇠: 'todo' = 안내할 차례, 'done' = 끝 (없으면 아래 coachWanted 로 정한다) */
export const COACH_KEY = 'cf-coach';

/** ★ 안내는 할 일이 없으니 이만큼 보여 준 뒤 끝낸다 */
export const STAR_MS = 6000;

/** 안내 글 (쉬운 말, 터미널 말투. 한 줄에 하나) */
export const COACH_TEXT: Record<CoachStep, string> = {
  install: '📦 빈칸을 누르면 npm install: 내 package.json 도구 중 하나가 무작위로 깔려요',
  merge: '✨ 같은 도구 · 같은 ★ 둘은 합칠 수 있어요. 반짝이는 도구를 누르고 ⤵ git merge',
  star: `★ 이 오를수록 세져요 (★${MAX_STAR} 까지). 합치면 도구 종류는 새로 뽑혀요`,
  push: '준비되면 ▶ git push 로 스프린트를 시작해요. 버그가 prod 에 닿으면 🖥️ 가 줄어요',
};

/**
 * 안내를 할지: 이 브라우저에 남긴 값이 있으면 그것을 따르고, 없으면 처음 온 사람(예전에 이름을 적거나 새 소식을 본 적이 없음)에게만.
 * 화면을 처음 읽을 때(새 소식이 뜨기 전에) 한 번 부른다
 */
export function coachWanted(saved: string | null, seenVersion: string | null, savedName: string | null): boolean {
  if (saved === 'done') return false;
  if (saved === 'todo') return true;
  return seenVersion === null && savedName === null;
}

type CoachState = Pick<State, 'status' | 'wave' | 'towers'>;

/** 판이 끝났는지 (shared 의 isOver 와 같은 뜻. 상태 전체가 없어도 되게 status 만 본다) */
const ended = (s: CoachState): boolean => s.status === 'won' || s.status === 'lost' || s.status === 'retired';

/** 지금 상태로 이미 끝난 안내 (한 번 끝나면 다시 보이지 않는다) */
export function finishedSteps(s: CoachState): CoachStep[] {
  const out: CoachStep[] = [];
  if (s.towers.length > 0 || s.wave > 0) out.push('install');
  if (s.towers.some((t) => t.level >= 1)) out.push('merge');
  if (s.wave > 0) out.push('push');
  return out;
}

/**
 * 지금 보여 줄 안내 (없으면 null). pairs: 합칠 수 있는 짝이 있는지 (shared 의 mergePartners 로 화면이 센 것).
 * 판이 끝났으면 보이지 않는다
 */
export function coachStep(s: CoachState, pairs: boolean, done: ReadonlySet<CoachStep>): CoachStep | null {
  if (ended(s)) return null;
  const merged = s.towers.some((t) => t.level >= 1);
  if (!done.has('install') && s.towers.length === 0 && s.wave === 0) return 'install';
  if (!done.has('merge') && pairs && !merged) return 'merge';
  if (!done.has('star') && merged) return 'star';
  if (!done.has('push') && s.status === 'build' && s.wave === 0 && s.towers.length >= 2) return 'push';
  return null;
}

// ── 도박 · 전설 도구 안내 (4.1.0) ──
// 첫 판 안내(위)는 처음 몇 스프린트에 끝나서 도박과 조합법까지 말하지 못한다. 이 둘은 쓸모가 생기는 순간에 한 번씩 보여 준다.
// 처음 온 사람만이 아니라, 아직 써 보지 않은 모든 사람에게: 4.0.0 전부터 하던 사람도 처음 보는 것이다.

export type Tip = 'audit' | 'octopus';
export const TIPS: readonly Tip[] = ['audit', 'octopus'];

/** 이 브라우저에 남기는 열쇠: 끝난 안내들을 쉼표로 */
export const TIPS_KEY = 'cf-tips';

/** 안내 하나를 모두 합쳐 이만큼 보여 준다 (웨이브를 시작해 가려지면 멈췄다가 다음에 이어서) */
export const TIP_MS = 12_000;

/** 안내 하나가 끝나면 이만큼 쉬고 다음 것을 꺼낸다: 같은 자리에 바로 뜨면 ✕ 를 두 번 톡톡 친 사람이 다음 안내까지 꺼 버린다 */
export const TIP_REST_MS = 1000;
/** 안내가 사라진 뒤 이만큼은 ✕ 가 있던 자리의 누름을 맵으로 넘기지 않는다: 늦은 누름에 밑의 빈칸에 도구가 깔리지 않게 */
export const COACH_GHOST_MS = 400;

/**
 * 도박 안내를 꺼낼 도구 수: 짝 없는 도구가 쌓이기 시작하는 때.
 * 봇(합치기 · 깔기만, 시드 10)으로 재면 이 조건은 5~7 스프린트에, 전설 안내의 조건(★4 재료)은 4~15 스프린트(중앙값 9)에 처음 맞는다
 */
export const TIP_TOWERS = 6;

/** localStorage 에 남긴 값 → 끝난 안내 (모르는 이름은 버린다) */
export function storedTips(raw: string | null | undefined): Set<Tip> {
  const names = (raw ?? '').slice(0, 200).split(',');
  return new Set(TIPS.filter((t) => names.includes(t)));
}

type TipState = Pick<State, 'status' | 'towers' | 'money' | 'installs' | 'audits' | 'deck'>;

const isMaterial = (deck: readonly TowerId[], kind: TowerId): boolean => {
  const legend = recipeOf(deck);
  return legend !== null && (RECIPES[legend] as readonly TowerId[]).includes(kind);
};

/** 이미 해 본 것은 안내하지 않는다 */
export function finishedTips(s: Pick<State, 'audits' | 'towers'>): Tip[] {
  const out: Tip[] = [];
  if (s.audits > 0) out.push('audit');
  if (legendCount(s) > 0) out.push('octopus');
  return out;
}

/**
 * 지금 보여 줄 안내 (없으면 null). 웨이브 사이에만: 웨이브 중에는 맵 위쪽을 가린다.
 * pairs: 합칠 수 있는 짝이 있는지 (있으면 합치기가 먼저다). shown: 지금 보이는 안내 (읽는 동안 조건이 바뀌어도 웨이브 전까지는 그대로 둔다)
 */
export function tipFor(s: TipState, pairs: boolean, done: ReadonlySet<Tip>, shown: Tip | null): Tip | null {
  if (s.status !== 'build') return null;
  if (shown && !done.has(shown)) return shown;
  // 전설 재료: 가장 가까운 목표가 보일 때 (★4 재료가 처음 생겼을 때)
  if (!done.has('octopus') && legendCount(s) < LEGEND_LIMIT && s.towers.some((t) => t.level >= OCTOPUS_MIN_LEVEL && isMaterial(s.deck, t.kind))) return 'octopus';
  // 도박: 짝이 없고, ★2 이상인 도구 하나에 걸 SP 가 있을 때
  if (!done.has('audit') && !pairs && s.towers.length >= TIP_TOWERS && s.towers.some((t) => t.level >= 1 && canAudit(s as State, t))) return 'audit';
  return null;
}

/** 안내 글 (쉬운 말, 한 줄에 하나). 전설은 이 판의 package.json 에 든 조합법으로. '--octopus' 는 좁은 화면에서 '--' 뒤로 갈라져서 쓰지 않는다 */
export function tipText(tip: Tip, deck: readonly TowerId[]): string {
  if (tip === 'audit') return '🎲 짝 없는 도구에 SP 를 걸고 npm audit: 붙으면 ★+1, 아니면 같은 ★ 의 다른 도구';
  const legend = recipeOf(deck);
  if (!legend) return '';
  const icons = RECIPES[legend].map((k) => TOWERS[k].icon).join(' ');
  return `🐙 조합법: ${icons} 를 모두 ★${OCTOPUS_MIN_LEVEL + 1} 로 모아 합치면 전설 ${TOWERS[legend].icon} ${TOWERS[legend].name}`;
}

/** 안내마다 실제로 보인 시간을 잰다 (가려진 동안은 세지 않는다) */
export class TipClock {
  shown: Tip | null = null;
  private since = 0;
  private readonly spent = new Map<Tip, number>();

  /** 지금까지 보인 시간 (ms) */
  seen(tip: Tip, now: number): number {
    return (this.spent.get(tip) ?? 0) + (this.shown === tip ? now - this.since : 0);
  }
  /** 이제부터 보이는 것을 바꾼다. 새로 보이기 시작했으면 true */
  show(tip: Tip | null, now: number): boolean {
    if (tip === this.shown) return false;
    if (this.shown) this.spent.set(this.shown, this.seen(this.shown, now));
    this.shown = tip;
    this.since = now;
    return tip !== null;
  }
}
