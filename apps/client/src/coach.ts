/**
 * 첫 판 안내 (3.2.0). 처음 온 사람에게 첫 판에서만 깔기 · 합치기 · ★ · git push 를 한 줄씩 짧게 보여 준다.
 * 화면에만 쓰는 안내다: 서버에 아무것도 보내지 않고, 규칙 · 수치는 shared 의 값을 읽기만 한다.
 * DOM 을 쓰지 않는 판단만 여기에 둔다 (main.ts 가 그린다).
 */
import { MAX_STAR, type State } from '@code-freeze/shared';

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
