/**
 * 자리 미리보기 (2.2.0): 밀치는 도구(git push --force)를 이 칸에 두면 버그를 어느 낭떠러지 · 가시로 밀어 넣는지.
 * 3.0.0 부터는 무엇이 깔릴지 모르므로, 강제 푸시를 고르거나 옮길 때(git mv) 보여 준다.
 * 규칙을 여기에 다시 적지 않는다: shared 의 시뮬레이션(step)을 빈 판에서 한 틱 돌려 본다.
 * 길 위에 0.25칸마다 버그를 세우고 그 타워 하나만 밀치게 한 뒤, 남은 사건(fall · slam)에서 밀쳐 들어간 칸을 읽는다.
 * 화면에 보여 주는 힌트일 뿐이고, 실제 판정은 늘 서버가 한다. 화면(DOM)을 쓰지 않는다.
 */
import {
  COLS,
  ENEMIES,
  ENEMY_IDS,
  ENTER_DIST,
  ROWS,
  TOWERS,
  canBuildAt,
  mapGeo,
  newGame,
  startWave,
  step,
  type Enemy,
  type EnemyId,
  type MapId,
  type TowerId,
} from '@code-freeze/shared';

export type ShoveHint = 'pit' | 'spike';

/** 떨어질 수 있는(무겁지 않은) 보통 버그 */
const LIGHT: EnemyId | undefined = ENEMY_IDS.find((id) => !ENEMIES[id].boss && !ENEMIES[id].heavy && !ENEMIES[id].phase);

let template: Enemy | null = null;
/** 시뮬레이션이 만든 버그 하나 (필드를 여기서 지어내지 않으려고 실제로 나오게 해서 본뜬다) */
function enemyTemplate(): Enemy | null {
  if (template) return template;
  const s = newGame();
  startWave(s);
  for (let i = 0; i < 30 * 60 && !s.enemies.length; i++) step(s);
  template = s.enemies[0] ? { ...s.enemies[0] } : null;
  return template;
}

/** "col,row" → 그 칸이 낭떠러지인지 가시인지. 밀치는 타워가 아니거나 위험한 칸이 없는 맵이면 비어 있다 */
export function shoveTargets(map: MapId, kind: TowerId, level: number, col: number, row: number): Map<string, ShoveHint> {
  const out = new Map<string, ShoveHint>();
  const geo = mapGeo(map);
  if (TOWERS[kind].attack !== 'shove' || (!geo.pits.size && !geo.spikes.size) || !LIGHT) return out;
  const tmpl = enemyTemplate();
  if (!tmpl) return out;
  const s = newGame(map);
  if (!canBuildAt(s, col, row)) return out;
  // 뽑기(무작위)를 거치지 않고 그 도구 · ★ 하나만 세운다 (빈 판이라 다른 도구가 없다)
  const lv = Math.max(0, Math.min(TOWERS[kind].levels.length - 1, level));
  s.towers.push({ id: s.nextId++, kind, col, row, level: lv, cd: 0, aim: 0 });
  s.status = 'wave';
  s.queue = [{ at: 1e9, kind: LIGHT }]; // 웨이브가 끝나지 않게
  for (let d = ENTER_DIST; d <= geo.length; d += 0.25) s.enemies.push({ ...tmpl, id: s.nextId++, kind: LIGHT, hp: 1e9, maxHp: 1e9, dist: d });
  s.events.length = 0;
  step(s);
  for (const e of s.events) {
    if (e.t !== 'fall' && e.t !== 'slam') continue;
    const key = `${Math.floor(e.x) + e.dx},${Math.floor(e.y) + e.dy}`;
    if (geo.pits.has(key)) out.set(key, 'pit');
    else if (geo.spikes.has(key)) out.set(key, 'spike');
  }
  return out;
}

/** 이 맵에서 밀치는 타워가 낭떠러지 · 가시를 쓸 수 있는 지을 자리 ("col,row"). 빈 판 기준 (타워가 선 칸은 화면에서 뺀다) */
export function shoveSpots(map: MapId, kind: TowerId): Set<string> {
  const job = shoveSpotRows(map, kind);
  for (;;) {
    const r = job.next();
    if (r.done) return r.value;
  }
}

/**
 * shoveSpots 를 한 줄(row)씩 나눠서: 맵 전체는 처음 한 번 수십 ms(느린 폰은 100ms 넘게) 걸리므로,
 * 화면은 쉬는 틈에 조금씩 돌려 둔다 (main.ts). 줄마다 멈추고, 끝나면 자리를 돌려준다
 */
export function* shoveSpotRows(map: MapId, kind: TowerId): Generator<void, Set<string>, void> {
  const out = new Set<string>();
  if (TOWERS[kind].attack !== 'shove') return out;
  const geo = mapGeo(map);
  if (!geo.pits.size && !geo.spikes.size) return out;
  const s = newGame(map);
  for (let row = 0; row < ROWS; row++) {
    for (let col = 0; col < COLS; col++) if (canBuildAt(s, col, row) && shoveTargets(map, kind, 0, col, row).size) out.add(`${col},${row}`);
    if (row < ROWS - 1) yield;
  }
  return out;
}
