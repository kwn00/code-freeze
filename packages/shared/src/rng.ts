/**
 * 무작위 (3.0.0). sim.ts 는 스스로 무작위를 만들지 않는다 (Math.random 금지, 결정론): 무작위가 필요한 명령은 Rng 를 받는다.
 * - 서버(game.ts)는 운영체제 CSPRNG(crypto.randomInt)를 넘긴다. 시드가 없어서 보이는 결과로 앞으로 나올 것을 맞혀 낼 수 없다.
 * - 테스트·밸런스 봇은 아래 seededRng 를 넘긴다 (같은 시드면 같은 판).
 */

/** 0 이상 n 미만의 정수 하나 */
export type Rng = (n: number) => number;

/**
 * 시드를 준 작은 난수 (mulberry32). **테스트와 봇에만 쓴다.**
 * 32비트 시드라 실제 판에 쓰면 보이는 결과 십여 개로 시드를 전부 대입해 다음 뽑기를 알아낼 수 있다.
 */
export function seededRng(seed: number): Rng {
  let a = seed >>> 0;
  return (n: number): number => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n);
  };
}
