/**
 * 결과 화면의 글자 가운데 화면(DOM)을 쓰지 않고 정할 수 있는 것. 순위는 그 판의 맵 순위표 기준이다 (2.1.0).
 */
import { DEPLOY_WAVE, START_LIVES, WIN_WAVE, overtimeDay, type RunResult } from '@code-freeze/shared';
import { mapName } from './maps';

/** 순위 줄: 어느 맵의 순위표인지 함께 적는다. 서버에서 온 값은 숫자인 것만 쓴다 */
export function rankText(r: Pick<RunResult, 'map' | 'rank' | 'best' | 'cleared'>): string {
  const map = mapName(r.map);
  const best = typeof r.best === 'number' ? r.best : null;
  const rank = typeof r.rank === 'number' ? r.rank : null;
  if (best !== null) return `🏆 내 최고 기록! ${map} 순위표 ${best}등이에요.`;
  if (rank !== null) return `${map} 모든 판 순위 ${rank}등 · 내 최고 기록은 그대로예요.`;
  if (!(r.cleared >= 1)) return '스프린트를 하나 이상 막으면 순위표에 올라요.';
  return '';
}

/** 위 막대의 스프린트 글: 30 까지 "n/30", 4막은 "n/40", 그 뒤는 "야근 k" (4.0.0) */
export function waveLabel(w: number): string {
  if (w > DEPLOY_WAVE) return `야근 ${w - DEPLOY_WAVE}`;
  return `${w}/${w > WIN_WAVE ? DEPLOY_WAVE : WIN_WAVE}`;
}

export interface Celebration {
  code: string;
  title: string;
  text: string;
  /** [버튼 글, 작은 글] */
  retire: [string, string];
  next: [string, string];
}

/** 축하 화면의 글: 30 스프린트 프리즈 성공, 40 스프린트 새해 배포 성공 (4.0.0) */
export function celebrationOf(kind: 'freeze' | 'deploy'): Celebration {
  if (kind === 'deploy') {
    return {
      code: `$ git tag new-year-deploy\n✔ Deployed to prod\n✔ ${DEPLOY_WAVE} sprints merged`,
      title: '🚀 새해 배포 성공!',
      text: `4막까지 ${DEPLOY_WAVE} 스프린트를 모두 막았어요. 여기서 퇴근해 기록을 남길 수도 있고, 야근을 이어 가며 더 높은 기록에 도전할 수도 있어요.`,
      retire: ['🏠 퇴근하기 ', '새해 배포 성공으로 기록'],
      next: ['🌙 야근 계속 ', '어디까지 버티나'],
    };
  }
  return {
    code: `$ git tag freeze-done\n✔ All checks passed\n✔ ${WIN_WAVE} sprints merged`,
    title: '🎉 코드 프리즈 성공!',
    text: `${WIN_WAVE} 스프린트를 모두 막았어요. 여기서 퇴근해 기록을 남길 수도 있고, 4막 새해 첫 배포로 이어 가며 더 높은 기록에 도전할 수도 있어요.`,
    retire: ['🏠 퇴근하기 ', '프리즈 성공으로 기록'],
    next: ['🚀 4막 계속 ', `${DEPLOY_WAVE} 스프린트까지`],
  };
}

/** 결과 화면의 글 (4.0.0: 4막과 야근을 나눠 적는다) */
export function resultTexts(r: Pick<RunResult, 'won' | 'reason' | 'cleared' | 'lives' | 'kills'>): { codeClass: string; code: string; title: string; text: string } {
  const deployed = r.cleared >= DEPLOY_WAVE;
  const overtime = overtimeDay(r.cleared);
  const done = deployed ? '새해 배포 성공' : '프리즈 성공';
  if (r.reason === 'retired') {
    const extra = overtime ? ` (야근 ${overtime}일)` : r.won && !deployed && r.cleared > WIN_WAVE ? ` (4막 ${r.cleared - WIN_WAVE}일)` : '';
    return {
      codeClass: `result-code ${r.won ? 'is-good' : ''}`,
      code: `$ git commit -m "퇴근"\n✔ ${r.cleared} sprints merged${extra}\n✔ prod uptime ${Math.round((r.lives / START_LIVES) * 100)}%`,
      title: r.won ? `${deployed ? '🚀' : '🎉'} ${done}, 퇴근!` : '🏠 퇴근했어요',
      text: `스프린트 ${r.cleared}개를 막고 버그 ${r.kills}마리를 잡았어요.`,
    };
  }
  const oom = r.reason === 'oom';
  const down = oom ? '버그가 너무 많이 쌓여 OOM 으로 꺼졌어요' : 'prod 가 내려갔어요';
  let text = `스프린트 ${r.cleared}개를 막고 버그 ${r.kills}마리를 잡았지만 ${down}.`;
  if (overtime) text = `새해 배포까지 지키고 야근 ${overtime}일을 더 버텼어요. 버그 ${r.kills}마리를 잡았어요.`;
  else if (deployed) text = `새해 배포까지 지켰어요. 버그 ${r.kills}마리를 잡았어요.`;
  else if (r.won) text = `프리즈를 지키고 4막 ${r.cleared - WIN_WAVE}일을 더 버텼어요. 버그 ${r.kills}마리를 잡았어요.`;
  return {
    codeClass: 'result-code is-bad',
    code: oom ? `Out of memory: Killed process "bugs"\nwhile(true) never ended. (sprint ${r.cleared + 1})` : `HTTP/1.1 502 Bad Gateway\nprod is down. (sprint ${r.cleared + 1})`,
    title: r.won ? `${deployed ? '🚀' : '🎉'} ${done} · ${overtime ? '야근' : deployed ? '배포 뒤' : '4막'}에 ${oom ? 'OOM' : '장애'}` : oom ? '💥 OOM Killed' : '💥 장애 발생',
    text,
  };
}
