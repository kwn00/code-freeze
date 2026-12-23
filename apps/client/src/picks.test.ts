import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DECK_TOWER_IDS, MAP_IDS, dailyOf, isDeck, seededRng, type MapId, type TowerId } from '@code-freeze/shared';
import { Picks, isDailyOf, sameDeck, type Setup } from './picks';

const D = dailyOf(20_810);
const MY_MAP: MapId = MAP_IDS.find((m) => m !== D.map)!;
const OTHER: MapId = MAP_IDS.find((m) => m !== D.map && m !== MY_MAP)!;
const MY_DECK: TowerId[] = ['log', 'duck', 'ai', 'lb', 'bounty'];
function make(): { p: Picks; own: () => Setup } {
  let own: Setup = { map: MY_MAP, deck: MY_DECK };
  const p = new Picks(own, (o) => (own = o));
  return { p, own: () => own };
}
const mine = (o: Setup, map = MY_MAP, deck: readonly TowerId[] = MY_DECK): void => {
  assert.equal(o.map, map);
  assert.ok(sameDeck(o.deck, deck), o.deck.join());
};
const drop = (p: Picks): TowerId => {
  const k = p.deck[0]!;
  p.pickDeck(p.deck.slice(1));
  return k;
};

test('켜고 끄면 쓰던 것으로. 켜 둔 동안에는 아무것도 남기지 않는다', () => {
  const { p, own } = make();
  p.turnOn(D);
  assert.ok(isDailyOf(D, p.map, p.deck));
  p.start();
  mine(own());
  p.turnOff();
  mine(p);
  assert.equal(p.daily, null);
});

test('도구나 맵을 눌러 보고 도로 고르면 다시 켜지고, 그사이 남긴 맵도 되돌린다', () => {
  const { p, own } = make();
  p.turnOn(D);
  const k = drop(p);
  assert.equal(p.daily, null);
  p.pickDeck([...p.deck, k]);
  assert.equal(p.daily, D);
  p.pickMap(OTHER);
  mine(own(), OTHER);
  p.pickMap(D.map);
  assert.equal(p.daily, D);
  mine(own());
});

test('맵만 바꿔 하면 그 맵은 내 것, 도구는 아직 아니다. 거기서 도구를 눌러 보기만 해도', () => {
  const { p, own } = make();
  p.turnOn(D);
  p.pickMap(OTHER);
  p.start();
  mine(own(), OTHER);
  const k = drop(p);
  p.pickDeck([...p.deck, k]);
  mine(own(), OTHER);
  // 판을 한 뒤에 오늘의 맵으로 돌아가면 다시 켜지되, 해 본 맵은 내 것으로 남는다
  p.pickMap(D.map);
  assert.equal(p.daily, D);
  mine(own(), OTHER);
});

test('도구를 눌러 꺼진 뒤 켰다 꺼도, 쓰던 맵으로 돌아온다', () => {
  const { p } = make();
  p.turnOn(D);
  drop(p);
  p.turnOn(D);
  p.turnOff();
  mine(p);
  p.turnOn(D);
  p.pickMap(OTHER);
  p.turnOn(D);
  p.turnOff();
  mine(p, OTHER);
});

test('다른 도구로 다 고른 뒤 하나를 빼고 켰다 끄면, 마지막으로 다 고른 것으로 돌아온다', () => {
  const { p } = make();
  p.turnOn(D);
  p.turnOff();
  const deck: TowerId[] = ['log', 'duck', 'ai', 'lb', 'regex'];
  p.pickDeck(deck.slice(1));
  p.pickDeck(deck);
  drop(p);
  p.turnOn(D);
  p.turnOff();
  mine(p, MY_MAP, deck);
});

test('덜 고른 채로 그만두면 그 전에 골라져 있던 것: 오늘의 빌드였으면 켜진 채로', () => {
  const { p, own } = make();
  p.turnOn(D);
  p.start();
  drop(p);
  assert.ok(sameDeck(p.ready, D.deck));
  p.cancel();
  assert.equal(p.daily, D);
  mine(own());
  p.turnOff();
  drop(p);
  p.cancel();
  mine(p);
});

test('손으로 고른 것은 그날의 빌드와 같아도 내 것이다 (누르지 않았다면)', () => {
  const { p, own } = make();
  p.pickDeck([]);
  p.pickDeck(D.deck);
  p.pickMap(D.map);
  assert.equal(p.daily, null);
  mine(own(), D.map, D.deck);
});

test('이어 하는 판의 것은 보이기만 한다', () => {
  const { p, own } = make();
  const deck: TowerId[] = ['log', 'test', 'duck', 'ai', 'revert'];
  p.show(OTHER, deck, null);
  mine(own());
  p.turnOn(D);
  p.turnOff();
  mine(p, OTHER, deck);
  p.show(D.map, D.deck, D);
  assert.equal(p.daily, D);
  p.turnOff();
  mine(p);
});

test('아무 순서로 눌러도: 내 것은 손으로 고른 것뿐이고, 켜져 있으면 꼭 그 빌드이고, 끄면 켜기 전의 것이다', () => {
  for (let seed = 1; seed <= 400; seed++) {
    const int = seededRng(seed);
    const { p, own } = make();
    const maps = new Set<MapId>([MY_MAP]);
    const decks = [MY_DECK];
    /** 마지막으로 켠 빌드의 도구 (끄기 전까지는 도로 골라도 내가 고른 것이 아니다) */
    let lent: readonly TowerId[] | null = null;
    let day = 0;
    const log: string[] = [];
    for (let i = 0; i < 60; i++) {
      const was = { map: p.map, deck: p.deck, on: p.daily !== null };
      const what = int(9);
      if (what === 0 && !was.on) {
        p.turnOn(dailyOf(20_810 + day));
        lent = p.deck;
        log.push('on');
      } else if (what === 1 && was.on) {
        p.turnOff();
        assert.ok(maps.has(p.map) && decks.some((d) => sameDeck(d, p.deck)), `${seed}: 끄면 내가 고른 적 있는 것 (${log.join(' ')})`);
        lent = null;
        log.push('off');
      } else if (what <= 3) {
        const map = MAP_IDS[int(MAP_IDS.length)]!;
        p.pickMap(map);
        if (!p.daily && map !== was.map) maps.add(map);
        log.push(map);
      } else if (what <= 6) {
        const k = DECK_TOWER_IDS[int(DECK_TOWER_IDS.length)]!;
        const next: TowerId[] = was.deck.includes(k) ? was.deck.filter((x) => x !== k) : was.deck.length < 5 ? [...was.deck, k] : was.deck;
        if (next === was.deck) continue;
        p.pickDeck(next);
        if (!p.daily && isDeck(next) && !(lent && sameDeck(lent, next))) decks.push(next);
        log.push(k);
      } else if (what === 7) {
        p.cancel();
        if (isDeck(p.deck)) p.start();
        log.push('start');
      } else if (was.on) {
        day++;
        p.turnOn(dailyOf(20_810 + day));
        lent = p.deck;
        log.push('midnight');
      }
      const where = `${seed}: ${log.join(' ')}`;
      if (p.daily) assert.ok(isDailyOf(p.daily, p.map, p.deck), where);
      assert.ok(maps.has(own().map), `${where} → 맵 ${own().map}`);
      assert.ok(isDeck(own().deck) && decks.some((d) => sameDeck(d, own().deck)), `${where} → 덱 ${own().deck.join()}`);
      assert.ok(isDeck(p.ready), where);
    }
  }
});
