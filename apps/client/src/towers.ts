/**
 * 도구 패널 · 독에 쓰는 것 가운데 화면(DOM)을 쓰지 않는 것: ★ 글, 능력치 글.
 * 도구의 수 · 이름 · 수치는 shared 의 TOWER_IDS / TOWERS / SHOVE_RULES / KNOCK_RULES 에서만 읽는다 (여기에 적어 두지 않는다).
 */
import { COLS, MAX_STAR, ROWS, SHOVE_RULES, TOWERS, type TowerId } from '@code-freeze/shared';

/** 칸 수를 짧게 (1 → '1', 1.25 → '1.3') */
const tiles = (v: number): string => String(Math.round(v * 10) / 10);
/** 피해처럼 커지는 수를 짧게: 100 넘으면 정수, 아니면 소수 한 자리 */
const amount = (v: number): string => (v >= 100 ? String(Math.round(v)) : String(Math.round(v * 10) / 10));

/** 사거리 글. 맵 어디에 있든 닿는 도구(CI/CD 파이프라인)는 숫자 대신 (4.0.1) */
const rangeText = (v: number): string => (v >= Math.hypot(COLS, ROWS) ? '사거리 맵 전체' : `사거리 ${v}`);

/** ★ 글 (level: ★-1) */
export function starText(level: number): string {
  return `★${Math.max(1, Math.min(MAX_STAR, Math.floor(level) + 1))}`;
}

/**
 * 도구 패널의 능력치 (이 ★). power: npm update 배수 (shared powerOf. 피해 · 화상 · 커피 · 바운티에 곱한다).
 * 좁은 화면에서는 한 줄이 잘리므로 그 도구만의 것을 앞쪽에 둔다:
 * 공격하는 도구는 피해 다음에 뒤로 밀기(칸) · 가시 피해 배수, 그 뒤에 사거리 · 간격 · 그 밖.
 * 커피 머신은 빨라지는 몫과 닿는 거리, 버그 바운티는 웨이브마다 받는 SP 만.
 * short (4.0.1): 자리가 모자랄 때의 짧은 글. 사거리는 고른 도구 둘레의 원으로 보이므로 빼고, 화상의 '/초' 도 뺀다
 */
export function towerStats(kind: TowerId, level: number, power = 1, short = false): string[] {
  const def = TOWERS[kind];
  const lv = def.levels[Math.max(0, Math.min(def.levels.length - 1, level))]!;
  const p = Number.isFinite(power) && power > 0 ? power : 1;
  const range = short ? [] : [rangeText(lv.range)];
  if (def.attack === 'buff') return [`빠르게 +${Math.round((lv.haste ?? 0) * p * 100)}%`, ...range, short ? '겹치지 않음' : '여러 대는 겹치지 않음'];
  if (def.attack === 'bank') return [`웨이브마다 +${Math.round((lv.payout ?? 0) * p)} SP`];
  const parts = [`피해 ${amount(lv.damage * p)}`];
  if (lv.knock) parts.push(`뒤로 ${tiles(lv.knock)}칸`);
  if (def.attack === 'shove') parts.push(`가시 ×${SHOVE_RULES.spike}`);
  parts.push(...range, `간격 ${lv.cooldown}초`);
  if (lv.splash) parts.push(`폭발 ${lv.splash}`);
  if (lv.slow) parts.push(`둔화 ${Math.round((1 - lv.slow) * 100)}%`);
  if (lv.burn) parts.push(`화상 ${amount(lv.burn * p)}${short ? '' : '/초'}`);
  if (lv.stun) parts.push(`얼림 ${lv.stun}초`);
  if (lv.chain) parts.push(`튕김 ${lv.chain}번`);
  if (lv.pierce) parts.push('갑옷 무시');
  return parts;
}
