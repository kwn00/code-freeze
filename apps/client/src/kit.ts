/**
 * package.json(덱) · npm install · npm update 가운데 화면(DOM)을 쓰지 않는 것 (3.0.0).
 * 값 · 한도 · 강화 배수는 shared 의 DECK_SIZE / ULIMIT / installCost / updateCost / powerOf 에서만 읽는다 (여기에 적어 두지 않는다).
 * 여기의 판단은 버튼을 켜고 끄는 데만 쓴다. 실제로 깔리는지 · 무엇이 나오는지는 늘 서버가 정한다.
 */
import {
  DECK_SIZE,
  auditChance,
  auditCostOf,
  DEFAULT_DECK,
  LEGEND_LIMIT,
  OCTOPUS_MIN_LEVEL,
  RECIPES,
  TOWERS,
  TOWER_IDS,
  ULIMIT,
  UPDATE,
  installCost,
  isDeck,
  isLegend,
  isOver,
  legendCount,
  nextSpot,
  octopusSet,
  recipeOf,
  recipeWith,
  refundOf,
  powerOf,
  updateCost,
  type DeckTowerId,
  type LegendId,
  type State,
  type Tower,
  type TowerId,
} from '@code-freeze/shared';

/** 고른 package.json 을 남겨 두는 localStorage 열쇠 */
export const DECK_KEY = 'cf-deck';

/** TOWER_IDS 순서로 (고르는 칸과 아래 독의 순서가 늘 같게) */
export function sortDeck(deck: readonly TowerId[]): TowerId[] {
  return [...deck].sort((a, b) => TOWER_IDS.indexOf(a) - TOWER_IDS.indexOf(b));
}

/** localStorage 에 남긴 값 → package.json. 없거나 모양이 틀리면(지금은 없는 도구 등) 기본 덱 */
export function storedDeck(raw: string | null | undefined): TowerId[] {
  if (typeof raw === 'string' && raw.length < 500) {
    try {
      const v: unknown = JSON.parse(raw);
      if (isDeck(v)) return sortDeck(v);
    } catch {
      /* 기본 덱 */
    }
  }
  return sortDeck(DEFAULT_DECK);
}

/**
 * 고르는 칸을 눌렀을 때: 들어 있으면 빼고, 없으면 넣는다. 이미 DECK_SIZE 개면 넣지 않고 full 로 알린다.
 * (고르는 동안은 DECK_SIZE 보다 적을 수 있다. 시작은 isDeck 일 때만)
 */
export function toggleDeck(deck: readonly TowerId[], kind: TowerId): { deck: TowerId[]; full: boolean } {
  if (deck.includes(kind)) return { deck: deck.filter((k) => k !== kind), full: false };
  if (deck.length >= DECK_SIZE) return { deck: [...deck], full: true };
  return { deck: sortDeck([...deck, kind]), full: false };
}

/** 시작 버튼 아래 안내: 몇 개를 더 (또는 덜) 골라야 하는지. 다 골랐으면 '' */
export function deckHint(deck: readonly TowerId[]): string {
  const n = deck.length;
  if (n < DECK_SIZE) return `도구를 ${DECK_SIZE - n}개 더 골라 주세요`;
  if (n > DECK_SIZE) return `도구는 ${DECK_SIZE}개만 고를 수 있어요`;
  return '';
}

/** 다 고른 package.json 의 조합법 (4.0.0): 재료 셋을 모으면 무엇이 되는지. 조합법이 없거나 덜 골랐으면 '' */
export function recipeLine(deck: readonly TowerId[]): string {
  if (!isDeck(deck)) return '';
  const legend = recipeOf(deck);
  if (!legend) return '';
  const parts = RECIPES[legend].map((k) => `${TOWERS[k].icon}${TOWERS[k].short}`).join(' · ');
  return `🐙 조합법: ${parts} 를 모두 ★${OCTOPUS_MIN_LEVEL + 1} 이상으로 모아 git merge --octopus → 전설 ${TOWERS[legend].icon} ${TOWERS[legend].name}`;
}

/** 도구 하나가 드는 조합법 (4.0.0): 덱 고르기에서 도구를 가리켰을 때 */
export function recipeNote(kind: TowerId): string {
  const legend = recipeWith(kind);
  if (!legend) return '';
  return `조합법 재료: ${RECIPES[legend].map((k) => TOWERS[k].icon).join('+')} → 전설 ${TOWERS[legend].icon} ${TOWERS[legend].name}`;
}

/** npm install 을 못 하는 까닭 (할 수 있으면 null) */
export type InstallBlock = 'over' | 'ulimit' | 'money' | 'nospot';

export interface InstallInfo {
  /** 다음 한 번의 값 */
  cost: number;
  /** 지금 서 있는 도구 수 (한도는 ULIMIT) */
  count: number;
  block: InstallBlock | null;
}

/** npm install 버튼 (sim.ts canInstall 과 같은 조건에 "빈칸이 없음"을 더해 까닭을 나눈다) */
export function installInfo(s: Pick<State, 'status' | 'towers' | 'money' | 'installs' | 'map'>): InstallInfo {
  const cost = installCost(s.installs);
  const count = s.towers.length;
  let block: InstallBlock | null = null;
  if (isOver(s as State)) block = 'over';
  else if (count >= ULIMIT) block = 'ulimit';
  else if (s.money < cost) block = 'money';
  else if (!nextSpot(s as State)) block = 'nospot';
  return { cost, count, block };
}

/** npm audit fix --force 를 못 하는 까닭 (할 수 있으면 null). 4.0.0 */
export type AuditBlock = 'over' | 'auditmax' | 'money' | 'legend';

export interface AuditInfo {
  /** 이 도구에 한 번 도박하는 값 (도박할 수 없는 ★ 이면 null) */
  cost: number | null;
  /** 붙을 확률 % (도박할 수 없는 ★ 이면 null) */
  chance: number | null;
  block: AuditBlock | null;
  /** 한 번 더 눌러야 거는가 (4.1.0): 높은 ★ 은 값이 크고 안 붙을 때가 더 많다 */
  confirm: boolean;
}

/** 이 단계(★-1)부터 도박을 한 번 더 묻는다 (★4 부터) */
export const AUDIT_CONFIRM_LEVEL = 3;

/** 고른 도구의 npm audit fix --force 버튼 (sim.ts canAudit 과 같은 조건에서 까닭을 나눈다) */
export function auditInfo(s: Pick<State, 'status' | 'money' | 'installs' | 'audits'>, t: Pick<Tower, 'level'> & { kind?: TowerId }): AuditInfo {
  if (t.kind && isLegend(t.kind)) return { cost: null, chance: null, block: 'legend', confirm: false };
  const chance = auditChance(t.level);
  const cost = chance === null ? null : auditCostOf(s, t);
  let block: AuditBlock | null = null;
  if (isOver(s as State)) block = 'over';
  else if (cost === null) block = 'auditmax';
  else if (s.money < cost) block = 'money';
  return { cost, chance, block, confirm: block === null && t.level >= AUDIT_CONFIRM_LEVEL };
}

/** 이 단계(★-1)부터 지우기를 한 번 더 묻는다 (★3 부터: 높은 ★ 을 실수로 지우지 않게) */
export const CONFIRM_LEVEL = 2;

export interface UninstallInfo {
  /** 돌려받는 SP (전설 도구는 0) */
  refund: number;
  /** 한 번 더 눌러야 지워지는가. 전설 도구는 ★ 이 없지만(level 0) 재료 셋으로 만든 것이라 늘 묻는다 (4.0.1) */
  confirm: boolean;
}

/** 고른 도구의 npm uninstall 버튼 */
export function uninstallInfo(t: Pick<Tower, 'kind' | 'level'>): UninstallInfo {
  return { refund: refundOf(t), confirm: isLegend(t.kind) || t.level >= CONFIRM_LEVEL };
}

/** git merge --octopus 를 못 하는 까닭 (할 수 있으면 null). 4.0.0 */
/** lowstar: 재료 셋은 ★4 이상으로 다 서 있는데 고른 것이 같은 종류의 낮은 ★ 이다 (4.1.0) */
export type OctopusBlock = 'over' | 'legendlimit' | 'materials' | 'lowstar';

export interface OctopusInfo {
  /** 이 도구로 만들 수 있는 전설 (고른 도구가 이 판 package.json 의 조합법 재료가 아니면 null: 버튼을 숨긴다) */
  legend: LegendId | null;
  /** 함께 들어갈 재료 둘의 id (셋이 다 모였을 때만) */
  with: [number, number] | null;
  /** ★${OCTOPUS_MIN_LEVEL + 1} 이상으로 아직 없는 재료 (고른 도구 포함) */
  missing: DeckTowerId[];
  block: OctopusBlock | null;
}

/** 고른 도구의 git merge --octopus 버튼 (sim.ts octopusSet · canOctopus 와 같은 조건에서 까닭을 나눈다) */
export function octopusInfo(s: Pick<State, 'status' | 'towers' | 'deck' | 'lives' | 'wave'>, t: Tower): OctopusInfo {
  const legend = recipeOf(s.deck);
  const none: OctopusInfo = { legend: null, with: null, missing: [], block: null };
  if (!legend || !(RECIPES[legend] as readonly TowerId[]).includes(t.kind)) return none;
  const missing = RECIPES[legend].filter((k) => !s.towers.some((x) => x.kind === k && x.level >= OCTOPUS_MIN_LEVEL));
  const set = octopusSet(s, t);
  let block: OctopusBlock | null = null;
  if (isOver(s as State)) block = 'over';
  else if (legendCount(s) >= LEGEND_LIMIT) block = 'legendlimit';
  else if (!set) block = missing.length ? 'materials' : 'lowstar';
  return { legend, with: set ? [set[1].id, set[2].id] : null, missing, block };
}

/** 지금 전설 도구를 만들 수 있는가 (4.1.0): 이 판의 조합법 재료 셋이 모두 ★4 이상으로 서 있다. 만들 수 없으면 null */
export function octopusReady(s: Pick<State, 'status' | 'towers' | 'deck'>): LegendId | null {
  const legend = recipeOf(s.deck);
  if (!legend || isOver(s as State) || legendCount(s) >= LEGEND_LIMIT) return null;
  return s.towers.some((t) => octopusSet(s, t) !== null) ? legend : null;
}

/** 이번 바퀴에 아직 나오지 않은 도구 (주머니가 비었으면 다음 설치 때 다시 채우므로 덱 전체) */
export function nextKinds(s: Pick<State, 'deck' | 'bag'>): Set<TowerId> {
  return new Set(s.bag.length ? s.bag : s.deck);
}

export interface SlotInfo {
  kind: TowerId;
  /** npm update 단계 (0 ~ UPDATE.costs.length) */
  level: number;
  /** 다음 단계 값 (끝이면 null) */
  cost: number | null;
  /** 지금 누를 수 있는가 (끝이 아니고 SP 가 넉넉하고 판이 진행 중) */
  ok: boolean;
  /** 이번 바퀴에 아직 나오지 않았다 (다음 뽑기에 나올 수 있다) */
  inBag: boolean;
  /** 맵에 서 있는 이 도구 수 */
  owned: number;
}

/** 아래 독의 package.json 칸들 (덱 순서) */
export function slotInfos(s: Pick<State, 'deck' | 'ups' | 'bag' | 'money' | 'towers' | 'status'>): SlotInfo[] {
  const next = nextKinds(s);
  const over = isOver(s as State);
  return s.deck.map((kind, i) => {
    const level = s.ups[i] ?? 0;
    const cost = updateCost(level);
    return { kind, level, cost, ok: !over && cost !== null && s.money >= cost, inBag: next.has(kind), owned: s.towers.filter((t) => t.kind === kind).length };
  });
}

/** npm update 의 한 단계 몫 (%, 화면 글용) */
export const UPDATE_PCT = Math.round(UPDATE.bonus * 100);

/** 버그 바운티 하나가 웨이브를 막을 때 주는 SP (sim.ts 와 같은 계산: ★ 의 payout × npm update 배수, 반올림). 바운티가 아니면 0 */
export function payoutOf(s: Pick<State, 'deck' | 'ups'>, t: Pick<Tower, 'kind' | 'level'>): number {
  const p = TOWERS[t.kind].levels[t.level]?.payout;
  return p ? Math.round(p * powerOf(s, t.kind)) : 0;
}

/**
 * 고른 커피 머신이 빠르게 해 주는 도구들 (화면 표시용. sim.ts 의 커피와 같은 조건: 자기 말고, 칸 사이 거리가 사거리 안).
 * 공격하지 않는 도구(커피 · 바운티)는 빨라질 것이 없어서 빼고 보인다.
 * 여러 커피가 겹치면 가장 센 것 하나만 듣는 것은 서버가 정한다 (여기서는 닿는 도구만 보인다)
 */
export function buffedBy(s: Pick<State, 'towers'>, c: Pick<Tower, 'id' | 'kind' | 'level' | 'col' | 'row'>): Set<number> {
  const out = new Set<number>();
  const lv = TOWERS[c.kind].levels[c.level];
  if (!lv?.haste) return out;
  for (const t of s.towers) {
    const a = TOWERS[t.kind].attack;
    if (t.id === c.id || a === 'buff' || a === 'bank') continue;
    if ((t.col - c.col) ** 2 + (t.row - c.row) ** 2 <= lv.range * lv.range) out.add(t.id);
  }
  return out;
}
