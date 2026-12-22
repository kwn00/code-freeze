/**
 * 다음 스프린트 미리 보기 (4.2.0): 웨이브 사이에 무엇이 오는지. DOM 을 쓰지 않는다 (main.ts 가 그린다).
 * 웨이브와 버그의 수치는 shared 의 waveAt / ENEMIES / enemyHpAt 에서만 읽는다: 판이 쓰는 것과 같은 값이라 서버에 묻지 않아도 맞다.
 * 숨길 정보가 아니다. 같은 번호의 스프린트는 언제나 같다.
 */
import { ENEMIES, MAPS, START_LIVES, enemyHpAt, normalHpScaleAt, waveAt, type EnemyDef, type EnemyId, type MapId } from '@code-freeze/shared';

/** 스프린트 2 를 막은 뒤부터 안내 줄에 띄운다: 처음에는 까는 법 · 합치는 법이 먼저다 */
export const NEXT_FROM = 2;

export interface NextBug {
  kind: EnemyId;
  count: number;
  /** 한 마리의 체력 */
  hp: number;
}

/** n 스프린트에 나오는 버그: 보스 먼저, 그다음 체력을 많이 차지하는 것부터. 같은 종류는 한 줄로 */
export function bugsAt(n: number): NextBug[] {
  const scale = normalHpScaleAt(n);
  const by = new Map<EnemyId, NextBug>();
  for (const g of waveAt(n).groups) {
    const b = by.get(g.kind) ?? { kind: g.kind, count: 0, hp: enemyHpAt(g.kind, n, scale) };
    b.count += g.count;
    by.set(g.kind, b);
  }
  const boss = (b: NextBug): number => Number(!!ENEMIES[b.kind].boss);
  return [...by.values()].sort((a, b) => boss(b) - boss(a) || b.count * b.hp - a.count * a.hp);
}

export const hasBoss = (n: number): boolean => waveAt(n).groups.some((g) => ENEMIES[g.kind].boss);

const times = (n: number): string => (n > 1 ? ` ×${n}` : '');
/** 👑 는 보스 */
export const bugTitle = (kind: EnemyId, count = 1): string => `${ENEMIES[kind].boss ? '👑 ' : ''}${ENEMIES[kind].name}${times(count)}`;

/** 안내 줄: 보스가 있으면 보스와 갑옷, 없으면 많이 오는 둘. short 는 좁은 폰에서 */
export function nextLine(n: number): { full: string; short: string } {
  const bugs = bugsAt(n);
  const bosses = bugs.filter((b) => ENEMIES[b.kind].boss);
  const head = '▸ 다음 스프린트: ';
  if (bosses.length) {
    const names = bosses.map((b) => bugTitle(b.kind, b.count)).join(' · ');
    return { full: `${head}${names} · 갑옷 ${Math.max(...bosses.map((b) => ENEMIES[b.kind].armor))}`, short: `${head}${names}` };
  }
  const names = bugs.slice(0, 2).map((b) => bugTitle(b.kind, b.count));
  return { full: head + names.join(' · '), short: head + names[0]! };
}

/** 이 버그의 성질 (쉬운 말). 수치는 데이터에서 */
export function bugTraits(d: EnemyDef): string[] {
  const out: string[] = [];
  if (d.splits) out.push(`쓰러지면 ${ENEMIES[d.splits.kind].name} ${d.splits.count}마리로 갈라져요`);
  if (d.sheds) out.push(`체력이 줄 때마다 ${ENEMIES[d.sheds.kind].name} 하나씩 떼어 내요 (모두 ${d.sheds.at.length}번)`);
  if (d.regen) out.push('체력을 계속 회복해요');
  if (d.spawns) out.push(`${d.spawns.every}초마다 ${ENEMIES[d.spawns.kind].name} 하나씩 낳아요`);
  if (d.phase) out.push('가끔 사라져서 겨냥이 안 돼요');
  if (d.enrage) out.push(`체력이 반 아래면 ${d.enrage}배 빨라져요`);
  if (d.revive) out.push('쓰러져도 한 번 다시 일어나요');
  if (d.heavy && !d.boss) out.push('무거워서 덜 밀려요');
  if (!out.length && d.speed >= 1.5) out.push('빨라요');
  return out;
}

/** 놓치면 어떻게 되는지. 고리 맵에는 prod 가 없고, 한 바퀴 돌 때마다 깎인다 */
export function leakText(d: EnemyDef, map: MapId): string {
  const loop = MAPS[map].loop !== undefined;
  if (d.leak >= START_LIVES) return loop ? '한 바퀴면 끝' : '닿으면 바로 끝';
  return `${loop ? '한 바퀴마다' : '닿으면'} −${d.leak}`;
}

export interface NextRow {
  kind: EnemyId;
  title: string;
  stats: string;
  trait: string;
}

/** 카드의 줄들 */
export function nextRows(n: number, map: MapId): NextRow[] {
  return bugsAt(n).map((b) => {
    const d = ENEMIES[b.kind];
    return {
      kind: b.kind,
      title: bugTitle(b.kind, b.count),
      stats: [`체력 ${b.hp.toLocaleString('ko-KR')}`, ...(d.armor ? [`갑옷 ${d.armor}`] : []), leakText(d, map)].join(' · '),
      trait: bugTraits(d).join(' · '),
    };
  });
}

/** 카드 맨 아래: 갑옷이 있는 버그가 나올 때 (sim.ts damage · 화상) */
export const ARMOR_NOTE = '🛡️ 갑옷만큼 한 방의 피해가 줄어요 (적어도 1). 갑옷 무시와 화상은 그대로 들어가요';
export const hasArmor = (n: number): boolean => bugsAt(n).some((b) => ENEMIES[b.kind].armor > 0);
