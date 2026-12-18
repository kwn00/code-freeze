/**
 * 스프라이트 그림: 글자 격자 (글자 하나 = 픽셀 하나, 색은 PAL). '.' 은 투명하다.
 * Friday Deploy 와 같은 방식, 같은 팔레트(Catppuccin Mocha + 외곽선 #11111b)를 쓴다.
 * 화면(DOM)을 쓰지 않아서 단위 테스트에서 모양을 검사할 수 있다. 캔버스로 굽는 것은 sprites.ts 가 한다.
 */
import { isLegend, type EnemyId, type TowerId } from '@code-freeze/shared';

export const PAL: Record<string, string> = {
  k: '#11111b', // 외곽선
  w: '#eff1f5',
  s: '#f5c9a6', // 피부
  h: '#5c4033', // 머리
  b: '#89b4fa',
  B: '#5a7fd6',
  r: '#f38ba8',
  R: '#c9516f',
  g: '#a6e3a1',
  G: '#3b7a4a',
  y: '#f9e2af',
  Y: '#d9a441',
  o: '#fab387',
  O: '#d9773f',
  p: '#cba6f7',
  P: '#8f6fd1',
  c: '#94e2d5',
  l: '#bac2de',
  n: '#7f849c',
  m: '#585b70',
  d: '#45475a',
  t: '#d8c7a0', // 오래된 PC 베이지
  T: '#b3a07a',
  e: '#e64553', // 진한 빨강
  E: '#8f1d33',
  u: '#74c7ec', // 서버 불빛
  x: '#1c1220',
};

function recolor(rows: readonly string[], map: Record<string, string>): string[] {
  return rows.map((row) => Array.from(row, (ch) => map[ch] ?? ch).join(''));
}

// ── 버그 (Friday Deploy 의 그림을 그대로 쓴다: 같은 세계의 같은 버그) ──

const BUG = ['.k......k.', '..k.kk.k..', '..kRrrRk..', '.krkrrkrk.', 'kkrrkkrrkk', '.krkrrkrk.', 'k.kRrrRk.k', '...kkkk...'];

const OFF_BY_ONE = [
  '..kkkkkkkk..',
  '.kooooooook.',
  'kooooooowwok',
  'koowwooowkok',
  'koowkooooook',
  'kooooooooook',
  'kookoooookok',
  'kokkkookkook',
  'kookoooookok',
  'kOoooooookOk',
  '.kOOOOOOOOk.',
  '..kkkkkkkk..',
];

const NULL_PTR = [
  '..kkkkkk..',
  '.kwwwwwwk.',
  'kwwwwwwwwk',
  'kwkkwwkkwk',
  'kwkkwwkkwk',
  'kwwwwwwwwk',
  'kwwwkkwwwk',
  'klwwwwwwlk',
  'klwlwwlwlk',
  'kl.klk.klk',
  '.k..k...k.',
];

const MERGE_CONFLICT = [
  '...kkkkkkkk...',
  '..krrrrggggk..',
  '.krrrrrgggggk.',
  'krrwwrrggwwggk',
  'krrwkrrggkwggk',
  'krrrrrrggggggk',
  'krrkrrkkggkggk',
  'kRrrkkrggkkgGk',
  'kRRrrrrggggGGk',
  '.kRRrrrgggGGk.',
  '..kRRRRGGGGk..',
  '...kkkkkkkk...',
];

const MEM_LEAK = [
  '.....kk.....',
  '....kbbk....',
  '...kbbbbk...',
  '..kbwbbbbk..',
  '.kbwbbbbbbk.',
  'kbbbbbbbbbbk',
  'kbbkbbbbkbbk',
  'kbbkbbbbkbbk',
  'kBbbbkkbbbBk',
  '.kBBbbbbBBk.',
  '..kkkkkkkk..',
];

/** 기술 부채: 테이프로 감은 낡은 베이지 PC 상자 */
const TECH_DEBT = [
  '.kkkkkkkkkkkk.',
  'ktttttttttttTk',
  'ktkkkkkkkkkkTk',
  'ktkxxxxxxxxkTk',
  'ktkxeexxeexkTk',
  'ktkxxxxxxxxkTk',
  'ktkxxkkkkxxkTk',
  'ktkkkkkkkkkkTk',
  'kyyyyyyyyyyyyk',
  'ktttTttttTttTk',
  'ktmttttttttmTk',
  'kTTTTTTTTTTTTk',
  '.kkkkkkkkkkkk.',
];

/** 왕버그: 버그를 두 배로 키우고 왕관을 씌운다 */
function bossBug(): string[] {
  const big = BUG.flatMap((row) => {
    const r = Array.from(row, (c) => c + c).join('');
    return [r, r];
  });
  const crown = ['......kkkkkkkk......', '.....kykykykyk......', '.....kyyyyyyyyk.....', '.....kkkkkkkkkk.....'].map((r) => r.padEnd(20, '.').slice(0, 20));
  return [...crown, ...big];
}

/** God Class: 모든 걸 다 아는 거대한 클래스 파일 */
const GOD_CLASS = [
  '..kkkkkkkkkkkkkkkkkk..',
  '.kppppppppppppppppppk.',
  'kpPPPPPPPPPPPPPPPPPPpk',
  'kpPkkkPkkPkkkkPkkkPPpk',
  'kpPPPPPPPPPPPPPPPPPPpk',
  'kpkwwwwwwwwwwwwwwwwkpk',
  'kpkwkkkkwwkkkkkwwwwkpk',
  'kpkwwwwwwwwwwwwwwwwkpk',
  'kpkwwkkkkkkwwkkkkwwkpk',
  'kpkwwwwwwwwwwwwwwwwkpk',
  'kpkweewwwwwwwwwweewkpk',
  'kpkweewwwwwwwwwweewkpk',
  'kpkwwwwwwwwwwwwwwwwkpk',
  'kpkwwwkkkkkkkkkwwwwkpk',
  'kpkwwwwkeeeeeekwwwwkpk',
  'kpkwwwwwkkkkkkwwwwwkpk',
  'kpkwwwwwwwwwwwwwwwwkpk',
  'kpkwkkkwwkkkkwwkkkwkpk',
  'kpkwwwwwwwwwwwwwwwwkpk',
  'kpPPPPPPPPPPPPPPPPPPpk',
  '.kPPPPPPPPPPPPPPPPPPk.',
  '..kkkkkkkkkkkkkkkkkk..',
];


// ── 0.2.0 에 더한 그림 ──

const TYPO = [
  '.kkkkkk.',
  'kyyyyyyk',
  'kykyykyk',
  'kyyyyyyk',
  'kYyyyyYk',
  '.kkkkkk.',
  '.e.e.e.e',
  'e.e.e.e.',
];

const FLAKY_TEST = [
  '..kkkkkk..',
  '..kllllk..',
  '...klwk...',
  '...klwk...',
  '..klllwk..',
  '.kllklllk.',
  '.kgggkeek.',
  'kggkggeeek',
  'kgggkeeeek',
  'kGGGGEEEEk',
  '.kkkkkkkk.',
];

const RACE_CONDITION = [
  '........k.k.',
  '.........k..',
  '.....kkkkkk.',
  'yyy.koooOkwk',
  '...kooooOkkk',
  'yY.koOoOoOk.',
  '...kOOOOOOk.',
  'yyy.kkkkkk..',
  '....k.k.k...',
  '...k.k.k....',
];

const LEGACY_CODE = [
  '.kkkkkkkkkkkkkkkkkkkk.',
  'kllltltttttttttttttTTk',
  'kllklkkkkkkkkkkkkktTTk',
  'kltlGggGgggGgGGGGktTTk',
  'ktlkGGGGGGGGGGGGGktTTk',
  'kltkGkkGGGGGkkGGGktTTk',
  'kttkGGkgkGkgkGGGGktTTk',
  'kttkGGGkGGGkGGGGGktTTk',
  'kttkGGGGkkkkkGGGGktTTk',
  'kttkGgGggGgggGGGGktTTk',
  'kttkGGGGGGGGGGGGGktTTk',
  'kttkkkkkkkkkkkkkkktTTk',
  'kTTTTTTTTTTTTTTryTTTTk',
  'kTTTTTTTTTTTTTTTTTTTTk',
  '.kkkkkkkkkkkkkkkkkkkk.',
  '......kttttttttk......',
  '...kkkkTTTTTTTTkkkk...',
  '..kttttttttttttttttk..',
  '..kTTTTTTTTTTTTTTTTk..',
  '...kkkkkkkkkkkkkkkk...',
];

const SPAGHETTI = [
  '................k.k.k.',
  '...............klklklk',
  '...............klklklk',
  '...............klllllk',
  '.........kkk....klnlk.',
  '......kkkrrekkkk.klk..',
  '....kkerrrrrreyykknk..',
  '...kOeeeerreeeyyyklk..',
  '..kOyyyeeeeeyyOyyOyk..',
  '.kOYYkkyOOYYkkyOOYYk..',
  '.kyyyYkkkykkkyyYyyyYk.',
  'kOyyyykwkykwkYYOyyyyk.',
  'kyOyEykkkOkkkOyyOyyyk.',
  'kyyeeEYyyyOOOYyyyOOOk.',
  'kyyEeEykkkkkyyYeeEYyk.',
  '.kyYEyykYkYkyyyeeEyyk.',
  '.kYyOyyyyYyOyyyEEEOk..',
  '..kyyOyyOyyyOyyOyyk...',
  '...kkyOOyyyyyOOyyk....',
  '.....kkyyyyyyyykk.....',
  '.......kkkkkkkk.......',
];

const MONOLITH = [
  '...kkkkkkkkkkkkkkkk...',
  '..knnnnnnnnnnnnnnnnk..',
  '..kndddddddddddddmmk..',
  '..kndddddddddddddmmk..',
  '..kndeeeddddeeeddmmk..',
  '..kndEEeddddeEEddmmk..',
  '..kndddddddddddddmmk..',
  '..kndddddddddddddmmk..',
  '..kndgduduududdddmmk..',
  '..kndmmmmmmmmmmmdmmk..',
  '..kndddddddddddddmmk..',
  '..kndudgduududdddmmk..',
  '..kndmmmmmmmmmmmdmmk..',
  '..kndddddddddddddmmk..',
  '..kndgduduududdddmmk..',
  '..kndmmmmmmmmmmmdmmk..',
  '..kndddddddddddddmmk..',
  '..kndudgduududdddmmk..',
  '..kndmmmmmmmmmmmdmmk..',
  '.kkndddddddddddddmmkk.',
  'knnnnnnnnnnnnnnnnnnnnk',
  'kmmmmmmmmmmmmmmmmmmmmk',
  'kmmmmmmmmmmmmmmmmmmmmk',
  '.kkkkkkkkkkkkkkkkkkkk.',
];

const TOWER_REGEX = [
  '..............',
  '.kkkkkkkkkkkk.',
  'kppppppppppppk',
  'kpkkkkkkkkkkPk',
  'kpkkkkkkkkkkPk',
  'kpkkpkpkkpkkPk',
  'kpkpkkkpkkpkPk',
  'kpkpkpkpkpkkPk',
  'kpkkkkkkkkkkPk',
  'kpkwkkkkkkkkPk',
  'kPPPPPPPPPPPPk',
  '.kkkkkPPkkkkk.',
  'kmmmmmmmmmmmmk',
  '.kkkkkkkkkkkk.',
];

const TOWER_FREEZE = [
  '..............',
  '..kkkkkkkkkk..',
  '.kwwwwwwwwwlk.',
  '.kwcccccccclk.',
  '.kwcwccckcclk.',
  '.kwccwckcccck.',
  '.kwccckwcccck.',
  '.kwcckcwccclk.',
  '.kwckcccwcclk.',
  '.kwccccccccck.',
  '.kllcclccllck.',
  '..kkkkkkkkkk..',
  'kmmmmmmmmmmmmk',
  '.kkkkkkkkkkkk.',
];

const TOWER_LB = [
  '..k.......k...',
  '..kk.....kk...',
  '...k.....k....',
  '...k.....k....',
  '...k.....k....',
  '..kkkkkkkkkk..',
  '.kbbbbbbbbbbk.',
  '.kbkkkkkkkkBk.',
  '.kbkukgkukBBk.',
  '.kbkkkkkkkkBk.',
  '.kBBBBBBBBBBk.',
  '..kkkkkkkkkk..',
  'kmmmmmmmmmmmmk',
  '.kkkkkkkkkkkk.',
];

// ── 4.0.0 (4막) 에 더한 그림 ──

const ZOMBIE = [
  '..kkkkkk..',
  '.kggggggk.',
  'kggGggggGk',
  'kgkgkgwwgk',
  'kggkggkwgk',
  'kgkgkggggk',
  'kggggggggk',
  'kgeeeeeegk',
  'kGgwgwgwGk',
  '.kGggggGk.',
  'kGk.kk.kGk',
  'kk......kk',
];
const N_PLUS_ONE = [
  '..kkkkkkkk..',
  '.kuuuuuuuuk.',
  'kbuuuuuuuubk',
  'kBbbbbbbbbBk',
  'kbkkbkbkkbbk',
  'kbkbkbkbkbbk',
  'kBbbbbbbbbBk',
  'kbwwbbbbwwbk',
  'kbkwbbbbkwbk',
  'kBbbbbbbbbBk',
  'kbbbbeebbbbk',
  'kBbbbbbbbbBk',
  '.kBBBBBBBBk.',
  '..kkkkkkkk..',
];
const DIST_MONOLITH = [
  '..kkkkkkkk..kkkkkkkk..',
  '..knnnnnnk..knnnnnnk..',
  '..kndddmmk..kndddmmk..',
  '..kndeedmk..kndeedmk..',
  '..kndEEdmk..kndEEdmk..',
  '..kndddmmk..kndddmmk..',
  '..kndudumk..kndudumk..',
  '..kkkkkkkkcckkkkkkkk..',
  '.....kcccccccccck.....',
  '..kkkkkkkkcckkkkkkkk..',
  '..knnnnnnk..knnnnnnk..',
  '..kndddmmk..kndddmmk..',
  '..kndgdumk..kndudgmk..',
  '..kndmmmmk..kndmmmmk..',
  '..kndddmmk..kndddmmk..',
  '..kndudumk..kndgdumk..',
  '..kndmmmmk..kndmmmmk..',
  '..kndddmmk..kndddmmk..',
  '..kndgdumk..kndudumk..',
  '.kkndddmmkkkkndddmmkk.',
  'knnnnnnnnnnnnnnnnnnnnk',
  'kmmmmmmcmmmmmmcmmmmmmk',
  'kmmmmmmmmmmmmmmmmmmmmk',
  '.kkkkkkkkkkkkkkkkkkkk.',
];
const SERVICE = [
  '.kkkkkkkkkk.',
  'kllllllllllk',
  'klkkkkkkkklk',
  'klkugkkeeklk',
  'kllllllllllk',
  'klkkkkkkkklk',
  'klkuukkeeklk',
  'kllllllllllk',
  'knnnnnnnnnnk',
  '.kkkkkkkkkk.',
];

export const ENEMY_ART: Record<EnemyId, string[]> = {
  bug: BUG,
  off_by_one: OFF_BY_ONE,
  null_ptr: NULL_PTR,
  merge_conflict: MERGE_CONFLICT,
  mem_leak: MEM_LEAK,
  tech_debt: TECH_DEBT,
  boss_bug: recolor(bossBug(), { r: 'e', R: 'E' }),
  god_class: GOD_CLASS,
  typo: TYPO,
  flaky_test: FLAKY_TEST,
  race_condition: RACE_CONDITION,
  legacy_code: LEGACY_CODE,
  spaghetti: SPAGHETTI,
  monolith: MONOLITH,
  zombie: ZOMBIE,
  n_plus_one: N_PLUS_ONE,
  dist_monolith: DIST_MONOLITH,
  service: SERVICE,
};

// ── 타워: 14×14 책상 위 물건. 아래 두 줄은 받침(책상) ──

const DESK = ['kmmmmmmmmmmmmk', '.kkkkkkkkkkkk.'];

const TOWER_LOG = [
  '..............',
  '.kkkkkkkkkkkk.',
  'kddddddddddddk',
  'kdkkkkkkkkkkdk',
  'kdkgkgggkkkkdk',
  'kdkkkkkkkkkkdk',
  'kdkgggkyykkkdk',
  'kdkkkkkkkkkkdk',
  'kdkgkwkkkkkkdk',
  'kddddddddddddk',
  '.kkkkkddkkkkk.',
  '....kmmmmk....',
  ...DESK,
];

const TOWER_DUCK = [
  '..............',
  '......kkkk....',
  '.....kyyyyk...',
  '.....kykyyk...',
  '.....kyyyyokk.',
  '......kyyyOOok',
  '..kk..kyykkkk.',
  '.kyyk.kyyyk...',
  '.kyyyykyyyyk..',
  '.kyyyyyyyyyk..',
  '.kYyyyyyyyYk..',
  '..kYYYYYYYk...',
  ...DESK,
];

const TOWER_TEST = [
  '.....kkkk.....',
  '.....kllk.....',
  '.....kllk.....',
  '.....kllk.....',
  '....kllllk....',
  '...kllllllk...',
  '..klllllllk...',
  '..kggggggggk..',
  '.kggwggggggk..',
  '.kgggggwgggGk.',
  '.kgwgggggggGk.',
  '..kGGGGGGGGk..',
  ...DESK,
];

const TOWER_AI = [
  '......kk......',
  '......kc......',
  '..kkkkkkkkkk..',
  '.kllllllllllk.',
  '.klkkkkkkkklk.',
  '.klkcckkccklk.',
  '.klkcckkccklk.',
  '.klkkkkkkkklk.',
  '.klkkwwwwkklk.',
  '.kllllllllllk.',
  '..knnnnnnnnk..',
  '..kn.kn.knnk..',
  ...DESK,
];

const TOWER_FIREWALL = [
  '......kk......',
  '.....kok......',
  '....kook..k...',
  '...kooyokkok..',
  '..kkoyyookok..',
  '.kRRkRRRkRRRk.',
  '.kRRRkRRRkRRk.',
  '.kkkkkkkkkkkk.',
  '.kRkRRRkRRRkk.',
  '.kRRkRRRkRRRk.',
  '.kkkkkkkkkkkk.',
  '.kRRRkRRRkRRk.',
  ...DESK,
];

/** git revert (2.2.0): 되돌리기 화살표 (↶) */
const TOWER_REVERT = [
  '..............',
  '...k..........',
  '..kyk.........',
  '.kyykkkkkkk...',
  'kyywwwwwwwykk.',
  'kyyyyyyyyyyyyk',
  '.kyykkkkkkYyyk',
  '..kyk.....kYyk',
  '...k......kYyk',
  '....kkkkkkYyyk',
  '...kyyyyyyyyk.',
  '...kYYYYYYYk..',
  ...DESK,
];

/** git push --force (2.2.0): 휙 내지르는 권투 장갑 */
const TOWER_FORCE = [
  '..............',
  '......kkkkk...',
  '....kkeeeeekk.',
  '...keerreeeeek',
  '...kerreeeeeek',
  'oo.keeeeeeekek',
  '...keeeeeeekek',
  'ooo.kkkEeeeeek',
  '...kwwkEEeeeek',
  'oo.kwwkkEEEEk.',
  '...kwwk.kkkk..',
  '...kkkk.......',
  ...DESK,
];

/** 커피 머신 (3.0.0): 김이 나는 에스프레소 머신과 잔 */
const TOWER_COFFEE = [
  '....l..l......',
  '.kkkkkkkkkkkk.',
  'kmmmmmmmmmmmmk',
  'kmkkkkkkkkkkmk',
  'kmkukkkkkgkkmk',
  'kmkkkkkkkkkkmk',
  'kmmmmkddkmmmmk',
  'kmkxxxkkxxxkmk',
  'kmkxkwwwwkxkmk',
  'kmkxkhhhhkkkmk',
  'kmkxkwwwwkxkmk',
  'kmmkkkkkkkkmmk',
  ...DESK,
];

/** 버그 바운티 (3.0.0): 버그 그림이 붙은 현상금 종이와 금화 */
const TOWER_BOUNTY = [
  '.kkkkkkkkkk...',
  '.kttttttttTk..',
  '.ktkk.kk.tTk..',
  '.ktkRrrRktTk..',
  '.kkrkrrkrkTk..',
  '.ktkRrrRktTk..',
  '.kttkkkktTTk..',
  '.ktTTttTTtTkk.',
  '.ktttttttkyyk.',
  '.kTTTTTTkyYyyk',
  '..kkkkkkkyYyyk',
  '........kkyyk.',
  ...DESK,
];

/** 전설 도구 (4.0.0)의 책상: 주황 (★ 색에 없는 색이라 ★ 도구와 헷갈리지 않는다). tierArt 는 이 책상을 다시 칠하지 않는다 */
export const LEGEND_DESK_CHAR = 'o';
const LEGEND_DESK = [DESK[0]!.replace(/m/g, LEGEND_DESK_CHAR), DESK[1]!];

/** CI/CD 파이프라인 (4.0.0 전설): 하얀 로켓, 아래로 불꽃 */
const TOWER_CICD = [
  '......kk......',
  '.....kwwk.....',
  '....kwwwwk....',
  '....kwbbwk....',
  '....kwbbwk....',
  '....kwwwwk....',
  '...kkwwwwkk...',
  '..krkwllwkrk..',
  '..krkllllkrk..',
  '..kkkkkkkkkk..',
  '....koyyok....',
  '.....kook.....',
  ...LEGEND_DESK,
];

/** 쿠버네티스 (4.0.0 전설): 파란 조타륜 */
const TOWER_K8S = [
  '......kk......',
  '..kk.kbbk.kk..',
  '..kbkbbbbkbk..',
  '...kbbwwbbk...',
  '.kkbbwbbwbbkk.',
  'kbbbwbkkbwbbbk',
  'kbbbwbkkbwbbbk',
  '.kkbbwbbwbbkk.',
  '...kbbwwbbk...',
  '..kbkbbbbkbk..',
  '..kk.kbbk.kk..',
  '......kk......',
  ...LEGEND_DESK,
];

/** 옵저버빌리티 (4.0.0 전설): 막대그래프가 선 대시보드 모니터 */
const TOWER_OBSERV = [
  '..............',
  'kkkkkkkkkkkkkk',
  'kddddddddddddk',
  'kddddddddddpdk',
  'kdddddddgddpdk',
  'kdddcdddgddpdk',
  'kdddcdddgdypdk',
  'kdbdcdrdgdypdk',
  'kdbdcdrdgdypdk',
  'kddddddddddddk',
  '.kkkkkddkkkkk.',
  '....kmmmmk....',
  ...LEGEND_DESK,
];

/** 제로 트러스트 (4.0.0 전설): 자물쇠가 달린 보라 방패 */
const TOWER_ZEROTRUST = [
  '.kkkkkkkkkkkk.',
  'kppppppppppppk',
  'kpPPPPPPPPPPpk',
  'kpPPPkkkkPPPpk',
  'kpPPkPPPPkPPpk',
  'kpPPkPPPPkPPpk',
  'kpPkyyyyyykPpk',
  '.kpkyykkyykpk.',
  '.kpkyyykyykpk.',
  '..kpkYYYYkpk..',
  '...kpkkkkpk...',
  '....kkkkkk....',
  ...LEGEND_DESK,
];

export const TOWER_ART: Record<TowerId, string[]> = {
  log: TOWER_LOG,
  duck: TOWER_DUCK,
  test: TOWER_TEST,
  ai: TOWER_AI,
  firewall: TOWER_FIREWALL,
  regex: TOWER_REGEX,
  freeze: TOWER_FREEZE,
  lb: TOWER_LB,
  revert: TOWER_REVERT,
  force: TOWER_FORCE,
  coffee: TOWER_COFFEE,
  bounty: TOWER_BOUNTY,
  cicd: TOWER_CICD,
  k8s: TOWER_K8S,
  observ: TOWER_OBSERV,
  zerotrust: TOWER_ZEROTRUST,
};

// ── ★ (3.0.0): 등급마다 색 하나 (모두 PAL). 타워 받침(책상)과 ★ 표시가 이 색이 된다 ──

/** ★1 회색 · ★2 초록 · ★3 파랑 · ★4 보라 · ★5 노랑 · ★6 빨강 (PAL 의 글자) */
export const TIER_CHARS: readonly string[] = ['n', 'g', 'b', 'p', 'y', 'r'];

/** 등급 색 (level: ★-1). 범위를 넘으면 가까운 끝 */
export function tierColor(level: number): string {
  const i = Math.max(0, Math.min(TIER_CHARS.length - 1, Math.floor(level) || 0));
  return PAL[TIER_CHARS[i]!]!;
}

/** 도구 하나의 색: ★ 도구는 등급 색, 전설 도구(4.0.0)는 책상과 같은 주황 */
export function towerColor(kind: TowerId, level: number): string {
  return isLegend(kind) ? PAL[LEGEND_DESK_CHAR]! : tierColor(level);
}

/** 타워 그림의 받침(아래 두 줄, DESK)을 등급 색으로 칠한다. 받침이 없는 그림은 그대로 */
export function tierArt(rows: readonly string[], level: number): string[] {
  const ch = TIER_CHARS[Math.max(0, Math.min(TIER_CHARS.length - 1, level))]!;
  const n = rows.length;
  if (n < 2 || rows[n - 2] !== DESK[0] || rows[n - 1] !== DESK[1]) return [...rows];
  return [...rows.slice(0, n - 2), DESK[0]!.replace(/m/g, ch), DESK[1]!];
}

/** 3×5 숫자 (★ 표시용). '#' 은 칠할 자리 */
const DIGITS: Record<number, readonly string[]> = {
  1: ['.#.', '##.', '.#.', '.#.', '###'],
  2: ['###', '..#', '###', '#..', '###'],
  3: ['###', '..#', '###', '..#', '###'],
  4: ['#.#', '#.#', '###', '..#', '..#'],
  5: ['###', '#..', '###', '..#', '###'],
  6: ['###', '#..', '###', '#.#', '###'],
  7: ['###', '..#', '.#.', '.#.', '.#.'],
  8: ['###', '#.#', '###', '#.#', '###'],
  9: ['###', '#.#', '###', '..#', '###'],
};
/** 작은 별 (5×5, 숫자와 같은 높이). 3×3 은 + 로 보여서 npm update 의 +N 과 헷갈린다 */
const STAR_PIP = ['..#..', '..#..', '#####', '.###.', '.#.#.'];

/** 칠한 자리 둘레(8방향)에 외곽선 'k' 를 두른다 (그림이 사방으로 한 칸씩 커진다) */
export function outlined(rows: readonly string[]): string[] {
  const h = rows.length + 2;
  const w = Math.max(...rows.map((r) => r.length)) + 2;
  const at = (x: number, y: number): string => rows[y - 1]?.[x - 1] ?? '.';
  const out: string[] = [];
  for (let y = 0; y < h; y++) {
    let line = '';
    for (let x = 0; x < w; x++) {
      const c = at(x, y);
      if (c !== '.') line += c;
      else {
        let near = false;
        for (let dy = -1; dy <= 1 && !near; dy++) for (let dx = -1; dx <= 1; dx++) if (at(x + dx, y + dy) !== '.') near = true;
        line += near ? 'k' : '.';
      }
    }
    out.push(line);
  }
  return out;
}

/** ★ 표시: 작은 별 + 숫자 (★-1 = level), 등급 색에 외곽선. 타워 칸 오른쪽 아래에 그린다 */
export function starBadge(level: number): string[] {
  const n = Math.max(1, Math.min(9, level + 1));
  const ch = TIER_CHARS[Math.max(0, Math.min(TIER_CHARS.length - 1, level))]!;
  const digit = DIGITS[n]!;
  const rows = STAR_PIP.map((s, i) => `${s}.${digit[i]}`.replace(/#/g, ch));
  return outlined(rows);
}

/** 전설 도구 (4.0.0)의 표시: ★ 대신 작은 왕관 (책상과 같은 주황, 외곽선). 타워 칸 오른쪽 아래에 그린다 */
export function legendBadge(): string[] {
  const crown = ['#..#..#', '##.#.##', '#######', '#######', '.#####.'];
  return outlined(crown.map((r) => r.replace(/#/g, LEGEND_DESK_CHAR)));
}

/** npm install 효과: 위에서 떨어지는 택배 상자 (테이프는 노랑) */
export const PACKAGE_BOX = [
  '.kkkkkkkkkk.',
  'kttttyyttttk',
  'kttttyyttttk',
  'kkkkkyykkkkk',
  'kTTTTTTTTTTk',
  'kTkkkTTTTTTk',
  'kTkwkTTTTTTk',
  'kTkkkTTTTTTk',
  'kTTTTTTTTTTk',
  '.kkkkkkkkkk.',
];

/** 탄 */
export const SHOT_ART: Partial<Record<TowerId, string[]>> = {
  log: ['.kkkk.', 'kwwwwk', 'kwyywk', 'kwwwwk', '.kkkk.'],
  test: ['.kkk.', 'kgwgk', 'kgggk', 'kgGgk', '.kkk.'],
};

/** 정규표현식·로드 밸런서가 맞힌 자리의 반짝임 */
export const SPARK_ART: Partial<Record<TowerId, string[]>> = {
  regex: ['...kk', '..kpk', '.kpk.', 'kPk..', 'kk...'],
  lb: ['..k..', '.kck.', 'kcwck', '.kck.', '..k..'],
};

/**
 * 가시 칸 (2.2.0): 16×16, 맵 칸 하나. 밀쳐진 버그가 부딪혀 크게 다친다.
 * 아래 줄의 가시는 양 끝이 반쪽이라 가시 칸이 옆으로 이어지면 한 줄로 이어진다
 */
export const SPIKE_TILE = [
  'xxxxxxxxxxxxxxxx',
  'xxxkxxxxkxxxxkxx',
  'xxkekxxkekxxkekx',
  'xxkwkxxkwkxxkwkx',
  'xkwlnkkwlnkkwlnk',
  'xklnnkklnnkklnnk',
  'xkkkkkkkkkkkkkkk',
  'xxxxxxxxxxxxxxxx',
  'kxxxxkxxxxkxxxxk',
  'ekxxkekxxkekxxke',
  'wkxxkwkxxkwkxxkw',
  'lnkkwlnkkwlnkkwl',
  'nnkklnnkklnnkkln',
  'kkkkkkkkkkkkkkkk',
  'xxxxxxxxxxxxxxxx',
  'xxxxxxxxxxxxxxxx',
];

/** prod 서버 랙: 버그가 닿으면 안 되는 곳 */
export const PROD_SERVER = [
  '.kkkkkkkkkkkk.',
  'kddddddddddddk',
  'kdkkkkkkkkkkdk',
  'kdkugkkkmmmkdk',
  'kdkkkkkkkkkkdk',
  'kdkugkkkmmmkdk',
  'kdkkkkkkkkkkdk',
  'kdkuykkkmmmkdk',
  'kdkkkkkkkkkkdk',
  'kdkugkkkmmmkdk',
  'kdkkkkkkkkkkdk',
  'kddddddddddddk',
  '.kmk......kmk.',
  '.kkk......kkk.',
];

/** 후드티 + 헤드폰 + 노트북의 온콜 개발자 (Friday Deploy 주인공). 타이틀에 그린다 */
export const DEV = [
  '....kkkkkk....',
  '...khhhhhhk...',
  '..kdhhhhhhdk..',
  '..kdssssssdk..',
  '..kdskssksdk..',
  '...kssssssk...',
  '..kkbssssbkk..',
  '.kbbbbbbbbbbk.',
  '.kbbkllllkbbk.',
  '.ksbklgglkbsk.',
  '..kkkllllkkk..',
  '...kBBkkBBk...',
  '...kBBk.kBBk..',
  '...kkk..kkk...',
];

// ── 공격 효과 (3.1.0) ──

/** 글자 격자를 시계 방향으로 4분의 1 바퀴 돌린다 */
export function rot90(rows: readonly string[]): string[] {
  const h = rows.length;
  const w = rows[0]?.length ?? 0;
  return Array.from({ length: w }, (_, x) => Array.from({ length: h }, (_, y) => rows[h - 1 - y]![x]!).join(''));
}

/** 글자 격자를 좌우로 뒤집는다 */
export function fliph(rows: readonly string[]): string[] {
  return rows.map((r) => [...r].reverse().join(''));
}

/** ⏪ 되감기 (왼쪽을 가리킨다) */
const REWIND = outlined(['..y..y', '.yy.yy', 'yyyyyy', '.YY.YY', '..Y..Y']);
/** 용수철 장갑 (오른쪽을 본다) */
const FIST = ['.kkkkkk.', 'kkeeeekk', 'kwereeek', 'kweeeeek', 'kweEEeek', 'kkEEEEkk', '.kkkkkk.'];
/**
 * 공격 효과 그림 (3.1.0 비주얼 패치). 주석의 숫자는 폭×높이.
 * logLine: console.log 가 찍는 로그 한 줄 / question: 러버덕의 "?" / check: 테스트 통과 / bit0 · bit1: AI 의 토큰 /
 * flame: 불붙은 버그 / slash: 정규표현식 /.../ / crystal · lock: 코드 프리즈 / packet: 로드 밸런서의 패킷 /
 * undo · rewind: git revert / fist · pow: git push --force / cup: 커피 / coin · paid: 버그 바운티
 */
export const FX_ART = {
  // 종이에 찍힌 로그 한 줄 (탄이 종이 조각이다): 프롬프트 > 와 글자
  logLineA: outlined(['Gwwwwwwwwww', 'wGwGGGwdddw', 'Gwwwwwwwwww']), // 13×5
  logLineB: outlined(['Gwwwwwwwwww', 'wGwYYwGGGww', 'Gwwwwwwwwww']), // 13×5
  question: outlined(['www', '..w', '.ww', '...', '.w.']), // 5×7
  check: outlined(['....g', '...gg', 'g.gg.', 'ggg..', '.g...']), // 7×7
  bit0: outlined(['ccc', 'c.c', 'c.c', 'c.c', 'ccc']), // 5×7
  bit1: outlined(['cc.', '.c.', '.c.', '.c.', 'ccc']), // 5×7
  flameA: outlined(['.o.', 'oyo', 'oyo', 'OoO']), // 5×6
  flameB: outlined(['o..', '.oo', 'oyo', 'OoO']), // 5×6
  slash: SPARK_ART.regex!, // 5×5
  crystal: outlined(['.w.', 'wuw', '.w.']), // 5×5
  lock: outlined(['.lll.', '.l.l.', 'uwuuu', 'uukuu', 'BuuuB']), // 7×7
  packet: recolor(SPARK_ART.lb!, { c: 'u' }), // 5×5
  packetS: outlined(['u']), // 3×3
  undo: outlined(['.y....', 'yyyyy.', '.y...Y', '.....Y', '..YYY.']), // 8×7
  rewindL: REWIND, // 8×7
  rewindR: fliph(REWIND), // 8×7
  rewindU: rot90(REWIND), // 7×8
  rewindD: rot90(fliph(REWIND)), // 7×8
  fistR: FIST, // 8×7
  fistL: fliph(FIST), // 8×7
  fistD: rot90(FIST), // 7×8
  fistU: rot90(fliph(FIST)), // 7×8
  pow: outlined(['...w...', '.w.y.w.', '..yyy..', 'wyyoyyw', '..yyy..', '.w.y.w.', '...w...']), // 9×9
  cup: outlined(['whhw.', 'wwwwl', 'wwww.', '.ww..']), // 7×6
  coin: outlined(['.yy.', 'ywyY', 'yyyY', '.YY.']), // 6×6
  coinEdge: outlined(['y', 'y', 'Y', 'Y']), // 3×6
  paid: outlined(['ee...e..e.ee.', 'e.e.e.e.e.e.e', 'ee..eee.e.e.e', 'e...e.e.e.e.e', 'e...e.e.e.ee.']), // 15×7
} satisfies Record<string, readonly string[]>;
export type FxArtId = keyof typeof FX_ART;

/**
 * 도구가 공격할 때 그림 위에 덧그리는 장면 (14×16). 위 두 줄(FIRE_TOP)은 도구 그림보다 2 픽셀 위, 나머지 14 줄이 도구 그림과 겹친다.
 * '.' 은 도구 그림을 그대로 둔다. 책상(아래 두 줄)은 건드리지 않아서 ★ 마다 따로 굽지 않아도 된다
 */
export const FIRE_TOP = 2;
export const TOWER_FIRE: Record<TowerId, readonly string[][]> = {
  log: [
    [
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      '.....gw.......',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
    ],
    [
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      '.....ggggw....',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
    ],
  ],
  duck: [
    [
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      '...........kkk',
      '...........ook',
      '...........xx.',
      '..........OOok',
      '...........kk.',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
    ],
  ],
  test: [
    [
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      '....w.........',
      '....g..w......',
      '...w...g......',
      '...g..........',
      '..............',
      '..............',
      '..............',
    ],
    [
      '.......l......',
      '......w.......',
      '..............',
      '.......w......',
      '......w.......',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      '....g.........',
      '.......g......',
      '...g..........',
      '..............',
      '..............',
      '..............',
    ],
  ],
  ai: [
    [
      '..............',
      '..............',
      '..............',
      '.......w......',
      '..............',
      '..............',
      '..............',
      '....ww..ww....',
      '....ww..ww....',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
    ],
  ],
  firewall: [
    [
      '..............',
      '..............',
      '..............',
      '......y.......',
      '.....y........',
      '..........y...',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
    ],
    [
      '......k.......',
      '.....kok..k...',
      '.....kyok.ok..',
      '....koyokkok..',
      '......yyokok..',
      '.....ywyo.....',
      '......wwyo....',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
    ],
  ],
  regex: [
    [
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      '....w.w..w....',
      '...w...w..w...',
      '...w.w.w.w....',
      '..............',
      '...k......w...',
      '..............',
      '..............',
      '..............',
      '..............',
    ],
  ],
  freeze: [
    [
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      '...wwwwwwww...',
      '...wuwww.ww...',
      '...wwuw.www...',
      '...www.uwww...',
      '...ww.wuwww...',
      '...w.wwwuww...',
      '...wwwwwwww...',
      '..............',
      '..............',
      '..............',
      '..............',
    ],
  ],
  lb: [
    [
      '..............',
      '..............',
      '..u.......u...',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      '....w.........',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
    ],
    [
      '..............',
      '..............',
      '..u.......u...',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      '......w.......',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
    ],
    [
      '..............',
      '..............',
      '..u.......u...',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      '........w.....',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
    ],
  ],
  revert: [
    [
      '..............',
      '..............',
      '..............',
      '..............',
      '...w..........',
      '..ww..........',
      '.ww...........',
      '.www..........',
      '..ww..........',
      '...w..........',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
    ],
  ],
  force: [
    [
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      'yy............',
      '..............',
      'yyy...........',
      '..............',
      'yy............',
      '..............',
      '..............',
      '..............',
      '..............',
    ],
  ],
  coffee: [
    [
      '.......l......',
      '....l.........',
      '..............',
      '..............',
      '..............',
      '..............',
      '.........w....',
      '..............',
      '..............',
      '......h.......',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
    ],
    [
      '.....l........',
      '........l.....',
      '..............',
      '..............',
      '..............',
      '..............',
      '.........w....',
      '..............',
      '..............',
      '.......h......',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
    ],
  ],
  bounty: [
    [
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      '...........w..',
      '............w.',
      '..............',
      '..............',
      '..............',
      '..............',
    ],
  ],
  cicd: [
    [
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      '......cc......',
      '......cc......',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      '.....yrry.....',
      '......yy......',
      '..............',
      '..............',
    ],
  ],
  k8s: [
    [
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      '......cc......',
      '..............',
      '....c.cc......',
      '......cc.c....',
      '..............',
      '......cc......',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
    ],
  ],
  observ: [
    [
      '..............',
      '..............',
      '..............',
      '..............',
      '............r.',
      '...........w..',
      '........w.....',
      '....w.........',
      '..........w...',
      '..w...w.......',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
    ],
  ],
  zerotrust: [
    [
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
      '....wwwwww....',
      '......rr......',
      '.......r......',
      '..............',
      '..............',
      '..............',
      '..............',
      '..............',
    ],
  ],
};
