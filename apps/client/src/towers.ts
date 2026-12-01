/**
 * 타워 고르기 · 타워 패널에 쓰는 것 가운데 화면(DOM)을 쓰지 않는 것: 단축키, 능력치 글.
 * 타워의 수 · 이름 · 수치는 shared 의 TOWER_IDS / TOWERS / SHOVE_RULES 에서만 읽는다 (여기에 적어 두지 않는다).
 */
import { SHOVE_RULES, TOWERS, type TowerId } from '@code-freeze/shared';

/** i 번째(0 부터) 타워의 숫자 키: 1~9, 열 번째는 0. 그 뒤는 키가 없다 (null) */
export function keyOf(i: number): string | null {
  if (!Number.isInteger(i) || i < 0 || i > 9) return null;
  return i === 9 ? '0' : String(i + 1);
}

/** 누른 키 → 타워 순번 (0 부터). 숫자 키가 아니면 null */
export function indexOfKey(key: string): number | null {
  if (!/^[0-9]$/.test(key)) return null;
  return key === '0' ? 9 : Number(key) - 1;
}

/** 타이틀의 키 안내: 타워가 n 개일 때 '1~8', '1~9·0' */
export function keyHint(n: number): string {
  if (n <= 1) return '1';
  if (n <= 9) return `1~${n}`;
  return '1~9·0';
}

/** 칸 수를 짧게 (1 → '1', 1.25 → '1.3') */
const tiles = (v: number): string => String(Math.round(v * 10) / 10);

/**
 * 타워 패널의 능력치 (이 단계). 좁은 화면에서는 한 줄이 잘리므로 그 타워만의 것을 앞쪽에 둔다:
 * 피해 다음에 뒤로 밀기(칸) · 가시 피해 배수, 그 뒤에 사거리 · 간격 · 그 밖
 */
export function towerStats(kind: TowerId, level: number): string[] {
  const def = TOWERS[kind];
  const lv = def.levels[Math.max(0, Math.min(def.levels.length - 1, level))]!;
  const parts = [`피해 ${lv.damage}`];
  if (lv.knock) parts.push(`뒤로 ${tiles(lv.knock)}칸`);
  if (def.attack === 'shove') parts.push(`가시 ×${SHOVE_RULES.spike}`);
  parts.push(`사거리 ${lv.range}`, `간격 ${lv.cooldown}초`);
  if (lv.splash) parts.push(`폭발 ${lv.splash}`);
  if (lv.slow) parts.push(`둔화 ${Math.round((1 - lv.slow) * 100)}%`);
  if (lv.burn) parts.push(`화상 ${lv.burn}/초`);
  if (lv.pierce) parts.push('갑옷 무시');
  return parts;
}
