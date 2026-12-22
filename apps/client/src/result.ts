/**
 * 결과 화면의 글자 가운데 화면(DOM)을 쓰지 않고 정할 수 있는 것. 순위는 그 판의 맵 순위표 기준이다 (2.1.0).
 */
import { DEPLOY_WAVE, ENEMIES, MAPS, START_LIVES, WIN_WAVE, enemyKindAt, isMapId, overtimeDay, type LossReport, type RunResult } from '@code-freeze/shared';
import { mapName } from './maps';
import { bugTitle } from './nextwave';

/** 이 판이 다음 이정표(프리즈 성공 30, 새해 배포 40)에 가까웠으면. 옛 최고가 아니라 이 판에서 센다: 앞의 글도 이 판에서 센 수다 */
const NEAR = 5;
function nearGoal(cleared: number): string {
  const [goal, name] = cleared < WIN_WAVE ? [WIN_WAVE, '프리즈 성공'] : [DEPLOY_WAVE, '새해 배포'];
  const left = goal - cleared;
  return left > 0 && left <= NEAR ? ` ${name}까지 ${left} 스프린트!` : '';
}

/**
 * 순위 줄: 어느 맵의 순위표인지 함께 적는다. 서버에서 온 값은 숫자인 것만 쓴다.
 * prev(이 판 전까지의 내 최고. 4.2.0)가 있으면 얼마나 늘었는지 · 얼마나 남았는지도
 */
export function rankText(r: Pick<RunResult, 'map' | 'rank' | 'best' | 'cleared' | 'prev'>): string {
  const map = mapName(r.map);
  const best = typeof r.best === 'number' ? r.best : null;
  const rank = typeof r.rank === 'number' ? r.rank : null;
  const prev = Number.isInteger(r.prev) && r.prev! >= 1 ? r.prev! : null;
  if (best !== null) {
    const step = prev !== null && prev < r.cleared ? ` ${prev} → ${r.cleared} 스프린트,` : '';
    return `🏆 내 최고 기록!${step} ${map} 순위표 ${best}등이에요.${nearGoal(r.cleared)}`;
  }
  let mine = '';
  if (prev !== null && prev > r.cleared) mine = `내 최고 ${prev} 까지 ${prev - r.cleared} 스프린트 남았어요.${nearGoal(r.cleared)}`;
  else if (prev === r.cleared) mine = `내 최고와 같은 ${prev} 스프린트예요.${nearGoal(r.cleared)}`;
  // 최고를 넘었는데 순위표(50등) 밖이면 best 가 없다
  else if (prev !== null) mine = `🏆 내 최고 기록! ${prev} → ${r.cleared} 스프린트예요.${nearGoal(r.cleared)}`;
  if (rank !== null) return `${map} 모든 판 순위 ${rank}등 · ${mine || '내 최고 기록은 그대로예요.'}`;
  if (!(r.cleared >= 1)) return '스프린트를 하나 이상 막으면 순위표에 올라요.';
  return mine;
}

const int = (v: unknown, min: number, max: number): v is number => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;

/** 서버가 보낸 장애 보고서의 모양 · 범위를 확인한다. 틀린 줄은 빼고, 통째로 틀리면 null (4.2.0) */
export function checkLoss(v: unknown): LossReport | null {
  if (typeof v !== 'object' || v === null) return null;
  const r = v as Record<string, unknown>;
  if (!int(r.from, 0, 1e6) || !Array.isArray(r.leaks)) return null;
  const row = <T extends number[]>(x: unknown, max: readonly number[]): x is T =>
    Array.isArray(x) && x.length === max.length && enemyKindAt(x[0] as number) !== undefined && x.every((n, i) => int(n, i ? 1 : 0, max[i]!));
  return {
    from: r.from,
    leaks: r.leaks.filter((x): x is [number, number, number, number] => row(x, [999, 1e6, 1e6, 100])).slice(0, 2),
    ...(row<[number, number]>(r.before, [999, 1e6]) ? { before: r.before } : {}),
    ...(row<[number, number, number]>(r.boss, [999, 100, 2000]) ? { boss: r.boss } : {}),
    ...(Array.isArray(r.crowd) ? { crowd: r.crowd.filter((x): x is [number, number] => row(x, [999, 2000])).slice(0, 2) } : {}),
  };
}

/**
 * 장애 보고서의 줄들 (4.2.0): 무엇이 얼마나 뚫었는지, 보스가 얼마나 남았는지, 이미 깎인 채로 시작했는지.
 * 마지막 스프린트만 말하면 까닭을 잘못 짚는다: 봇으로 돌리면 진 판의 절반 넘게가 앞에서 깎인 채로 마지막을 시작한다
 */
export function lossLines(v: unknown, map: unknown): string[] {
  const r = checkLoss(v);
  if (!r) return [];
  const loop = isMapId(map) && MAPS[map].loop !== undefined;
  const out: string[] = [];
  if (r.crowd?.length) out.push(`🐛 맵에 ${r.crowd.map(([k, n]) => `${bugTitle(enemyKindAt(k)!)} ${n}마리`).join(' · ')} 쌓였어요`);
  for (const [k, amount, count, hp] of r.leaks) {
    const kind = enemyKindAt(k)!;
    // 고리 맵: 돈 바퀴의 합 (여럿이 돌았을 수도 있다). 바퀴를 돈 보스는 맵에 남아 더 맞으므로, 남은 체력은 아래 '남은' 줄이 졌을 때의 값으로 말한다
    const left = loop ? ` · ${count}바퀴` : ENEMIES[kind].boss ? ` · 체력 ${hp}% 남기고 닿음` : '';
    out.push(`⛔ ${bugTitle(kind, loop ? 1 : count)} −${amount}${left}`);
  }
  if (r.boss) out.push(`⛔ 남은 ${bugTitle(enemyKindAt(r.boss[0])!, r.boss[2])} · 체력 ${r.boss[1]}%`);
  // OOM 은 가용성과 상관없이 끝난 것이라 적지 않는다
  if (r.from < START_LIVES && !r.crowd?.length) out.push(`🖥️ 시작할 때 이미 가용성 ${r.from}${r.before ? ` · 앞에서 ${bugTitle(enemyKindAt(r.before[0])!)} −${r.before[1]}` : ''}`);
  return out;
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
